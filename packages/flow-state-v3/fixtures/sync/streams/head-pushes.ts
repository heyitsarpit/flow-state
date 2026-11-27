// @effect-diagnostics unstableApiUsage:off -- mirrors sync/app.ts HttpClient composition
import { Cause, Context, Duration, Effect, Layer, Queue, Result, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  actorRef,
  app,
  definition,
  Feed,
  Flow,
  machine,
  runtimeSetup,
  send,
  stream,
} from "../../../src/index.ts";
import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { GitFake } from "../../services/git/server/layer.ts";
import { Git } from "../../services/git/server/git.ts";
import { GitLive } from "../../services/git/adapters/git.ts";
import { client, gitWatched } from "../app.ts";
import { RateLimit } from "../machines/rate-limit.ts";
import { SyncMachine } from "../machines/sync.ts";

const Sync = SyncMachine.definition;

/**
 * Latest head pushed by the remote repository feed.
 */
export const HeadPush = Schema.Struct({ head: Schema.String });

/**
 * Stream connection failure raised by the repository push port.
 */
export class PushOffline extends Schema.TaggedError<PushOffline>()("PushOffline", {
  why: Schema.String,
}) {}

/**
 * Port subscribing to remote head push notifications for a repository.
 */
export class SyncPushApi extends Context.Service<
  SyncPushApi,
  {
    readonly open: (input: {
      readonly repo: string;
    }) => Stream.Stream<typeof HeadPush.Type | Feed.Signal, PushOffline>;
  }
>()("flow-state-v3/fixtures/sync/SyncPushApi") {}

const decodePush = Schema.decodeUnknownResult(Schema.fromJsonString(HeadPush));

/**
 * Production push adapter over a WebSocket/EventSource endpoint carrying JSON head updates.
 */
export const SyncPushLive = (baseUrl: string) =>
  Layer.succeed(SyncPushApi, {
    open: ({ repo }) =>
      Feed.callback<typeof HeadPush.Type | Feed.Signal, PushOffline>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            let active = true;
            const es = new EventSource(`${baseUrl}/repos/${repo}/head`);

            es.onopen = () => {
              if (!active) return;

              const liveSignal: Feed.Signal = Feed.live({ proof: "connected" });
              Queue.offerUnsafe(queue, liveSignal);
            };

            es.onmessage = (ev) => {
              if (!active) return;

              const decoded = decodePush(String(ev.data));

              if (Result.isFailure(decoded)) {
                active = false;
                es.close();
                Queue.failCauseUnsafe(queue, Cause.die(decoded.failure));

                return;
              }

              Queue.offerUnsafe(queue, decoded.success);
            };

            es.onerror = () => {
              if (!active) return;

              active = false;
              es.close();
              Queue.failCauseUnsafe(queue, Cause.fail(new PushOffline({ why: "connection-lost" })));
            };

            return es;
          }),
          (es) => Effect.sync(() => es.close()),
        ),
      ),
  });

/**
 * Latest-value stream of remote head updates for a repository.
 */
export const headPushes = stream({
  id: "Git/headPushes",
  input: { repo: Schema.String },
  output: HeadPush,
  key: ["repo"],
  services: [SyncPushApi],
  delivers: "latest",
  reconnect: {
    schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(2), attempts: 2 },
  },
  idleTime: Duration.seconds(30),
  subscribe: (input) => Stream.unwrap(Effect.map(SyncPushApi, (api) => api.open(input))),
});

/**
 * Repository definition extended with `headPushes` live tracking alongside polling `Sync`.
 */
export const RepoWithPush = definition({
  id: "Git/RepoWithPush",
  persist: false,
  states: ["OPEN"],
  events: { SetToken: { token: Schema.String }, Commit: {}, PushSeen: {}, Resubscribe: {} },
  internalEvents: {
    HeadSeen: { head: Schema.String },
    LimitSeen: { limited: Schema.Boolean },
    RemoteHeadPushed: { head: Schema.String },
    PushDown: { why: Schema.String },
  },
  memory: {
    repo: Flow.input(Schema.String),
    token: Flow.private(Flow.initial(Schema.String, "")),
    lastHead: Flow.initial(Schema.String, ""),
    heads: Flow.initial(Schema.Number, 0),
    limited: Flow.initial(Schema.Boolean, false),
    pushOffline: Flow.initial(Schema.Boolean, false),
  },
  context: {
    head: Flow.context(Sync.M.head),
    cooling: Flow.context(Sync.S.COOLING),
  },
  traits: { limit: RateLimit },
  operations: ({ E }) => ({
    headPushes: headPushes.outcomes({
      value: E.RemoteHeadPushed.from((v) => ({ head: v.head })),
      failure: {
        PushOffline: E.PushDown.from((e) => ({ why: e.why })),
        Closed: E.PushDown.from(() => ({ why: "closed" })),
        Silent: E.PushDown.from(() => ({ why: "silent" })),
        Flapping: E.PushDown.from(() => ({ why: "flapping" })),
        Defect: E.PushDown.from(() => ({ why: "defect" })),
        Interrupted: E.PushDown.from(() => ({ why: "interrupted" })),
      },
    }),
  }),
});

const toClient = () => actorRef(SyncMachine, "client");

/**
 * Repository machine subscribing to `headPushes` and forwarding remote pushes to `Git/Sync`.
 */
export const RepoWithPushMachine = machine(RepoWithPush, ({ S, E, C, O }) => ({
  default: S.OPEN,
  traits: {
    limit: {
      callbacks: {
        onRetry: {
          actions: [
            send(
              toClient,
              Sync.E.SyncRepo.from(({ memory }) => ({ repo: memory.repo })),
            ),
          ],
        },
      },
    },
  },
  onContext: [
    C.head.change({ event: E.HeadSeen.from((head) => ({ head })) }),
    C.cooling.change({ event: E.LimitSeen.from((limited) => ({ limited })) }),
  ],
  states: {
    OPEN: {
      activities: [O.headPushes.subscribe(({ memory }) => ({ repo: memory.repo }))],
    },
  },
  on: {
    SetToken: { updateMemory: ({ event }) => ({ token: event.token }) },
    Commit: {
      actions: [
        send(
          toClient,
          Sync.E.SyncRepo.from(({ memory }) => ({ repo: memory.repo })),
        ),
      ],
    },
    PushSeen: {
      actions: [
        send(
          toClient,
          Sync.E.Pushed.from(({ memory }) => ({ repo: memory.repo })),
        ),
      ],
    },
    Resubscribe: {
      actions: [O.headPushes.refetch(({ memory }) => ({ repo: memory.repo }))],
    },
    RemoteHeadPushed: {
      updateMemory: ({ event, memory }) => ({
        lastHead: event.head,
        heads: memory.heads + 1,
        pushOffline: false,
      }),
      actions: [
        send(
          toClient,
          Sync.E.Pushed.from(({ memory }) => ({ repo: memory.repo })),
        ),
      ],
    },
    PushDown: { updateMemory: () => ({ pushOffline: true }) },
    HeadSeen: {
      updateMemory: ({ event, memory }) => ({ lastHead: event.head, heads: memory.heads + 1 }),
    },
    LimitSeen: { updateMemory: ({ event }) => ({ limited: event.limited }) },
  },
}));

/**
 * Sync application configured with the push-enabled repository machine under the git app id.
 */
export const syncPushApp = app({
  id: "git",
  machines: {
    ...gitWatched.machines,
    repoWithPush: { machine: RepoWithPushMachine, context: { head: client, cooling: client } },
  },
});

/**
 * Production runtime setup for the push-enabled sync app.
 */
export const syncPushSetup = runtimeSetup({
  app: syncPushApp,
  services: Layer.merge(
    GitLive("https://git.example").pipe(Layer.provide(FetchHttpClient.layer)),
    SyncPushLive("https://git.example"),
  ),
});

/**
 * Main repository actor ref for `RepoWithPushMachine`.
 */
export const mainRepoWithPush = actorRef(RepoWithPushMachine, { repo: "main" });

/**
 * Sync client actor ref paired with `RepoWithPushMachine`.
 */
export const syncClientWithPush = client;

/**
 * Sample event triggering a repo commit sync.
 */
export const pushCommitEvent = RepoWithPush.E.Commit();

/**
 * Sample event setting the repository access token.
 */
export const setPushTokenEvent = RepoWithPush.E.SetToken({ token: "tok-push" });

/**
 * Sample event peeking the main repository's head.
 */
export const peekMainEvent = Sync.E.Peek({ repo: "main" });

/**
 * Deterministic `Fake.stream` handle for `headPushes`.
 */
export const fakeHeadPushes = Fake.stream(headPushes);

/**
 * Story: live head push updates `lastHead` and notifies `Git/Sync`, records `drop.at` on disconnect while retaining `last`, then clears `drop` on reconnect.
 */
export const headPushesLiveUpdateStory = Story.app(syncPushSetup, {
  id: "git/head-pushes-live",
  fixtures: [GitFake, fakeHeadPushes.layer(SyncPushApi)],
  runRules,
})
  .ensure(syncClientWithPush)
  .ensure(mainRepoWithPush)
  .world(fakeHeadPushes.live({ repo: "main" }, { proof: "s1" }))
  .world(fakeHeadPushes.emit({ repo: "main" }, { head: "commit-a" }))
  .world(fakeHeadPushes.emit({ repo: "main" }, { head: "commit-b" }))
  .advance("250 millis")
  .world(fakeHeadPushes.down({ repo: "main" }, "socket-drop"))
  .checkpoint("dropped")
  .advance("150 millis")
  .world(fakeHeadPushes.live({ repo: "main" }, { proof: "s2" }))
  .checkpoint("reconnected");

/**
 * Story: pushed update against polled remote head settles deterministically on reconnect.
 */
export const headPushesVsPollStory = Story.app(syncPushSetup, {
  id: "git/head-pushes-vs-poll",
  fixtures: [GitFake, fakeHeadPushes.layer(SyncPushApi)],
  runRules,
})
  .ensure(syncClientWithPush)
  .ensure(mainRepoWithPush)
  .world(fakeHeadPushes.live({ repo: "main" }, { proof: "s1" }))
  .world(fakeHeadPushes.emit({ repo: "main" }, { head: "commit-1" }))
  .send(syncClientWithPush, Sync.E.Peek({ repo: "main" }))
  .send(mainRepoWithPush, RepoWithPush.E.Resubscribe())
  .world(fakeHeadPushes.live({ repo: "main" }, { proof: "s2" }));

/**
 * Generated sample seed for `headPushes` alongside polling `SyncMachine`.
 */
export const headPushesSamples = samplesOf({
  id: "sync-head-pushes",
  story: Story.app(syncPushSetup, {
    id: "sync-head-pushes/samples",
    fixtures: [GitFake, fakeHeadPushes.layer(SyncPushApi)],
    runRules,
  }),
  names: { setup: "syncPushSetup", fixtures: ["GitFake", "fakeHeadPushes.layer(SyncPushApi)"] },
  actors: { syncClientWithPush, mainRepoWithPush },
  servers: { Git },
  failures: [
    Git.rateLimit({ retryAfterMs: 1000 }),
    Git.outage({}),
    fakeHeadPushes.down({ repo: "main" }, "socket-drop"),
    fakeHeadPushes.fail({ repo: "main" }, new PushOffline({ why: "offline" })),
  ],
  landedFailures: [],
  values: { pushCommitEvent, setPushTokenEvent, peekMainEvent },
  controls: [
    fakeHeadPushes.live({ repo: "main" }, { proof: "s1" }),
    fakeHeadPushes.emit({ repo: "main" }, { head: "commit-a" }),
  ],
  steps: (story) =>
    story
      .ensure(syncClientWithPush)
      .ensure(mainRepoWithPush)
      .send(mainRepoWithPush, setPushTokenEvent)
      .send(mainRepoWithPush, pushCommitEvent)
      .send(syncClientWithPush, peekMainEvent)
      .send(mainRepoWithPush, RepoWithPush.E.Resubscribe()),
});

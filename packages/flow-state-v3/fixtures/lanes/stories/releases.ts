import { Effect, Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "../../../src/index.ts";
import { GitLive } from "../../services/git/adapters/git.ts";
import { Git } from "../../services/git/server/git.ts";
import { GitApi } from "../../services/git/services.ts";
import { serializeClient } from "../app.ts";
import { CancelMachine, LatestMachine, Serialize } from "../machines/clients.ts";
import { GitFake } from "../../services/git/server/layer.ts";
import { lanesStory } from "./usual.ts";

/**
 * The second release's sync under `serialize`: one lane per repository and branch, so two
 * branches' commits queue apart; the Git host syncs the repository either way.
 */
export const syncByBranch = transaction({
  id: "Lanes/sync-serialize",
  input: { repo: Schema.String, branch: Schema.String },
  key: ["repo", "branch"],
  concurrency: "serialize",
  services: [GitApi],
  commit: (input, { attempt }) =>
    GitApi.use((api) => api.sync({ repo: input.repo }, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

/**
 * The second release's `serialize` client: each commit names its branch.
 */
export const BranchSerialize = definition({
  id: "Lanes/serialize",
  persist: true,
  states: ["READY"],
  events: { Commit: { repo: Schema.String, branch: Schema.String } },
  internalEvents: {
    Synced: {},
    Limited: {},
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: {},
  operations: ({ E }) => ({
    sync: syncByBranch.outcomes({
      success: E.Synced,
      failure: { RateLimited: E.Limited },
      notSent: E.NotSent.from((e) => ({ why: e.why })),
      unknown: E.Unsure,
    }),
  }),
});

/**
 * The second release's `serialize` client: a commit syncs its repository's branch.
 */
export const BranchSerializeMachine = machine(BranchSerialize, ({ S, O }) => ({
  default: S.READY,
  on: {
    Commit: {
      actions: [O.sync.commit(({ event }) => ({ repo: event.repo, branch: event.branch }))],
    },
    Synced: {},
    Limited: {},
    NotSent: {},
    Unsure: {},
  },
}));

/**
 * The second release's real setup: the three clients, `serialize` by branch, persisted, each
 * capture written at once.
 */
export const branchesSetup = runtimeSetup({
  app: app({
    id: "lanes",
    machines: { latest: LatestMachine, serialize: BranchSerializeMachine, cancel: CancelMachine },
  }),
  services: Layer.merge(GitLive("https://git.example"), layerIndexedDb()),
  scope: "lanes",
  persistence: { captureMs: 0 },
});

/**
 * The second release's `serialize` client.
 */
export const branchClient = actorRef(BranchSerializeMachine, "serialize-1");

/**
 * The second release over the store a release left, as a Story with no steps yet.
 */
export const branchesOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(branchesSetup, { id, fixtures: [GitFake] })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * The first release over the store a release left, as a Story with no steps yet.
 */
export const repoOver = (id: string, stored: ReadonlyMap<string, string>) =>
  lanesStory(id)
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * A sync of `flow` under the first release, its answer held at the host, when the release is
 * replaced.
 */
export const syncOut = lanesStory("lanes/release-sync-out")
  .ensure(serializeClient)
  .world(Git.sync.hold({ at: "response" }))
  .send(serializeClient, Serialize.E.Commit({ repo: "flow" }))
  .checkpoint("out");

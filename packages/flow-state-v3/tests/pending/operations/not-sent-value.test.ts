import { Effect, Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../../fixtures/rules.ts";
import { GitLive } from "../../../fixtures/services/git/adapters/git.ts";
import { Git } from "../../../fixtures/services/git/server/git.ts";
import { GitFake } from "../../../fixtures/services/git/server/layer.ts";
import { GitApi } from "../../../fixtures/services/git/services.ts";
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
import { Story } from "../../../src/host/testing/index.ts";

// Operations R17 with the orchestrator's ruling on Q21: a `notSent:` mapper receives a
// Flow.NotSent value tagged by `_tag`. A sync is refused while one is out; the client shows the tag.

const sync = transaction({
  id: "checks/sync-once",
  input: { repo: Schema.String },
  key: ["repo"],
  concurrency: "reject",
  services: [GitApi],
  commit: (input, { attempt }) =>
    GitApi.use((api) => api.sync(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

const Syncer = definition({
  id: "checks/Syncer",
  states: ["READY"],
  events: { Sync: {} },
  internalEvents: {
    Synced: {},
    Limited: {},
    Refused: { tag: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: { refused: Flow.initial(Schema.String, "") },
  operations: ({ E }) => ({
    sync: sync.outcomes({
      success: E.Synced,
      failure: { RateLimited: E.Limited },
      notSent: E.Refused.from((n) => ({
        tag: Predicate.hasProperty(n, "_tag") ? String(n._tag) : "no _tag",
      })),
      unknown: E.Unsure,
    }),
  }),
});

const SyncerMachine = machine(Syncer, ({ S, O }) => ({
  default: S.READY,
  on: {
    Sync: { actions: [O.sync.commit(() => ({ repo: "flow" }))] },
    Refused: { updateMemory: ({ event }) => ({ refused: event.tag }) },
    Synced: {},
    Limited: {},
    Unsure: {},
  },
}));

const syncer = actorRef(SyncerMachine, "syncer");

const setup = runtimeSetup({
  app: app({ id: "syncer", machines: { syncer: SyncerMachine } }),
  services: GitLive("https://git.example"),
});

describe("a notSent: mapper receives a Flow.NotSent (Operations R17)", () => {
  it("Operations R17: a sync refused while one is out reaches its mapper as a value tagged Rejected", async () => {
    const run = await Story.app(setup, { id: "checks/not-sent-tag", fixtures: [GitFake], runRules })
      .ensure(syncer)
      .world(Git.sync.hold())
      .send(syncer, Syncer.E.Sync())
      .send(syncer, Syncer.E.Sync())
      .checkpoint("refused")
      .run();

    expect(run.checkpoints.refused.read(syncer)?.memory.refused).toBe("Rejected");
  });
});

import { Context, Effect, Option, Schema } from "effect";
import { buildRuntime, Host, PageResume, tabClock } from "../../src/host/internals.ts";
import { describe, expect, it } from "vite-plus/test";
import { inspect, type RuntimeCut } from "../../src/host/inspect.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  type Runtime,
  runtimeSetup,
} from "../../src/index.ts";
import { chatMessagesCatchUpMissedAndOverdueStory } from "../../fixtures/chat/streams/chat-stream-stories.ts";
import { idleNeverReturns } from "../../fixtures/sign-in/stories/idle.ts";

// inspect(runtime) returns the whole committed cut (Inspection R5, R6; Host I6; Operations R8,
// I11). The members are decoded by a Schema written from R5, so a missing member fails here
// and not in a later reader.

const ActorRow = Schema.Struct({
  actor: Schema.String,
  props: Schema.Unknown,
  revision: Schema.Number,
  mailbox: Schema.Number,
  schedules: Schema.Array(
    Schema.Union([
      Schema.Struct({
        name: Schema.String,
        status: Schema.Literal("running"),
        dueAt: Schema.Number,
      }),
      Schema.Struct({
        name: Schema.String,
        status: Schema.Literal("paused"),
        left: Schema.Number,
        pausedBy: Schema.Array(Schema.String),
      }),
    ]),
  ),
  placements: Schema.Array(Schema.Unknown),
  incarnations: Schema.Array(
    Schema.Struct({ address: Schema.String, status: Schema.Literals(["active", "frozen"]) }),
  ),
  issues: Schema.Array(Schema.Unknown),
});

const Releasing = Schema.Struct({
  operation: Schema.String,
  key: Schema.String,
  age: Schema.Number,
  overdue: Schema.Boolean,
});

const CutMembers = Schema.Struct({
  lifecycle: Schema.String,
  sequence: Schema.Number,
  now: Schema.Number,
  version: Schema.Number,
  work: Schema.Array(Schema.Struct({ waitsFor: Schema.Unknown })),
  actors: Schema.Array(ActorRow),
  releasing: Schema.Array(Releasing),
  resources: Schema.Array(Schema.Unknown),
  streams: Schema.Array(Schema.Unknown),
  domains: Schema.Array(Schema.Unknown),
  persistence: Schema.Literals(["Persisted", "NoPersistence", "SecondTabNoPersistence"]),
  lazyEntries: Schema.Array(Schema.Unknown),
});

const membersOf = (cut: RuntimeCut) => Schema.decodeUnknownSync(CutMembers)(cut);

describe("inspect(runtime) returns the whole cut (Inspection R5)", () => {
  it("Inspection R5: the cut carries sequence, clock, version, work, per-actor rows, releasing, resources, streams, domains and persistence", async () => {
    const run = await idleNeverReturns.run();

    const members = membersOf(run.checkpoints.watching.inspection);

    expect(members.sequence).toBeGreaterThan(0);
    expect(members.persistence).toBe("Persisted");
  });

  it("Inspection R5: a schedule paused by a playing video shows its time left and what paused it", async () => {
    const run = await idleNeverReturns.run();

    const session = membersOf(run.checkpoints.watching.inspection).actors.find((row) =>
      row.actor.includes("Auth/Session"),
    );

    expect(session?.schedules).toEqual([
      expect.objectContaining({ name: "idle", status: "paused", pausedBy: ["video"] }),
    ]);
  });

  it("Operations R8, I11: a call released and still running past the bound is listed with its age and overdue", async () => {
    const run = await chatMessagesCatchUpMissedAndOverdueStory.run();

    const overdue = membersOf(run.checkpoints.overdue.inspection).releasing;
    const settled = membersOf(run.checkpoints.settled.inspection).releasing;

    expect(overdue).toEqual([expect.objectContaining({ overdue: true, age: 6000 })]);
    expect(settled).toEqual([]);
  });
});

const PeekCut = Schema.Struct({
  sequence: Schema.Number,
  actors: Schema.Array(Schema.Struct({ revision: Schema.Number })),
});

const Peek = definition({
  id: "Inspect/Peek",
  states: ["READY"],
  events: { Bump: {} },
  memory: { bumps: Flow.initial(Schema.Number, 0) },
});

// A counter whose turn reads the cut of `runtimeOf()`'s Runtime from inside the turn, and hands
// what it saw to `saw`.
const peekApp = (
  runtimeOf: () => Option.Option<Runtime>,
  saw: (cut: typeof PeekCut.Type) => void,
) =>
  app({
    id: "inspect/peek",
    machines: {
      peek: machine(Peek, ({ S }) => ({
        default: S.READY,
        on: {
          Bump: {
            updateMemory: ({ memory }) => {
              Option.map(runtimeOf(), (runtime) =>
                saw(Schema.decodeUnknownSync(PeekCut)(inspect(runtime))),
              );

              return { bumps: memory.bumps + 1 };
            },
          },
        },
      })),
    },
  });

describe("the cut is passive and reads only committed state (Inspection R6, I4, I5)", () => {
  it("Inspection R6, I5: a read from inside a turn sees the cut before that turn", async () => {
    const seen: Array<typeof PeekCut.Type> = [];
    let current = Option.none<Runtime>();

    const peeking = peekApp(
      () => current,
      (cut) => void seen.push(cut),
    );

    const runtime = runtimeSetup({ app: peeking }).construct();
    current = Option.some(runtime);
    await Effect.runPromise(runtime.ready());
    const handle = runtime.ensureActor(actorRef(peeking.machines.peek, "one"));
    const before = Schema.decodeUnknownSync(PeekCut)(inspect(runtime));
    handle.send(Peek.E.Bump());
    await Effect.runPromise(Effect.yieldNow);

    expect(seen).toEqual([before]);
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R6, I4: two reads at one instant are equal and leave the sequence unchanged", () => {
    const quiet = peekApp(Option.none, () => undefined);

    // The Runtime runs on a tab's own TestClock, so both reads are at one instant.
    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: "6".padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a tab loop that never quiets fails the test at once
        throw new Error("the tab loop did not settle");
      },
    );

    const { runtime } = buildRuntime(
      { app: quiet },
      Context.add(tab.platform, PageResume, () => () => undefined),
      () => undefined,
      Option.none(),
    );

    tab.perform(runtime.ready());
    runtime.ensureActor(actorRef(quiet.machines.peek, "one"));
    tab.settle();

    const first = membersOf(inspect(runtime));
    const second = membersOf(inspect(runtime));

    expect(second).toEqual(first);
    expect(second.sequence).toBe(first.sequence);
    tab.perform(runtime.dispose());
  });
});

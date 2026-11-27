import assert from "node:assert/strict";
import {
  Cause,
  Context,
  Data,
  Duration,
  Effect,
  Exit,
  Fiber,
  Latch,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";
import { describe, it } from "vite-plus/test";
import { layerIndexedDb, Store, StorageFailure } from "../../src/host/persistence.ts";
import { Fake, Story, type StoryRun } from "../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  FlowError,
  machine,
  Outcome,
  resource,
  RuntimeDefaults,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";

// The close's failures (Actors R22, R23, I33; Restore R10; Operations R8, R9, I17; Runtime O6;
// Diagnostics O2, O3, R6): a Story's Runtime disposal keeps its Exit in `run.disposals`, and a
// Story fixture gives the bell, the services' finalizers and, where a case needs one, a store of
// its own, so each cleanup fails, dies or never ends on the Story's clock. A boot cut by dispose
// has no Story (a Story boots before its first step): those rows build their Runtime by the public
// route.

class Bell extends Context.Service<
  Bell,
  { readonly ring: (tone: string) => Effect.Effect<string> }
>()("flow-state-v3/tests/actors/close/Bell") {}

const ring = transaction({
  id: "Close/ring",
  input: { tone: Schema.String },
  key: [],
  concurrency: "reject",
  services: [Bell],
  commit: (input) =>
    Effect.flatMap(Effect.service(Bell), (bell) => bell.ring(input.tone)).pipe(
      Effect.catch((e) => Outcome.unknown(e)),
    ),
});

const Door = definition({
  id: "Close/Door",
  states: ["SHUT"],
  events: { Ring: { tone: Schema.String } },
  internalEvents: { Rang: {}, RingUnsure: Flow.uncertain({}) },
  operations: ({ E }) => ({
    ring: ring.outcomes({ success: E.Rang, failure: {}, unknown: E.RingUnsure }),
  }),
});

const DoorMachine = machine(Door, ({ S, O }) => ({
  default: S.SHUT,
  on: {
    Ring: { actions: [O.ring.commit(({ event }) => ({ tone: event.tone }))] },
    Rang: {},
    RingUnsure: {},
  },
}));

const Note = definition({
  id: "Close/Note",
  persist: true,
  states: ["KEPT"],
  events: { Write: { text: Schema.String } },
  memory: { text: Flow.initial(Schema.String, "") },
});

const NoteMachine = machine(Note, ({ S }) => ({
  default: S.KEPT,
  on: { Write: { updateMemory: ({ event }) => ({ text: event.text }) } },
}));

class Busy extends Data.TaggedError("Busy")<{ readonly door: string }> {}

// A knock whose interrupt cleanup fails with a typed error.
const knock = transaction({
  id: "Close/knock",
  input: { door: Schema.String },
  key: ["door"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.onInterrupt(Effect.never, () => Effect.fail(new Busy({ door: "red" }))),
});

const Knocker = definition({
  id: "Close/Knocker",
  states: ["WAITING"],
  events: { Knock: { door: Schema.String } },
  internalEvents: { Answered: {}, Unsure: Flow.uncertain({}) },
  operations: ({ E }) => ({
    knock: knock.outcomes({
      success: E.Answered,
      failure: { Busy: E.Answered },
      unknown: E.Unsure,
    }),
  }),
});

const KnockerMachine = machine(Knocker, ({ S, O }) => ({
  default: S.WAITING,
  on: {
    Knock: { actions: [O.knock.commit(({ event }) => ({ door: event.door }))] },
    Answered: {},
    Unsure: {},
  },
}));

const notes = app({
  id: "close",
  machines: { door: DoorMachine, note: NoteMachine, knocker: KnockerMachine },
});

const doors = app({ id: "close", machines: { door: DoorMachine } });

const front = actorRef(DoorMachine, "front");
const back = actorRef(DoorMachine, "back");
const note = actorRef(NoteMachine, "today");
const knocker = actorRef(KnockerMachine, "k");

const bell = Layer.succeed(Bell, Bell.of({ ring: (tone) => Effect.succeed(tone) }));

const notesSetup = runtimeSetup({
  app: notes,
  services: Layer.merge(bell, layerIndexedDb()),
  scope: "close",
  persistence: { captureMs: 0 },
});

const doorsSetup = runtimeSetup({ app: doors, services: bell });

// A bell whose ring never answers; `hangUp` is what an interrupted ring runs.
const ringingBell = (hangUp: Effect.Effect<void>) =>
  Layer.succeed(Bell, Bell.of({ ring: () => Effect.onInterrupt(Effect.never, () => hangUp) }));

// A services finalizer: what the services' release runs.
const finalizer = (close: Effect.Effect<void>) =>
  Layer.effectDiscard(Effect.addFinalizer(() => close));

const emptyLoad = Effect.succeed(new Map<string, string>());

// A store whose writes never answer, and whose interrupted write's cleanup dies with `cleanup`.
const brokenStore = (cleanup: string) =>
  Layer.succeed(
    Store,
    Store.of({
      load: emptyLoad,
      write: () => Effect.onInterrupt(Effect.never, () => Effect.die(cleanup)),
      clear: Effect.onInterrupt(Effect.never, () => Effect.die(cleanup)),
    }),
  );

// A store that saves every write in `saved` but answers a batch that only deletes, and a clear,
// with `deleting`.
const deletingStore = (saved: Map<string, string>, deleting: Effect.Effect<void, StorageFailure>) =>
  Layer.succeed(
    Store,
    Store.of({
      load: Effect.sync(() => new Map(saved)),
      write: (batch) =>
        batch.every((w) => Option.isNone(w.value))
          ? deleting
          : Effect.sync(() => {
              for (const w of batch)
                Option.match(w.value, {
                  onNone: () => saved.delete(w.key),
                  onSome: (text) => saved.set(w.key, text),
                });
            }),
      clear: deleting,
    }),
  );

const BOUND = Duration.toMillis(RuntimeDefaults.disposalBound);

// A Story of the notes with the given fixtures, the bell answering unless one replaces it.
const notesStory = (
  id: string,
  fixtures: ReadonlyArray<Layer.Layer<never> | Layer.Layer<Bell> | Layer.Layer<Store>>,
) =>
  Story.app(notesSetup, { id, fixtures: [bell, ...fixtures], runRules: [] }).rules({
    off: ["CleanupLeft"],
  });

// The Exit of a run's nth disposal.
const disposal = (run: StoryRun<string>, n: number) => Option.fromUndefinedOr(run.disposals[n]);

// The codes of every FlowError a dispose's Cause keeps, in order.
const codesIn = (exit: Option.Option<Exit.Exit<void, unknown>>) =>
  Option.match(exit, {
    onNone: () => ["still running"],
    onSome: (ended) =>
      Exit.isSuccess(ended)
        ? []
        : ended.cause.reasons.flatMap((r) =>
            Cause.isFailReason(r) && r.error instanceof FlowError ? [r.error.code] : [],
          ),
  });

// The whole Cause of a dispose's first FlowError, printed.
const firstCauseIn = (exit: Option.Option<Exit.Exit<void, unknown>>) =>
  Option.match(Option.filter(exit, Exit.isFailure), {
    onNone: () => "",
    onSome: (ended) =>
      Option.match(Cause.findErrorOption(ended.cause), {
        onNone: () => "",
        onSome: (e) =>
          e instanceof FlowError && Cause.isCause(e.cause) ? Cause.pretty(e.cause) : "",
      }),
  });

const diagnosticsIn = (exit: Option.Option<Exit.Exit<void, unknown>>) =>
  Option.match(Option.filter(exit, Exit.isFailure), {
    onNone: () => ({ errors: 0, diagnostics: [] }),
    onSome: (ended) => {
      const errors = ended.cause.reasons.flatMap((r) =>
        Cause.isFailReason(r) && r.error instanceof FlowError ? [r.error] : [],
      );

      return {
        errors: errors.length,
        diagnostics: errors.flatMap((e) =>
          e.diagnostics.map((d) => ({
            code: d.code,
            phase: d.path[1],
            path: d.path,
            classification: d.classification,
            summary: d.summary,
            reason: Predicate.hasProperty(d.details, "reason") ? d.details.reason : undefined,
          })),
        ),
      };
    },
  });

describe("a cleanup outside a call that fails at the close (Actors R23, I33)", () => {
  it("Actors R23, Actors I33: a store write cut at the bound whose interrupt cleanup dies rejects dispose with CleanupFailed keeping its Cause, and a second dispose shares it", async () => {
    const run = await notesStory("close/store-cleanup-dies", [
      brokenStore("the store's transaction did not abort"),
    ])
      .ensure(note)
      .send(note, Note.E.Write({ text: "milk" }))
      .disposeRuntime()
      .advance(BOUND)
      .advance(BOUND)
      .disposeRuntime()
      .advance(BOUND)
      .advance(BOUND)
      .run();

    for (const ended of [disposal(run, 0), disposal(run, 1)]) {
      assert.deepStrictEqual(codesIn(ended), ["CleanupFailed"]);
      assert.ok(firstCauseIn(ended).includes("the store's transaction did not abort"));
    }
  });

  it("Actors R23, Actors I33: every forked fiber whose interrupt cleanup dies at the close is in CleanupFailed: a call's and a store write's, each Cause kept", async () => {
    const run = await notesStory("close/call-and-store-cleanups-die", [
      brokenStore("the store's transaction did not abort"),
      ringingBell(Effect.die("the bell did not hang up")),
    ])
      .ensure(front)
      .send(front, Door.E.Ring({ tone: "ding" }))
      .ensure(note)
      .send(note, Note.E.Write({ text: "milk" }))
      .disposeRuntime()
      .advance(BOUND)
      .advance(BOUND)
      .run();

    const ended = disposal(run, 0);

    assert.deepStrictEqual(codesIn(ended), ["CleanupFailed"]);
    assert.ok(firstCauseIn(ended).includes("the store's transaction did not abort"));
    assert.ok(firstCauseIn(ended).includes("the bell did not hang up"));
  });

  it("Actors R23, Restore R10, Operations I17: dispose({ forget: true }) that fails CleanupFailed keeps the forget's StorageFailure beside it, in phase order in one FlowError", async () => {
    const run = await notesStory("close/forget-beside-cleanup", [
      finalizer(Effect.die("the bell's line did not close")),
    ])
      .ensure(note)
      .world(Fake.storage.hold())
      .send(note, Note.E.Write({ text: "milk" }))
      .disposeRuntime({ forget: true })
      .advance(BOUND)
      .advance(BOUND)
      .run();

    const { errors, diagnostics } = diagnosticsIn(disposal(run, 0));

    assert.equal(errors, 1);
    assert.deepStrictEqual(
      diagnostics.map((d) => d.code),
      ["StorageFailure", "CleanupFailed"],
    );
  });
});

describe("a forget with persistence off (Restore R10)", () => {
  it("Restore R10: with persistence off, a forget whose work outlives the disposal bound has nothing to delete: only ReleaseOverdue", async () => {
    const run = await Story.app(doorsSetup, {
      id: "close/forget-off-overdue",
      fixtures: [ringingBell(Effect.never)],
      runRules: [],
    })
      .rules({ off: ["CleanupLeft"] })
      .ensure(front)
      .send(front, Door.E.Ring({ tone: "ding" }))
      .disposeRuntime({ forget: true })
      .advance(BOUND)
      .advance(BOUND)
      .run();

    assert.deepStrictEqual(
      diagnosticsIn(disposal(run, 0)).diagnostics.map((d) => d.code),
      ["ReleaseOverdue"],
    );
  });
});

describe("a forget the store refuses (Restore R10; Diagnostics O2)", () => {
  it("Diagnostics O2: a forget whose deletion the store refuses keeps the store's own reason, never the bound's", async () => {
    const saved = new Map<string, string>();

    const run = await notesStory("close/forget-quota", [
      deletingStore(saved, Effect.fail(new StorageFailure({ reason: "quota" }))),
    ])
      .ensure(note)
      .send(note, Note.E.Write({ text: "milk" }))
      .disposeRuntime({ forget: true })
      .advance(BOUND)
      .advance(BOUND)
      .run();

    assert.deepStrictEqual(
      diagnosticsIn(disposal(run, 0)).diagnostics.map((d) => [d.code, d.reason]),
      [["StorageFailure", "quota"]],
    );
    assert.ok(saved.size > 0, "nothing was deleted");
  });
});

describe("a cleanup that does not end (Actors R22, R23)", () => {
  it("Actors R22, Operations R8 (Releases): a call that cannot be interrupted is waited for no longer than the bound; dispose rejects ReleaseOverdue", async () => {
    const stuck = Layer.succeed(
      Bell,
      Bell.of({ ring: () => Effect.uninterruptible(Effect.never) }),
    );

    const run = await notesStory("close/call-uninterruptible", [stuck])
      .ensure(front)
      .send(front, Door.E.Ring({ tone: "ding" }))
      .disposeRuntime()
      .advance(BOUND)
      .advance(BOUND)
      .run();

    assert.deepStrictEqual(codesIn(disposal(run, 0)), ["ReleaseOverdue"]);
  });

  it("Actors R22, Operations R8 (Releases): an interrupt cleanup that never ends is waited for no longer than the bound; dispose rejects ReleaseOverdue", async () => {
    const run = await notesStory("close/cleanup-never-ends", [ringingBell(Effect.never)])
      .ensure(front)
      .send(front, Door.E.Ring({ tone: "ding" }))
      .disposeRuntime()
      .advance(BOUND)
      .advance(BOUND)
      .run();

    assert.deepStrictEqual(codesIn(disposal(run, 0)), ["ReleaseOverdue"]);
  });

  it("Actors R23, Restore R10: a forget after a work close past its bound fails StorageFailure beside ReleaseOverdue and deletes nothing", async () => {
    const run = await notesStory("close/forget-after-overdue", [ringingBell(Effect.never)])
      .ensure(note)
      .send(note, Note.E.Write({ text: "milk" }))
      .ensure(front)
      .send(front, Door.E.Ring({ tone: "ding" }))
      .checkpoint("saved")
      .disposeRuntime({ forget: true })
      .advance(BOUND)
      .advance(BOUND)
      .run();

    const { errors, diagnostics } = diagnosticsIn(disposal(run, 0));

    assert.ok(run.checkpoints.saved.records.stored.size > 0, "the note landed");
    assert.equal(errors, 1);
    assert.deepStrictEqual(
      diagnostics.map((d) => [d.code, d.reason]),
      [
        ["StorageFailure", "overdue"],
        ["ReleaseOverdue", undefined],
      ],
    );
    assert.ok(diagnostics[0]?.summary.includes("outlived the disposal bound"));
    assert.deepStrictEqual(run.end.records.stored, run.checkpoints.saved.records.stored);
  });

  it("Actors R22, Operations R8 (Releases): a services finalizer that never ends is waited for no longer than the bound; dispose rejects ReleaseOverdue", async () => {
    const run = await notesStory("close/finalizer-never-ends", [finalizer(Effect.never)])
      .disposeRuntime()
      .advance(BOUND)
      .advance(BOUND)
      .run();

    assert.deepStrictEqual(codesIn(disposal(run, 0)), ["ReleaseOverdue"]);
  });
});

describe("one failure for a crossing of cleanup (Operations R9, I17; Diagnostics O3)", () => {
  it("Operations R9, Operations I17: two cleanups that fail with equal errors are two CleanupFailed diagnostics in one FlowError, each at its own path, and no summary holds a count", async () => {
    const run = await notesStory("close/two-equal-cleanups", [
      ringingBell(Effect.die("the bell did not hang up")),
    ])
      .ensure(front)
      .send(front, Door.E.Ring({ tone: "ding" }))
      .ensure(back)
      .send(back, Door.E.Ring({ tone: "dong" }))
      .disposeRuntime()
      .advance(BOUND)
      .advance(BOUND)
      .run();

    const ended = disposal(run, 0);
    const { errors, diagnostics } = diagnosticsIn(ended);

    assert.equal(errors, 1);
    assert.deepStrictEqual(
      diagnostics.map((d) => [d.code, d.classification, d.path.slice(0, 2), d.path.length]),
      [
        ["CleanupFailed", "Defect", ["dispose", "work"], 3],
        ["CleanupFailed", "Defect", ["dispose", "work"], 3],
      ],
    );
    assert.equal(new Set(diagnostics.map((d) => d.path[2])).size, 2, "each at its own task");
    assert.ok(
      diagnostics.every((d) => !/\d/u.test(d.summary)),
      "no summary holds a number",
    );
    assert.equal(firstCauseIn(ended).split("the bell did not hang up").length, 2);
  });

  it("Operations R9, Operations I17: a work cleanup, the forget and a services finalizer that all fail are one FlowError in phase order: work, forget, services", async () => {
    const run = await notesStory("close/phases", [
      ringingBell(Effect.die("the bell did not hang up")),
      finalizer(Effect.die("the bell's line did not close")),
    ])
      .ensure(front)
      .send(front, Door.E.Ring({ tone: "ding" }))
      .ensure(note)
      .world(Fake.storage.hold())
      .send(note, Note.E.Write({ text: "milk" }))
      .disposeRuntime({ forget: true })
      .advance(BOUND)
      .advance(BOUND)
      .run();

    const { errors, diagnostics } = diagnosticsIn(disposal(run, 0));

    assert.equal(errors, 1);
    assert.deepStrictEqual(
      diagnostics.map((d) => [d.code, d.phase]),
      [
        ["CleanupFailed", "work"],
        ["StorageFailure", "forget"],
        ["CleanupFailed", "services"],
      ],
    );
  });
});

describe("the close's own failures (Runtime O6)", () => {
  it("Runtime O6: a failed forget does not stop the services phase, and a services finalizer that throws is a CleanupFailed at services", async () => {
    const released: Array<string> = [];

    const run = await notesStory("close/forget-then-services", [
      finalizer(
        Effect.sync(() => void released.push("line")).pipe(
          Effect.andThen(Effect.die("the bell's line did not close")),
        ),
      ),
    ])
      .ensure(note)
      .world(Fake.storage.hold())
      .send(note, Note.E.Write({ text: "milk" }))
      .disposeRuntime({ forget: true })
      .advance(BOUND)
      .advance(BOUND)
      .run();

    const { errors, diagnostics } = diagnosticsIn(disposal(run, 0));

    assert.deepStrictEqual(released, ["line"]);
    assert.equal(errors, 1);
    assert.deepStrictEqual(
      diagnostics.map((d) => [d.code, d.phase]),
      [
        ["StorageFailure", "forget"],
        ["CleanupFailed", "services"],
      ],
    );
  });

  it("Diagnostics R6: a cleanup that fails with a typed error is a CleanupFailed classed Failure, beside one that dies, a Defect", async () => {
    const run = await notesStory("close/typed-cleanup", [
      ringingBell(Effect.die("the bell did not hang up")),
    ])
      .ensure(knocker)
      .send(knocker, Knocker.E.Knock({ door: "red" }))
      .ensure(front)
      .send(front, Door.E.Ring({ tone: "ding" }))
      .disposeRuntime()
      .advance(BOUND)
      .advance(BOUND)
      .run();

    assert.deepStrictEqual(
      diagnosticsIn(disposal(run, 0))
        .diagnostics.map((d) => `${d.code} ${d.classification} ${String(d.path[1])}`)
        .toSorted((a, b) => a.localeCompare(b)),
      ["CleanupFailed Defect work", "CleanupFailed Failure work"],
    );
  });

  it("Operations I17: two services finalizers that die are two CleanupFailed diagnostics at services", async () => {
    const run = await notesStory("close/two-finalizers", [
      finalizer(Effect.die("the first line did not close")),
      finalizer(Effect.die("the second line did not close")),
    ])
      .ensure(note)
      .send(note, Note.E.Write({ text: "milk" }))
      .disposeRuntime()
      .advance(BOUND)
      .advance(BOUND)
      .run();

    const { errors, diagnostics } = diagnosticsIn(disposal(run, 0));

    assert.equal(errors, 1);
    assert.deepStrictEqual(
      diagnostics.map((d) => [d.code, d.classification, d.path]),
      [
        ["CleanupFailed", "Defect", ["dispose", "services"]],
        ["CleanupFailed", "Defect", ["dispose", "services"]],
      ],
    );
  });

  it("Runtime O6, Operations I17: a forget that dies is a CleanupFailed Defect at forget, and the services phase still runs", async () => {
    const released: Array<string> = [];

    const run = await notesStory("close/forget-dies", [
      deletingStore(new Map(), Effect.die("SECRET-the-store-crashed")),
      finalizer(Effect.sync(() => void released.push("line"))),
    ])
      .ensure(note)
      .send(note, Note.E.Write({ text: "milk" }))
      .disposeRuntime({ forget: true })
      .advance(BOUND)
      .advance(BOUND)
      .run();

    const failed = Option.flatMap(Option.filter(disposal(run, 0), Exit.isFailure), (exit) =>
      Cause.findErrorOption(exit.cause),
    );

    assert.deepStrictEqual(released, ["line"]);
    assert.deepStrictEqual(
      Option.map(failed, (e) =>
        e instanceof FlowError ? e.diagnostics.map((d) => [d.code, d.classification, d.path]) : [],
      ),
      Option.some([["CleanupFailed", "Defect", ["dispose", "forget"]]]),
    );
    assert.ok(
      Option.exists(
        failed,
        (e) => e instanceof FlowError && e.diagnostics.every((d) => !d.summary.includes("SECRET")),
      ),
    );
  });
});

// What a promise rejected with.
// FLOW_STATE_ALLOW_UNKNOWN: whatever a promise rejected with.
const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (e: unknown) => e,
  );

// A FlowError's code, or none for anything else.
// FLOW_STATE_ALLOW_UNKNOWN: whatever a call rejected or failed with.
const codeOf = (e: unknown) => (e instanceof FlowError ? Option.some(e.code) : Option.none());

describe("runPromise while the Runtime disposes (Actors R22, R27)", () => {
  it("Actors R22, Actors R27: runPromise while the disposal waits for a call rejects RuntimeDisposed, and runs nothing", async () => {
    const rings: Array<string> = [];

    const runtime = runtimeSetup({
      app: doors,
      services: ringingBell(Effect.void),
    }).construct();

    await Effect.runPromise(runtime.ready());
    runtime.ensureActor(front).send(Door.E.Ring({ tone: "ding" }));
    await Effect.runPromise(Effect.yieldNow);
    // The disposal waits up to its bound for the ring; runPromise asked meanwhile is refused.
    Effect.runFork(runtime.dispose());

    const refused = await rejection(runtime.runPromise(Effect.sync(() => rings.push("dong"))));

    assert.deepStrictEqual(codeOf(refused), Option.some("RuntimeDisposed"));
    assert.deepStrictEqual(rings, []);
  });
});

// How a fiber ended within a hundred host tasks, or none while it still runs: a boot dispose never
// cuts fails its row on the assertion, not its time limit.
const endedSoon = async <A, E>(fiber: Fiber.Fiber<A, E>) => {
  for (let n = 0; n < 100 && fiber.pollUnsafe() === undefined; n += 1)
    await Effect.runPromise(Effect.yieldNow);

  return Option.fromUndefinedOr(fiber.pollUnsafe());
};

describe("a boot cut by dispose (Runtime O6)", () => {
  it("Runtime O6: dispose during Booting makes ready fail RuntimeDisposed, keeping the boot's own failure and its interrupt", async () => {
    const hangs = Layer.succeed(
      Store,
      Store.of({
        load: Effect.onInterrupt(Effect.never, () => Effect.die("the store's load did not abort")),
        write: () => Effect.void,
        clear: Effect.void,
      }),
    );

    const runtime = runtimeSetup({
      app: notes,
      services: Layer.merge(bell, hangs),
      scope: "close",
      persistence: { captureMs: 0 },
    }).construct();

    const booting = Effect.runFork(runtime.ready());
    await Effect.runPromise(Effect.yieldNow);
    Effect.runFork(runtime.dispose());
    const ready = await endedSoon(booting);

    assert.deepStrictEqual(codesIn(ready), ["RuntimeDisposed"]);
    assert.ok(
      Option.exists(Option.filter(ready, Exit.isFailure), (e) => Cause.hasInterrupts(e.cause)),
      "the boot's interrupt kept",
    );
    assert.ok(
      firstCauseIn(ready).includes("the store's load did not abort"),
      "the boot's failure kept",
    );
  });

  it("Runtime O6: a services Layer that fails while dispose cuts the boot makes ready fail RuntimeDisposed, keeping the services' failure", async () => {
    const gate = Latch.makeUnsafe();

    const services = Layer.merge(
      bell,
      Layer.effectDiscard(
        Effect.uninterruptible(
          gate.await.pipe(Effect.andThen(Effect.fail("the services refused to start"))),
        ),
      ),
    );

    const runtime = runtimeSetup({ app: doors, services }).construct();
    const booting = Effect.runFork(runtime.ready());
    await Effect.runPromise(Effect.yieldNow);
    const disposing = Effect.runPromise(Effect.exit(runtime.dispose()));
    await Effect.runPromise(Effect.yieldNow);
    gate.openUnsafe();
    await disposing;
    const ready = await endedSoon(booting);

    assert.deepStrictEqual(codesIn(ready), ["RuntimeDisposed"]);
    assert.ok(
      firstCauseIn(ready).includes("the services refused to start"),
      "the services' failure kept",
    );
  });
});

// An intent-status read that never answers, whose interrupt cleanup is `cleanup`.
const statusOf = (cleanup: Effect.Effect<void>) =>
  resource({
    id: "Close/status",
    input: { intent: Schema.String },
    key: ["intent"],
    services: [],
    staleTime: 0,
    gcTime: 0,
    lookup: () => Effect.onInterrupt(Effect.never, () => cleanup),
  });

const watchingOver = (cleanup: Effect.Effect<void>) => {
  const status = statusOf(cleanup);

  const Watch = definition({
    id: "Close/Watch",
    states: ["OPEN"],
    events: { Look: {} },
    internalEvents: { Seen: {}, Unseen: {} },
    memory: {},
    operations: ({ E }) => ({
      status: status.outcomes({ success: E.Seen, failure: { Defect: E.Unseen } }),
    }),
  });

  const WatchMachine = machine(Watch, ({ S, O }) => ({
    default: S.OPEN,
    on: {
      Look: { actions: [O.status.lookup(() => ({ intent: "pi1" }))] },
      Seen: {},
      Unseen: {},
    },
  }));

  const runtime = runtimeSetup({
    app: app({ id: "watch", machines: { watch: WatchMachine } }),
  }).construct();

  Effect.runSync(runtime.ready());

  return { runtime, watch: actorRef(WatchMachine, "pi1"), look: Watch.E.Look() };
};

// Lets the host's queued tasks run, so a forked read starts and an interrupted one's exit is seen.
const tick = () => Effect.runPromise(Effect.yieldNow);

// What an ensure threw, or nothing when it returned a handle.
// FLOW_STATE_ALLOW_UNKNOWN: whatever an ensure threw.
const ensureThrown = (ensure: () => unknown) =>
  Result.match(Result.try({ try: ensure, catch: (e: unknown) => e }), {
    onSuccess: () => undefined,
    onFailure: (e) => e,
  });

describe("a ref whose ended actor's cleanup failed (Actors R23)", () => {
  // Operations, Releases: a read's request is its entry's, in the Runtime's work, so its released
  // call's failed cleanup is the Runtime's to report; the ref stays free.
  it("Operations, Releases: an actor disposed while its read is out, whose cleanup dies, leaves its ref free: later ensures run", async () => {
    const { runtime, watch, look } = watchingOver(Effect.die("the status stream did not close"));
    runtime.ensureActor(watch).send(look);
    await tick();
    runtime.disposeActor(watch);
    await tick();

    for (const thrown of [
      ensureThrown(() => runtime.ensureActor(watch)),
      ensureThrown(() => runtime.ensureActor(watch)),
    ])
      assert.equal(thrown, undefined);
  });

  it("Operations, Releases: a cleanup that dies only after the ref was ensured again leaves it free", async () => {
    const { runtime, watch, look } = watchingOver(
      Effect.andThen(Effect.yieldNow, Effect.die("the status stream did not close")),
    );

    runtime.ensureActor(watch).send(look);
    await tick();
    runtime.disposeActor(watch);
    runtime.ensureActor(watch);
    await tick();
    await tick();

    assert.equal(
      ensureThrown(() => runtime.ensureActor(watch)),
      undefined,
    );
  });

  it("Actors R23: after a failed cleanup, a second disposeActor leaves the next ensure to start the actor", async () => {
    const { runtime, watch, look } = watchingOver(Effect.die("the status stream did not close"));
    runtime.ensureActor(watch).send(look);
    await tick();
    runtime.disposeActor(watch);
    await tick();
    runtime.disposeActor(watch);

    assert.equal(
      ensureThrown(() => runtime.ensureActor(watch)),
      undefined,
    );
  });

  it("Actors R23: a read whose cleanup succeeds leaves the ref free", async () => {
    const { runtime, watch, look } = watchingOver(Effect.void);
    runtime.ensureActor(watch).send(look);
    await tick();
    runtime.disposeActor(watch);
    await tick();

    assert.equal(
      ensureThrown(() => runtime.ensureActor(watch)),
      undefined,
    );
  });
});

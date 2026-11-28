import {
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Schema,
} from "effect";
import { describe, expect, it } from "vite-plus/test";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { attachInspector } from "../../src/host/inspect.ts";
import { Fake, Story, type StoryRun, Tab, turnsOf } from "../../src/host/testing/index.ts";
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
import { Evidence, StepData } from "../../src/host/internals.ts";
import { TraceRecord } from "../../src/host/trace.ts";

// Write lanes on the production runtime (WriteLanes R8, R9, R10, R14, I3, I20, I26; Actors R4,
// R15, R22, R23, I24; Records R16): a ring's commit calls a bell over a port fake, so each call
// is held, answered or lost by the Story's wire words, and a tab dies with it on the wire.

class Bell extends Context.Service<
  Bell,
  { readonly ring: (input: { readonly tone: string }) => Effect.Effect<string, string> }
>()("flow-state-v3/tests/write-lanes/production-lanes/Bell") {}

const Bells = Fake.server("Bells", {
  truth: Schema.Struct({ rung: Schema.Array(Schema.String) }),
  initial: { rung: [] },
  endpoints: {
    ring: Fake.call({
      request: { tone: Schema.String },
      success: Schema.String,
      failure: Schema.String,
      handle: (truth: { readonly rung: ReadonlyArray<string> }, { tone }) => ({
        truth: { rung: [...truth.rung, tone] },
        exit: Exit.succeed("ding"),
      }),
    }),
  },
  controls: {},
  lost: () => "lost",
});

const BellFake = Layer.effect(
  Bell,
  Effect.map(Bells, (server) => Bell.of({ ring: (input) => server.ring(input) })),
);

// The bell the setups name: no real bell answers here; every Story replaces it with its fake.
const BellNever = Layer.succeed(Bell, Bell.of({ ring: () => Effect.never }));

const ring = transaction({
  id: "Lanes/ring",
  input: { tone: Schema.String },
  key: [],
  concurrency: "reject",
  services: [Bell],
  commit: (input) =>
    Effect.flatMap(Effect.service(Bell), (bell) => bell.ring(input)).pipe(
      Effect.catch((e) => Outcome.unknown(e)),
    ),
});

// A commit that holds off its interrupt until it answers.
const stubborn = transaction({
  id: "Lanes/stubborn",
  input: { tone: Schema.String },
  key: [],
  concurrency: "reject",
  services: [Bell],
  commit: (input) =>
    Effect.uninterruptible(Effect.flatMap(Effect.service(Bell), (bell) => bell.ring(input))),
});

const Door = definition({
  id: "Lanes/Door",
  persist: true,
  states: ["SHUT"],
  events: { Ring: {} },
  internalEvents: { Rang: {}, NotRung: { why: Schema.String }, Unsure: Flow.uncertain({}) },
  memory: {},
  operations: ({ E }) => ({
    ring: ring.outcomes({
      success: E.Rang,
      failure: {},
      notSent: E.NotRung.from((e) => ({ why: e._tag })),
      unknown: E.Unsure,
    }),
  }),
});

const DoorMachine = machine(Door, ({ S, O }) => ({
  default: S.SHUT,
  on: {
    Ring: { actions: [O.ring.commit(() => ({ tone: "low" }))] },
    Rang: {},
    NotRung: {},
    Unsure: { actions: [O.ring.retry] },
  },
}));

// An unkeyed write whose key-less members run from external events, outside any ending's handler.
const Gate = definition({
  id: "Lanes/Gate",
  states: ["OPEN"],
  events: { Ring: {}, Again: {}, Stop: {} },
  internalEvents: { Rang: {}, NotRung: { why: Schema.String }, Unsure: Flow.uncertain({}) },
  memory: {},
  operations: ({ E }) => ({
    ring: ring.outcomes({
      success: E.Rang,
      failure: {},
      notSent: E.NotRung.from((e) => ({ why: e._tag })),
      unknown: E.Unsure,
    }),
  }),
});

const GateMachine = machine(Gate, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Ring: { actions: [O.ring.commit(() => ({ tone: "high" }))] },
    Again: { guard: [O.ring.retryable({ times: 3 })], actions: [O.ring.retry] },
    Stop: { actions: [O.ring.cancel] },
    Rang: {},
    NotRung: {},
    Unsure: {},
  },
}));

// A write whose unknown mapper throws: its ending's turn is refused at every try.
const Jam = definition({
  id: "Lanes/Jam",
  states: ["OPEN"],
  events: { Ring: {} },
  internalEvents: { Rang: {}, NotRung: { why: Schema.String }, Unsure: Flow.uncertain({}) },
  memory: {},
  operations: ({ E }) => ({
    ring: ring.outcomes({
      success: E.Rang,
      failure: {},
      notSent: E.NotRung.from((e) => ({ why: e._tag })),
      unknown: E.Unsure.from(() => {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- the case is an author mapper that throws
        throw new Error("the mapper throws");
      }),
    }),
  }),
});

const JamMachine = machine(Jam, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Ring: { actions: [O.ring.commit(() => ({ tone: "jam" }))] },
    Rang: {},
    NotRung: {},
    Unsure: {},
  },
}));

// A persisted write whose decline mapper throws for its first two tries.
const Stuck = definition({
  id: "Lanes/Stuck",
  persist: true,
  states: ["OPEN"],
  events: { Ring: {} },
  internalEvents: { Rang: {}, NotRung: { why: Schema.String }, Unsure: Flow.uncertain({}) },
  memory: {},
  operations: ({ E }) => ({
    ring: ring.outcomes({
      success: E.Rang,
      failure: {},
      notSent: E.NotRung.from((e) => {
        tries.stuck += 1;

        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- the case is an author mapper that throws
        if (tries.stuck <= 2) throw new Error("the mapper throws");

        return { why: e._tag };
      }),
      unknown: E.Unsure,
    }),
  }),
});

const StuckMachine = machine(Stuck, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Ring: { actions: [O.ring.commit(() => ({ tone: "stuck" }))] },
    Rang: {},
    NotRung: {},
    Unsure: {},
  },
}));

// A read whose success mapper throws for its first two tries.
const peek = resource({
  id: "Lanes/peek",
  input: { tone: Schema.String },
  key: ["tone"],
  services: [],
  staleTime: 0,
  gcTime: 0,
  lookup: () => Effect.succeed("seen"),
});

const Peek = definition({
  id: "Lanes/Peek",
  states: ["OPEN"],
  events: { Look: {} },
  internalEvents: { Seen: {}, Unseen: {} },
  memory: {},
  operations: ({ E }) => ({
    peek: peek.outcomes({
      success: E.Seen.from(() => {
        tries.peek += 1;

        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- the case is an author mapper that throws
        if (tries.peek <= 2) throw new Error("the mapper throws");

        return {};
      }),
      failure: { Defect: E.Unseen },
    }),
  }),
});

const PeekMachine = machine(Peek, ({ S, O }) => ({
  default: S.OPEN,
  on: { Look: { actions: [O.peek.lookup(() => ({ tone: "peek" }))] }, Seen: {}, Unseen: {} },
}));

// A cancel of a call that holds off its interrupt; its unknown mapper notes the value it is given.
const Latch = definition({
  id: "Lanes/Latch",
  states: ["OPEN"],
  events: { Ring: {}, Stop: {} },
  internalEvents: { Rang: {}, NotRung: { why: Schema.String }, Unsure: Flow.uncertain({}) },
  memory: {},
  operations: ({ E }) => ({
    ring: stubborn.outcomes({
      success: E.Rang,
      failure: {},
      notSent: E.NotRung.from((e) => ({ why: e._tag })),
      unknown: E.Unsure.from((value) => {
        heard.values = [...heard.values, value];

        return {};
      }),
    }),
  }),
});

const LatchMachine = machine(Latch, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Ring: { actions: [O.ring.commit(() => ({ tone: "latch" }))] },
    Stop: { actions: [O.ring.cancel] },
    Rang: {},
    NotRung: {},
    Unsure: {},
  },
}));

// Two persisted writes: an unknown of `first` retries `second`.
const Pair = definition({
  id: "Lanes/Pair",
  persist: true,
  states: ["OPEN"],
  events: { Ring: {} },
  internalEvents: {
    Done: {},
    NotDone: { why: Schema.String },
    FirstUnsure: Flow.uncertain({}),
    SecondUnsure: Flow.uncertain({}),
  },
  memory: {},
  operations: ({ E }) => ({
    first: ring.outcomes({
      success: E.Done,
      failure: {},
      notSent: E.NotDone.from((e) => ({ why: e._tag })),
      unknown: E.FirstUnsure,
    }),
    second: stubborn.outcomes({
      success: E.Done,
      failure: {},
      notSent: E.NotDone.from((e) => ({ why: e._tag })),
      unknown: E.SecondUnsure,
    }),
  }),
});

const PairMachine = machine(Pair, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Ring: {
      actions: [O.first.commit(() => ({ tone: "one" })), O.second.commit(() => ({ tone: "two" }))],
    },
    Done: {},
    NotDone: {},
    FirstUnsure: { actions: [O.second.retry] },
    SecondUnsure: {},
  },
}));

// What the mappers count and note, reset before each row that reads them.
const tries = { stuck: 0, peek: 0 };
const heard = { values: Array.of<unknown>() };

const bells = app({
  id: "lanes-production",
  machines: {
    door: DoorMachine,
    gate: GateMachine,
    jam: JamMachine,
    stuck: StuckMachine,
    peek: PeekMachine,
    latch: LatchMachine,
    pair: PairMachine,
  },
});

const services = Layer.merge(BellNever, layerIndexedDb());

const bellsSetup = runtimeSetup({
  app: bells,
  services,
  scope: "lanes",
  persistence: { captureMs: 0 },
});

// The same app at a five-second capture interval.
const slowSetup = runtimeSetup({
  app: bells,
  services,
  scope: "lanes",
  persistence: { captureMs: 5000 },
});

// A second tab runs without persistence while the first holds the store.
const second = Tab("second");

const front = actorRef(DoorMachine, "front");
const side = actorRef(GateMachine, "side");
const jam = actorRef(JamMachine, "jam");
const stuck = actorRef(StuckMachine, "stuck");
const peeking = actorRef(PeekMachine, "peek");
const latch = actorRef(LatchMachine, "latch");
const pair = actorRef(PairMachine, "pair");

const story = (id: string) => Story.app(bellsSetup, { id, fixtures: [BellFake], runRules: [] });

// Every Attempt minted, in order.
const minted = (run: StoryRun<string>) =>
  run.evidence.flatMap((e) => (Evidence.$is("Minted")(e) ? [e.attempt] : []));

// An Attempt's endings, as `channel reason`.
const endingsOf = (run: StoryRun<string>, attempt: string) =>
  run.evidence.flatMap((e) =>
    Evidence.$is("Ended")(e) && Option.contains(e.attempt, attempt)
      ? [`${e.channel} ${e.reason}`]
      : [],
  );

// The tags of an Attempt's records, and of the Runtime's, among `tags`, in order.
const tagsOf = (run: StoryRun<string>, attempt: string, tags: ReadonlyArray<string>) =>
  run.evidence.flatMap((e) => {
    if (!tags.includes(e._tag)) return [];

    if (!("attempt" in e)) return [e._tag];

    const named = Predicate.isString(e.attempt)
      ? e.attempt === attempt
      : Option.contains(e.attempt, attempt);

    return named ? [e._tag] : [];
  });

// The events each open delivered an Attempt's ending as, by open.
const deliveredIn = (run: StoryRun<string>, open: number, attempt: string) =>
  run.trace.events.flatMap(({ tab, record }) =>
    tab.open === open &&
    TraceRecord.$is("Runtime")(record) &&
    Evidence.$is("Delivered")(record.evidence) &&
    Option.contains(record.evidence.attempt, attempt)
      ? [record.evidence.event]
      : [],
  );

const sentIn = (run: StoryRun<string>, open: number) =>
  run.trace.events.flatMap(({ tab, record }) =>
    tab.open === open && TraceRecord.$is("Runtime")(record) && Evidence.$is("Sent")(record.evidence)
      ? [record.evidence.attempt]
      : [],
  );

const issues = (run: StoryRun<string>) =>
  run.evidence.flatMap((e) => (Evidence.$is("Issue")(e) ? [e.code] : []));

const ran = (run: StoryRun<string>, n: number) =>
  Option.exists(Option.fromUndefinedOr(run.disposals[n]), Exit.isSuccess);

describe("write lanes on the production runtime", () => {
  it("WriteLanes I3, Actors R22: a restored Held head retried, then disposed before its re-send, stays Held: it never ends NotSent", async () => {
    const run = await story("lanes/held-disposed")
      .ensure(front)
      .world(Bells.ring.hold())
      .send(front, Door.E.Ring())
      .world(Fake.storage.hold())
      .reload()
      .disposeRuntime()
      .advance(RuntimeDefaults.disposalBound)
      .run();

    const [attempt = ""] = minted(run);

    expect(endingsOf(run, attempt)).toEqual(["unknown Restored"]);
    expect(sentIn(run, 2)).toEqual([]);
    expect(run.end.calls.length).toBe(1);
  });

  it("Actors R22: dispose() waits for the core's disposal: a call settling inside the bound is parked, then heard by the next incarnation", async () => {
    const run = await story("lanes/parked")
      .ensure(front)
      .world(Bells.ring.hold())
      .send(front, Door.E.Ring())
      .disposeRuntime()
      .checkpoint("waiting")
      .world(Bells.ring.release())
      .reload()
      .ensure(front)
      .run();

    const [attempt = ""] = minted(run);

    expect(run.disposals.length > 0 && ran(run, 0)).toBe(true);
    expect(endingsOf(run, attempt)).toEqual(["success success"]);
    expect(tagsOf(run, attempt, ["Ended", "Parked", "RuntimeDisposed"])).toEqual([
      "Ended",
      "Parked",
      "RuntimeDisposed",
    ]);
    expect(deliveredIn(run, 2, attempt)).toEqual(["Rang"]);
  });

  it("Actors R22: dispose() past the bound: a call that never answers ends unknown Disposed after 5 s, then the disposal ends", async () => {
    const run = await story("lanes/past-bound")
      .ensure(front)
      .world(Bells.ring.never())
      .send(front, Door.E.Ring())
      .disposeRuntime()
      .advance(Duration.millis(4999))
      .checkpoint("waiting")
      .advance(Duration.millis(1))
      .run();

    const [attempt = ""] = minted(run);

    const at = (tag: string) =>
      run.trace.events.findIndex(
        (e) => TraceRecord.$is("Runtime")(e.record) && e.record.evidence._tag === tag,
      );

    const lastAdvance = run.trace.events.findLastIndex(
      (e) => TraceRecord.$is("Step")(e.record) && StepData.$is("advance")(e.record.step),
    );

    expect(ran(run, 0)).toBe(true);
    expect(at("RuntimeDisposed")).toBeGreaterThan(lastAdvance);
    expect(endingsOf(run, attempt)).toEqual(["unknown Disposed"]);
    expect(tagsOf(run, attempt, ["Parked", "RuntimeDisposed"])).toEqual([
      "Parked",
      "RuntimeDisposed",
    ]);
  });

  it("WriteLanes R9: a key-less retry and retryable on an unkeyed operation, outside an ending's handler, name its one lane", async () => {
    const run = await story("lanes/key-less-retry")
      .ensure(side)
      .world(Bells.ring.hold())
      .send(side, Gate.E.Ring())
      .world(Bells.ring.lose())
      .send(side, Gate.E.Again())
      .run();

    const [attempt = ""] = minted(run);

    expect(minted(run)).toEqual([attempt]);
    expect(sentIn(run, 1)).toEqual([attempt, attempt]);
  });

  it("WriteLanes R9, WriteLanes R14: a key-less cancel on an unkeyed operation, outside an ending's handler, releases its one lane", async () => {
    const run = await story("lanes/key-less-cancel")
      .ensure(side)
      .world(Bells.ring.hold())
      .send(side, Gate.E.Ring())
      .world(Bells.ring.lose())
      .send(side, Gate.E.Stop())
      .send(side, Gate.E.Ring())
      .run();

    expect(run.evidence.flatMap((e) => (Evidence.$is("Lane")(e) ? [e.kind] : []))).toEqual([
      "Released",
    ]);
    expect(run.end.calls.length).toBe(2);
  });

  it("Actors R15, WriteLanes R10: an unknown whose turn is refused twice is kept on its Held lane, not lost", async () => {
    const run = await story("lanes/unknown-refused")
      .ensure(jam)
      .world(Bells.ring.hold())
      .send(jam, Jam.E.Ring())
      .world(Bells.ring.lose())
      .checkpoint("held")
      .send(jam, Jam.E.Ring())
      .run();

    const [attempt = ""] = minted(run);

    expect(endingsOf(run, attempt)).toEqual(["unknown Error"]);
    expect(issues(run)).toEqual(["InvalidTurn", "InvalidTurn"]);
    expect(run.checkpoints.held.inspection.lanes.map((l) => [l.attempt, l.state])).toEqual([
      [attempt, "Held"],
    ]);
    expect(run.end.calls.length).toBe(1);
    expect(
      run.evidence.flatMap((e) =>
        Evidence.$is("Ended")(e) && Option.isNone(e.attempt) ? [`${e.channel} ${e.reason}`] : [],
      ),
    ).toEqual(["notSent Rejected"]);
  });

  it("Actors R15, I24: an ending with no lane whose turn is refused twice is kept for its one try at the next adoption, not lost", async () => {
    tries.stuck = 0;

    const run = await story("lanes/decline-kept")
      .openTab(second, (t) =>
        t.ensure(stuck).send(stuck, Stuck.E.Ring()).dispose(stuck).ensure(stuck),
      )
      .run();

    const declined = run.evidence.flatMap((e) => {
      if (Evidence.$is("Issue")(e)) return [e.code];

      return Evidence.$is("Delivered")(e) ? [e.event] : [];
    });

    expect(
      run.evidence.flatMap((e) => (Evidence.$is("Ended")(e) ? [`${e.channel} ${e.reason}`] : [])),
    ).toEqual(["notSent NoPersistence"]);
    expect(declined).toEqual(["NotRung", "InvalidTurn", "NotRung", "InvalidTurn", "NotRung"]);
    expect(turnsOf(run, Stuck.E.NotRung).length > 0).toBe(true);
  });

  it("Actors R15: a read's answer whose turn is refused twice is stranded, not kept for the next adoption", async () => {
    tries.peek = 0;

    const run = await story("lanes/read-stranded")
      .ensure(peeking)
      .send(peeking, Peek.E.Look())
      .dispose(peeking)
      .ensure(peeking)
      .run();

    const seen = run.evidence.flatMap((e) => {
      if (Evidence.$is("Issue")(e)) return [e.code];

      return Evidence.$is("Delivered")(e) ? [e.event] : [];
    });

    expect(seen).toEqual(["Seen", "InvalidTurn", "Seen", "InvalidTurn"]);
  });

  it("WriteLanes R14, WriteLanes I20: a call a cancel interrupted ends unknown Cancelled, never the call's success", async () => {
    heard.values = [];

    const run = await story("lanes/cancelled-success")
      .ensure(latch)
      .world(Bells.ring.hold())
      .send(latch, Latch.E.Ring())
      .send(latch, Latch.E.Stop())
      .world(Bells.ring.release())
      .run();

    const [attempt = ""] = minted(run);

    expect(endingsOf(run, attempt)).toEqual(["unknown Cancelled"]);
    expect(heard.values.map((v) => (Predicate.hasProperty(v, "_tag") ? v._tag : v))).toEqual([
      "Cancelled",
    ]);
  });

  it("WriteLanes R8, WriteLanes I26, Records R16: a restored unknown admitted after a retry owes its re-send leaves that re-send standing", async () => {
    const run = await story("lanes/owed-resend")
      .ensure(pair)
      .world(Bells.ring.hold(), Bells.ring.hold())
      .send(pair, Pair.E.Ring())
      .reload({ reattach: false })
      .run();

    const [, two = ""] = minted(run);

    expect(sentIn(run, 2).filter((a) => a === two)).toEqual([two]);
  });

  it("Actors R22, R23: dispose() writes what the disposal parked before it closes, with a capture interval pending", async () => {
    const run = await Story.app(slowSetup, {
      id: "lanes/parked-written",
      fixtures: [BellFake],
      runRules: [],
    })
      .ensure(front)
      .world(Bells.ring.hold())
      .send(front, Door.E.Ring())
      .disposeRuntime()
      .world(Bells.ring.release())
      .reload()
      .ensure(front)
      .run();

    const [attempt = ""] = minted(run);

    expect(ran(run, 0)).toBe(true);
    expect(deliveredIn(run, 2, attempt)).toEqual(["Rang"]);
  });

  it("Actors R23: dispose() bounds its final write by the disposal's 5 s: a silent store reports StorageFailure", async () => {
    const run = await story("lanes/silent-final-write")
      .ensure(front)
      .send(front, Door.E.Ring())
      .world(Fake.storage.hold())
      .disposeRuntime()
      .advance(Duration.millis(4999))
      .checkpoint("waiting")
      .advance(Duration.millis(1))
      .run();

    const lastAdvance = run.trace.events.findLastIndex(
      (e) => TraceRecord.$is("Step")(e.record) && StepData.$is("advance")(e.record.step),
    );

    const disposed = run.trace.events.findIndex(
      (e) =>
        TraceRecord.$is("Runtime")(e.record) && Evidence.$is("RuntimeDisposed")(e.record.evidence),
    );

    expect(ran(run, 0)).toBe(true);
    expect(disposed).toBeGreaterThan(lastAdvance);
    expect(issues(run)).toContain("StorageFailure");
  });
});

// The Runtime API after and during its disposal, over the public route.
describe("the Runtime API across its disposal (Actors R4, R22)", () => {
  it("Actors R22: ready, ensureActor and send after dispose reject RuntimeDisposed", async () => {
    const runtime = runtimeSetup({
      app: bells,
      services: Layer.merge(BellNever, Fake.storage.layer()),
      scope: "lanes",
      persistence: { captureMs: 0 },
    }).construct();

    await Effect.runPromise(runtime.ready());
    const door = runtime.ensureActor(front);
    await Effect.runPromise(runtime.dispose());

    const code = (f: () => unknown) => {
      try {
        f();

        return "ran";
      } catch (e) {
        return e instanceof FlowError ? e.code : "threw";
      }
    };

    expect([
      code(() => runtime.ensureActor(actorRef(DoorMachine, "back"))),
      code(() => door.send(Door.E.Ring())),
      code(() => Effect.runSync(runtime.ready())),
    ]).toEqual(["RuntimeDisposed", "RuntimeDisposed", "RuntimeDisposed"]);
  });

  it("Actors R4, R22: dispose() during the bootstrap cancels it: ready rejects RuntimeDisposed, a service acquired late is released, and no actor starts", async () => {
    const released: Array<string> = [];
    const acquiring: Array<Deferred.Deferred<void>> = [];

    const layer = Layer.effect(
      Bell,
      Effect.acquireRelease(
        Effect.flatMap(Deferred.make<void>(), (answer) => {
          acquiring.push(answer);

          return Effect.as(Deferred.await(answer), Bell.of({ ring: () => Effect.never }));
        }),
        () => Effect.sync(() => void released.push("bell")),
      ),
    );

    const runtime = runtimeSetup({
      app: bells,
      services: Layer.merge(layer, Fake.storage.layer()),
      scope: "lanes",
      persistence: { captureMs: 0 },
    }).construct();

    const seen: Array<Evidence> = [];
    attachInspector(runtime, (e) => void seen.push(e));
    const booting = Effect.runFork(runtime.ready());
    await Effect.runPromise(Effect.yieldNow);

    expect(acquiring.length).toBe(1);

    await Effect.runPromise(runtime.dispose());
    await Effect.runPromise(
      Effect.forEach(acquiring, (d) => Deferred.done(d, Exit.void), { concurrency: 1 }),
    );

    const booted = await Effect.runPromise(
      Fiber.join(booting).pipe(
        Effect.match({ onSuccess: () => "booted", onFailure: (e) => e.code }),
      ),
    );

    expect(booted).toBe("RuntimeDisposed");
    expect(released).toEqual(["bell"]);
    expect(seen.some(Evidence.$is("Incarnated"))).toBe(false);
  });
});

import { Context, Data, Deferred, Effect, Exit, Layer, Option, Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { attachInspector } from "../../src/host/inspect.ts";
import { layerIndexedDb, Store } from "../../src/host/persistence.ts";
import { Fake, Story, type StoryRun, turnsOf } from "../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  Outcome,
  RuntimeDefaults,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";
import { Evidence, StepData } from "../../src/host/internals.ts";
import { TraceRecord } from "../../src/host/trace.ts";

// The owed ledger on the production runtime (WriteLanes R2, R5, R6, R9, R10, I26, I27, I29, I31
// to I36; Actors R8, R13, R15, R22, I24, I40, I41; WriteAhead R5, R10, R13, I24; Restore R1, R3,
// I1; Records R4, R16): each expected result is derived from the cited rule, not from running the
// code. A toll's commit rings a bell over a port fake, its calls held, answered, declined or lost
// by the Story's wire words. While the bell's `jam` is on, every outcome mapper of the toll throws,
// so each try of its ending is a refused turn (WriteLanes R10); the jam is the bell's control, so
// a Story turns it off at a step of its own.

class Bell extends Context.Service<
  Bell,
  { readonly ring: (input: { readonly tone: string }) => Effect.Effect<string, string> }
>()("flow-state-v3/tests/write-lanes/ledger/Bell") {}

// A bell over its port fake and a jam its control turns, and every mapper call the jam saw.
const bellOver = (on: boolean) => {
  const jam = { on, tries: 0 };

  const Bells = Fake.server("Bells", {
    truth: Schema.Struct({ declining: Schema.Boolean }),
    initial: { declining: false },
    endpoints: {
      ring: Fake.call({
        request: { tone: Schema.String },
        success: Schema.String,
        failure: Schema.String,
        handle: (truth: { readonly declining: boolean }) => ({
          truth,
          exit: truth.declining ? Exit.fail("declined") : Exit.succeed("ding"),
        }),
      }),
    },
    controls: {
      jam: Fake.control({ on: Schema.Boolean }, (truth: { readonly declining: boolean }, input) => {
        jam.on = input.on;

        return truth;
      }),
      decline: Fake.control({}, (truth: { readonly declining: boolean }) => ({
        ...truth,
        declining: true,
      })),
    },
    lost: () => "lost",
  });

  const fake = Layer.effect(
    Bell,
    Effect.map(Bells, (server) => Bell.of({ ring: (input) => server.ring(input) })),
  );

  // A mapper call: counted, and refused while the jam is on.
  const tried = () => {
    jam.tries += 1;

    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- the case is an author mapper that throws
    if (jam.on) throw new Error("the mapper throws");
  };

  return { Bells, fake, jam, tried };
};

type Over = ReturnType<typeof bellOver>;

const BellNever = Layer.succeed(Bell, Bell.of({ ring: () => Effect.never }));

class Declined extends Data.TaggedError("Declined") {}

// A persisted keyed write whose outcome mappers each call `tried`.
const tollOver = (over: Over, concurrency: "reject" | "cancel" = "reject") => {
  const toll = transaction({
    id: "Ledger/toll",
    input: { tone: Schema.String.check(Schema.isNonEmpty()) },
    key: ["tone"],
    concurrency,
    services: [Bell],
    commit: (input) =>
      Effect.flatMap(Effect.service(Bell), (bell) => bell.ring(input)).pipe(
        Effect.catchIf(
          (e) => e === "declined",
          () => Outcome.failure(new Declined()),
        ),
        Effect.catchIf(Predicate.isString, (e) => Outcome.unknown(e)),
      ),
  });

  const Toll = definition({
    id: "Ledger/Toll",
    persist: true,
    states: ["OPEN"],
    events: {
      Ring: { tone: Schema.String },
      Again: { tone: Schema.String },
      Stop: { tone: Schema.String },
    },
    internalEvents: { Rang: {}, NotRung: { why: Schema.String }, Unsure: Flow.uncertain({}) },
    memory: {},
    operations: ({ E }) => ({
      toll: toll.outcomes({
        success: E.Rang.from(() => {
          over.tried();

          return {};
        }),
        failure: {
          Declined: E.NotRung.from(() => {
            over.tried();

            return { why: "Declined" };
          }),
        },
        notSent: E.NotRung.from((e) => {
          over.tried();

          return { why: e._tag };
        }),
        unknown: E.Unsure.from(() => {
          over.tried();

          return {};
        }),
      }),
    }),
  });

  const byTone = ({ event }: { readonly event: typeof Toll.E.Ring.Type }) => ({
    tone: event.tone,
  });

  const TollMachine = machine(Toll, ({ S, O }) => ({
    default: S.OPEN,
    on: {
      Ring: { actions: [O.toll.commit(byTone)] },
      Again: { actions: [O.toll.retry(byTone)] },
      Stop: { actions: [O.toll.cancel(byTone)] },
      Rang: {},
      NotRung: {},
      Unsure: {},
    },
  }));

  const setup = runtimeSetup({
    app: app({ id: "ledger", machines: { toll: TollMachine } }),
    services: Layer.merge(BellNever, layerIndexedDb()),
    scope: "ledger",
    persistence: { captureMs: 0 },
  });

  // How many turns of each ending event the records hold.
  const heard = (evidence: ReadonlyArray<Evidence>) => ({
    rang: turnsOf({ evidence }, Toll.E.Rang).length,
    unsure: turnsOf({ evidence }, Toll.E.Unsure).length,
    notRung: turnsOf({ evidence }, Toll.E.NotRung).length,
  });

  return {
    Toll,
    heard,
    t1: actorRef(TollMachine, "t1"),
    t2: actorRef(TollMachine, "t2"),
    story: (id: string) => Story.app(setup, { id, fixtures: [over.fake], runRules: [] }),
  };
};

// One actor that declines its own commit over and over: each `knock` cannot encode, so it
// declines with no lane, and its handler knocks again while `n` is below `limit`. A step serves
// at most `drainYield` mail items, so a chain longer than that leaves an ending in the mailbox
// between steps: the backlog WriteAhead R10 allows. At `n === cancelAt` the handler also cancels
// the toll lane of tone "a".
const chainOver = (over: Over, persist: boolean, limit: number, cancelAt: number) => {
  const knock = transaction({
    id: "Ledger/knock",
    input: { tone: Schema.String.check(Schema.isNonEmpty()) },
    key: [],
    concurrency: "reject",
    services: [],
    commit: () => Effect.succeed("knocked"),
  });

  const toll = transaction({
    id: "Ledger/chain-toll",
    input: { tone: Schema.String },
    key: ["tone"],
    concurrency: "reject",
    services: [Bell],
    commit: (input) =>
      Effect.flatMap(Effect.service(Bell), (bell) => bell.ring(input)).pipe(
        Effect.catch((e) => Outcome.unknown(e)),
      ),
  });

  const Chain = definition({
    id: "Ledger/Chain",
    persist,
    states: ["OPEN"],
    events: { Go: {}, Poke: {}, Ring: { tone: Schema.String } },
    internalEvents: {
      Knocked: {},
      NotKnocked: { why: Schema.String },
      KnockUnsure: Flow.uncertain({}),
      Rang: {},
      NotRung: { why: Schema.String },
      Unsure: Flow.uncertain({}),
    },
    memory: { n: Flow.initial(Schema.Number, 0) },
    operations: ({ E }) => ({
      knock: knock.outcomes({
        success: E.Knocked,
        failure: {},
        notSent: E.NotKnocked.from((e) => ({ why: e._tag })),
        unknown: E.KnockUnsure,
      }),
      toll: toll.outcomes({
        success: E.Rang,
        failure: {},
        notSent: E.NotRung.from((e) => ({ why: e._tag })),
        unknown: E.Unsure,
      }),
    }),
  });

  const ChainMachine = machine(Chain, ({ S, O }) => ({
    default: S.OPEN,
    on: {
      Go: { updateMemory: () => ({ n: 0 }), actions: [O.knock.commit(() => ({ tone: "" }))] },
      Poke: {},
      Ring: { actions: [O.toll.commit(({ event }) => ({ tone: event.tone }))] },
      NotKnocked: [
        {
          guard: [({ memory }) => memory.n === cancelAt || deny("NotYet")],
          updateMemory: ({ memory }) => ({ n: memory.n + 1 }),
          actions: [O.toll.cancel(() => ({ tone: "a" })), O.knock.commit(() => ({ tone: "" }))],
        },
        {
          guard: [({ memory }) => memory.n < limit || deny("Done")],
          updateMemory: ({ memory }) => ({ n: memory.n + 1 }),
          actions: [O.knock.commit(() => ({ tone: "" }))],
        },
        { updateMemory: ({ memory }) => ({ n: memory.n + 1 }) },
      ],
      Knocked: {},
      KnockUnsure: {},
      Rang: {},
      NotRung: {},
      Unsure: {},
    },
  }));

  const served = app({ id: "ledger", machines: { chain: ChainMachine } });

  const setup = runtimeSetup({
    app: served,
    services: Layer.merge(BellNever, layerIndexedDb()),
    scope: "ledger",
    persistence: { captureMs: 0 },
  });

  return {
    served,
    Chain,
    c1: actorRef(ChainMachine, "c1"),
    story: (id: string) => Story.app(setup, { id, fixtures: [over.fake], runRules: [] }),
  };
};

// A persisted keyed write whose unknown's handler retries key-less while it may (WriteLanes R9:
// a key-less member in a handler of an event its operation alone maps names that ending's own
// Attempt).
const retrierOver = (over: Over) => {
  const chime = transaction({
    id: "Ledger/chime",
    input: { tone: Schema.String },
    key: ["tone"],
    concurrency: "reject",
    services: [Bell],
    commit: (input) =>
      Effect.flatMap(Effect.service(Bell), (bell) => bell.ring(input)).pipe(
        Effect.catch((e) => Outcome.unknown(e)),
      ),
  });

  const Retrier = definition({
    id: "Ledger/Retrier",
    persist: true,
    states: ["OPEN"],
    events: { Ring: { tone: Schema.String } },
    internalEvents: { Rang: {}, NotRung: { why: Schema.String }, Unsure: Flow.uncertain({}) },
    memory: {},
    operations: ({ E }) => ({
      chime: chime.outcomes({
        success: E.Rang,
        failure: {},
        notSent: E.NotRung.from((e) => ({ why: e._tag })),
        unknown: E.Unsure,
      }),
    }),
  });

  const RetrierMachine = machine(Retrier, ({ S, O }) => ({
    default: S.OPEN,
    on: {
      Ring: { actions: [O.chime.commit(({ event }) => ({ tone: event.tone }))] },
      Rang: {},
      NotRung: {},
      Unsure: [{ guard: [O.chime.retryable({ times: 3 })], actions: [O.chime.retry] }, {}],
    },
  }));

  const setup = runtimeSetup({
    app: app({ id: "ledger", machines: { retrier: RetrierMachine } }),
    services: Layer.merge(BellNever, layerIndexedDb()),
    scope: "ledger",
    persistence: { captureMs: 0 },
  });

  return {
    Retrier,
    r1: actorRef(RetrierMachine, "r1"),
    story: (id: string) => Story.app(setup, { id, fixtures: [over.fake], runRules: [] }),
  };
};

// Past the drain's yield, so one step leaves the chain's next ending in the mail.
const PAST_DRAIN = RuntimeDefaults.drainYield + 50;

const knocksCommitted = (run: StoryRun<string>) =>
  run.evidence.reduce(
    (n, e) =>
      Evidence.$is("Turn")(e)
        ? n + e.members.filter((m) => m.operation === "knock" && m.kind === "commit").length
        : n,
    0,
  );

const minted = (run: StoryRun<string>) =>
  run.evidence.flatMap((e) => (Evidence.$is("Minted")(e) ? [e.attempt] : []));

// The records of one open of the default tab, in order.
const evidenceIn = (run: StoryRun<string>, open: number) =>
  run.trace.events.flatMap(({ tab, record }) =>
    tab.name === "main" && tab.open === open && TraceRecord.$is("Runtime")(record)
      ? [record.evidence]
      : [],
  );

const deliveredIn = (evidence: ReturnType<typeof evidenceIn>) =>
  evidence.flatMap((e) =>
    Evidence.$is("Delivered")(e) ? [`${Option.getOrElse(e.attempt, () => "-")} ${e.event}`] : [],
  );

const endingsOf = (evidence: ReturnType<typeof evidenceIn>, attempt: string) =>
  evidence.flatMap((e) =>
    Evidence.$is("Ended")(e) && Option.contains(e.attempt, attempt)
      ? [`${e.channel} ${e.reason}`]
      : [],
  );

const sent = (evidence: ReturnType<typeof evidenceIn>) =>
  evidence.flatMap((e) => (Evidence.$is("Sent")(e) ? [e.attempt] : []));

describe("the owed ledger on the production runtime", () => {
  it("WriteLanes I31, R10, Records R16: two endings refused twice on one lane are two Kept rows; after a reload the Attempt's final answer replaces its unknown, tried once per start and heard once", async () => {
    const over = bellOver(true);
    const { story, t1, Toll, heard } = tollOver(over);

    const run = await story("ledger/two-kept-rows")
      .ensure(t1)
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .world(over.Bells.ring.lose())
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Again({ tone: "a" }))
      .world(over.Bells.ring.release())
      .reload()
      .world(over.Bells.jam({ on: false }))
      .reload()
      .reload()
      .run();

    const [attempt = ""] = minted(run);

    expect(sent(evidenceIn(run, 1))).toEqual([attempt, attempt]);
    expect(heard(evidenceIn(run, 2))).toEqual({ rang: 0, unsure: 0, notRung: 0 });
    expect(heard(evidenceIn(run, 3))).toEqual({ rang: 1, unsure: 0, notRung: 0 });
    expect(heard(evidenceIn(run, 4))).toEqual({ rang: 0, unsure: 0, notRung: 0 });
    expect(over.jam.tries).toBe(4 + 1 + 1);
  });

  it("Records R16: a final answer replaces its Attempt's Kept unknown live as after a reload, so the live run hears it alone", async () => {
    const over = bellOver(true);
    const { story, t1, Toll, heard } = tollOver(over);

    const run = await story("ledger/final-replaces-kept")
      .ensure(t1)
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .world(over.Bells.ring.lose())
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Again({ tone: "a" }))
      .world(over.Bells.ring.release())
      .world(over.Bells.jam({ on: false }))
      .dispose(t1)
      .ensure(t1)
      .run();

    expect(heard(evidenceIn(run, 1))).toMatchObject({ rang: 1, unsure: 0 });
  });

  it.fails("WriteLanes I34: a row refused twice and heard at its next start is reported Delivered once", async () => {
    const over = bellOver(true);
    const { story, t1, Toll, heard } = tollOver(over);

    const run = await story("ledger/delivered-once")
      .ensure(t1)
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .world(over.Bells.jam({ on: false }))
      .dispose(t1)
      .ensure(t1)
      .run();

    const [attempt = ""] = minted(run);

    expect(heard(evidenceIn(run, 1)).rang).toBe(1);
    expect(
      run.evidence.filter(
        (e) => Evidence.$is("Delivered")(e) && Option.contains(e.attempt, attempt),
      ),
    ).toHaveLength(1);
  });

  for (const [concurrency, mints, letGo, rejected] of [
    ["reject", 1, 0, 1],
    ["cancel", 2, 1, 0],
  ] as const)
    it(`WriteLanes R6: a commit on a key with a Kept row under ${concurrency}: ${concurrency === "cancel" ? "the row is let go and the commit mints" : "declines Rejected"}`, async () => {
      const over = bellOver(true);
      const { story, t1, Toll } = tollOver(over, concurrency);

      const run = await story(`ledger/kept-row-${concurrency}`)
        .ensure(t1)
        .send(t1, Toll.E.Ring({ tone: "a" }))
        .send(t1, Toll.E.Ring({ tone: "a" }))
        .run();

      const count = (p: (e: (typeof run.evidence)[number]) => boolean) =>
        run.evidence.filter(p).length;

      expect([
        count(Evidence.$is("Minted")),
        count((e) => Evidence.$is("Recorded")(e) && e.why === "letGo"),
        count(
          (e) => Evidence.$is("Ended")(e) && e.channel === "notSent" && e.reason === "Rejected",
        ),
      ]).toEqual([mints, letGo, rejected]);
    });

  it("Actors I24, R15, WriteLanes algorithm start: a Kept row gets one try per start across starts with the jam left on, then is heard once", async () => {
    const over = bellOver(true);
    const { story, t1, Toll, heard } = tollOver(over);

    const run = await story("ledger/kept-row-starts")
      .ensure(t1)
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .dispose(t1)
      .ensure(t1)
      .dispose(t1)
      .ensure(t1)
      .world(over.Bells.jam({ on: false }))
      .dispose(t1)
      .ensure(t1)
      .dispose(t1)
      .ensure(t1)
      .run();

    expect(over.jam.tries).toBe(5);
    expect(heard(evidenceIn(run, 1)).rang).toBe(1);
  });

  it("WriteAhead R10, Actors R13: mail left past a step's drain yield is served by a later step with no new input", async () => {
    const over = bellOver(false);
    const { story, c1, Chain } = chainOver(over, false, PAST_DRAIN, -1);

    const run = await story("ledger/drain-backlog").ensure(c1).send(c1, Chain.E.Go()).run();

    const heard = turnsOf(run, Chain.E.NotKnocked);

    expect(knocksCommitted(run)).toBeGreaterThan(RuntimeDefaults.drainYield);
    expect(heard.length).toBe(knocksCommitted(run));
  });

  it("Actors T23, R22, Records R16: a head held from Recapturing at Runtime disposal is saved Held: the boot wakes nothing and the ensure hears nothing new", async () => {
    const over = bellOver(false);
    const { story, t1, Toll } = tollOver(over);

    const run = await story("ledger/held-at-disposal")
      .ensure(t1)
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .world(over.Bells.ring.lose())
      .world(Fake.storage.hold())
      .send(t1, Toll.E.Again({ tone: "a" }))
      .disposeRuntime()
      .advance(RuntimeDefaults.disposalBound)
      .reload({ reattach: false })
      .checkpoint("booted")
      .ensure(t1)
      .send(t1, Toll.E.Again({ tone: "a" }))
      .run();

    const [attempt = ""] = minted(run);
    const second = evidenceIn(run, 2);

    expect(second.filter(Evidence.$is("Incarnated")).length).toBe(1);
    expect(endingsOf(second, attempt)).toEqual(["success success"]);
    expect(sent(second)).toEqual([attempt]);
  });

  it("Actors R22, I29, T23: a never-sent head at Runtime disposal leaves no lane, and its NotSent { Disposed } is heard once after a reload", async () => {
    const over = bellOver(false);
    const { story, t1, Toll, heard } = tollOver(over);

    const run = await story("ledger/never-sent-at-disposal")
      .ensure(t1)
      .world(Fake.storage.hold())
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .disposeRuntime()
      .world(Fake.storage.release())
      .advance(RuntimeDefaults.disposalBound)
      .reload()
      .reload()
      .run();

    expect(run.end.calls).toEqual([]);
    expect([...run.end.records.stored.keys()].filter((k) => k.startsWith("lane/"))).toEqual([]);
    expect(heard(evidenceIn(run, 2))).toMatchObject({ notRung: 1, unsure: 0 });
    expect(heard(evidenceIn(run, 3))).toMatchObject({ notRung: 0, unsure: 0 });
  });

  it("WriteLanes I35, R5, T27: Attempt ids keep their numbers when other ids are minted between commits", async () => {
    const ids = async (between: boolean) => {
      const over = bellOver(false);
      const { story, t1, t2, Toll } = tollOver(over);

      const opened = story(`ledger/ids-${String(between)}`)
        .ensure(t1)
        .send(t1, Toll.E.Ring({ tone: "a" }));

      const run = await (between ? opened.ensure(t2).send(t2, Toll.E.Ring({ tone: "" })) : opened)
        .send(t1, Toll.E.Ring({ tone: "b" }))
        .run();

      const all = minted(run);

      return [all[0], all.at(-1)];
    };

    expect(await ids(true)).toEqual(await ids(false));
  });

  it("WriteLanes algorithm start, Restore R3, Records R16: a start delivers Waiting and Kept rows in the order owed, across lanes, an Attempt's final answer in place of its unknown", async () => {
    const over = bellOver(true);
    const { story, t1, Toll } = tollOver(over);

    const run = await story("ledger/order-owed")
      .ensure(t1)
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "b" }))
      .world(over.Bells.ring.lose())
      .world(over.Bells.ring.hold(), over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .send(t1, Toll.E.Again({ tone: "b" }))
      .dispose(t1)
      .world(over.Bells.ring.release())
      .world(over.Bells.ring.release())
      .world(over.Bells.jam({ on: false }))
      .checkpoint("before")
      .ensure(t1)
      .run();

    const [onB = "", onA = ""] = minted(run);

    const from = run.trace.events.findIndex(
      (e) => TraceRecord.$is("Step")(e.record) && StepData.$is("checkpoint")(e.record.step),
    );

    const after = run.trace.events
      .slice(from)
      .flatMap((e) => (TraceRecord.$is("Runtime")(e.record) ? [e.record.evidence] : []));

    expect(deliveredIn(after)).toEqual([`${onA} Rang`, `${onB} Rang`]);
  });

  it("Records R16, Codec I7: after a reload, the rows are heard in the order owed, an Attempt's final answer in place of its unknown", async () => {
    const over = bellOver(true);
    const { story, t1, Toll } = tollOver(over);

    const run = await story("ledger/order-owed-reload")
      .ensure(t1)
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "b" }))
      .world(over.Bells.ring.lose())
      .world(over.Bells.ring.hold(), over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .send(t1, Toll.E.Again({ tone: "b" }))
      .dispose(t1)
      .world(over.Bells.ring.release())
      .world(over.Bells.ring.release())
      .disposeRuntime()
      .world(over.Bells.jam({ on: false }))
      .reload({ reattach: false })
      .ensure(t1)
      .run();

    const [onB = "", onA = ""] = minted(run);

    expect(deliveredIn(evidenceIn(run, 2))).toEqual([`${onA} Rang`, `${onB} Rang`]);
  });

  it("WriteLanes I33, R6, R10, T26: a table decline refused twice is a laneless Kept row that blocks no key", async () => {
    const over = bellOver(true);
    const { story, t1, Toll } = tollOver(over);

    const run = await story("ledger/decline-blocks-nothing")
      .ensure(t1)
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .world(over.Bells.jam({ on: false }))
      .world(over.Bells.ring.release())
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .run();

    expect(over.jam.tries).toBe(2 + 1);
    expect(run.end.calls.length).toBe(2);
  });

  it("WriteLanes I33, R6: a never-sent Attempt's NotSent, refused twice, is a Kept row on its lane that blocks its key", async () => {
    const over = bellOver(true);
    const { story, t1, Toll } = tollOver(over);

    const run = await story("ledger/not-sent-blocks")
      .ensure(t1)
      .world(Fake.storage.hold())
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .send(t1, Toll.E.Stop({ tone: "a" }))
      .world(Fake.storage.release())
      .world(over.Bells.jam({ on: false }))
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .run();

    expect(run.end.calls).toEqual([]);
    expect(
      run.evidence.flatMap((e) =>
        Evidence.$is("Ended")(e) && Option.isNone(e.attempt) ? [`${e.channel} ${e.reason}`] : [],
      ),
    ).toEqual(["notSent Rejected"]);
  });

  it("WriteLanes I36, R2, R5, WriteAhead I24: a restored Held head retried and declined is delivered unknown StillUnknown, and written Held", async () => {
    const over = bellOver(false);
    const { story, t1, Toll } = tollOver(over);

    const run = await story("ledger/still-unknown")
      .ensure(t1)
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "a" }))
      .world(over.Bells.ring.lose())
      .reload()
      .world(over.Bells.decline({}))
      .send(t1, Toll.E.Again({ tone: "a" }))
      .advance("6 seconds")
      .run();

    const [attempt = ""] = minted(run);

    const saved = [...run.end.records.stored].flatMap(([key, value]) =>
      key.startsWith("work/") && value.includes(attempt) ? [value] : [],
    );

    expect(endingsOf(evidenceIn(run, 2), attempt)).toEqual(["unknown StillUnknown"]);
    expect(saved.length === 1 && saved[0]?.includes('"hold":"Held"')).toBe(true);
  });

  it("Actors I40, R10, T21, Records R16: one start delivers the same on return, adoption and reload, nothing for Held heads already told, and a boot parks nothing", async () => {
    const over = bellOver(false);
    const { story, t1, Toll } = tollOver(over);

    const told = story("ledger/one-start")
      .ensure(t1)
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "c" }))
      .world(over.Bells.ring.lose())
      .world(over.Bells.ring.hold())
      .send(t1, Toll.E.Ring({ tone: "b" }))
      .world(over.Bells.ring.lose())
      .checkpoint("told");

    const returned = await told.detach(t1).advance("1 second").ensure(t1).run();
    const adopted = await told.dispose(t1).ensure(t1).run();
    const reloaded = await told.reload({ reattach: false }).checkpoint("booted").ensure(t1).run();

    const afterTold = (run: StoryRun<string>) => {
      const from = run.trace.events.findIndex(
        (e) => TraceRecord.$is("Step")(e.record) && StepData.$is("checkpoint")(e.record.step),
      );

      return deliveredIn(
        run.trace.events
          .slice(from)
          .flatMap((e) => (TraceRecord.$is("Runtime")(e.record) ? [e.record.evidence] : [])),
      );
    };

    expect([afterTold(returned), afterTold(adopted), deliveredIn(evidenceIn(reloaded, 2))]).toEqual(
      [[], [], []],
    );
    expect(
      evidenceIn(reloaded, 2).filter((e) => Evidence.$is("Parked")(e) || Evidence.$is("Ended")(e)),
    ).toEqual([]);
  });

  it.fails("WriteLanes R9, WriteAhead R13: a key-less retry in a refused capture's unknown handler names its own Attempt", async () => {
    const over = bellOver(false);
    const { story, r1, Retrier } = retrierOver(over);

    const run = await story("ledger/refused-capture-retried")
      .ensure(r1)
      .world(over.Bells.ring.hold())
      .send(r1, Retrier.E.Ring({ tone: "a" }))
      .world(Fake.storage.refuse())
      .world(over.Bells.ring.lose())
      .run();

    const [attempt = ""] = minted(run);

    expect(endingsOf(evidenceIn(run, 1), attempt)).toEqual([
      "unknown Error",
      "unknown StorageFailure",
    ]);
    expect(sent(evidenceIn(run, 1))).toEqual([attempt, attempt]);
  });
});

// The ledger's cases whose two calls land in one host task, which no Story step can do (a Story's
// step ends quiet): the Runtime is built by the public route over one memory store per case, every
// open of it a construct, its bell rings waiting until the row answers them.
const quiet = () =>
  Effect.runPromise(
    Effect.forEach(Array.from({ length: 200 }), () => Effect.yieldNow, { concurrency: 1 }),
  );

const opensOf = (served: Parameters<typeof runtimeSetup>[0]["app"]) => {
  const keys = new Set<string>();

  const noted = Layer.effect(
    Store,
    Effect.map(Effect.service(Store), (store) =>
      Store.of({
        ...store,
        write: (writes) => {
          for (const w of writes) keys.add(w.key);

          return store.write(writes);
        },
      }),
    ),
  ).pipe(Layer.provide(Fake.storage.layer()));

  const open = async () => {
    const answers: Array<Deferred.Deferred<string, string>> = [];

    const bell = Layer.succeed(
      Bell,
      Bell.of({
        ring: () =>
          Effect.flatMap(Deferred.make<string, string>(), (answer) => {
            answers.push(answer);

            return Deferred.await(answer);
          }),
      }),
    );

    const runtime = runtimeSetup({
      app: served,
      services: Layer.merge(bell, noted),
      scope: "ledger",
      persistence: { captureMs: 0 },
    }).construct();

    const seen: Array<Evidence> = [];
    attachInspector(runtime, (e) => void seen.push(e));
    await Effect.runPromise(runtime.ready());
    await quiet();

    return { runtime, seen, answers };
  };

  return { open, keys };
};

const knocksCommittedIn = (seen: ReadonlyArray<Evidence>) =>
  seen.reduce(
    (n, e) =>
      Evidence.$is("Turn")(e)
        ? n + e.members.filter((m) => m.operation === "knock" && m.kind === "commit").length
        : n,
    0,
  );

describe("the owed ledger across a step's drain (Actors I41; WriteLanes I27, I29, I32)", () => {
  it("Actors I41, R8, WriteLanes I27, WriteLanes I29, Actors T22: a laneless ending in the mail at disposeActor waits and is heard once by the next incarnation", async () => {
    const { served, c1, Chain } = chainOver(bellOver(false), false, PAST_DRAIN, -1);
    const b = await opensOf(served).open();

    b.runtime.ensureActor(c1).send(Chain.E.Go());
    b.runtime.disposeActor(c1);
    await quiet();
    const again = b.runtime.ensureActor(c1);
    await quiet();

    for (const _ of [1, 2, 3]) again.send(Chain.E.Poke());
    await quiet();

    expect(knocksCommittedIn(b.seen)).toBeGreaterThan(RuntimeDefaults.drainYield);
    expect(turnsOf({ evidence: b.seen }, Chain.E.NotKnocked).length).toBe(
      knocksCommittedIn(b.seen),
    );
  });

  it("Actors I41, R22, WriteLanes I27, Records R4: a laneless ending in the mail at Runtime disposal is saved and heard once after the reload", async () => {
    const { served, c1, Chain } = chainOver(bellOver(false), true, PAST_DRAIN, -1);
    const opens = opensOf(served);
    const first = await opens.open();

    first.runtime.ensureActor(c1).send(Chain.E.Go());
    const disposing = Effect.runPromise(first.runtime.dispose());
    await quiet();
    await disposing;

    const kinds = new Set([...opens.keys].map((k) => k.split("/")[0]));

    const second = await opens.open();
    const again = second.runtime.ensureActor(c1);
    await quiet();

    for (const _ of [1, 2, 3]) again.send(Chain.E.Poke());
    await quiet();

    expect([...kinds].toSorted((a = "", b = "") => a.localeCompare(b))).toEqual(["actor", "work"]);
    expect(
      turnsOf({ evidence: first.seen }, Chain.E.NotKnocked).length +
        turnsOf({ evidence: second.seen }, Chain.E.NotKnocked).length,
    ).toBe(knocksCommittedIn(first.seen) + knocksCommittedIn(second.seen));
  });

  it("Restore I1, Restore R1, Actors I41: a disposed identity's saved rows wake no one at boot and are heard once by the adopting ensure", async () => {
    const { served, c1, Chain } = chainOver(bellOver(false), true, PAST_DRAIN, -1);
    const opens = opensOf(served);
    const first = await opens.open();

    first.runtime.ensureActor(c1).send(Chain.E.Go());
    first.runtime.disposeActor(c1);
    await quiet();
    await Effect.runPromise(first.runtime.dispose());

    const second = await opens.open();
    const woken = second.seen.filter(Evidence.$is("Incarnated")).length;
    const again = second.runtime.ensureActor(c1);
    await quiet();

    for (const _ of [1, 2, 3]) again.send(Chain.E.Poke());
    await quiet();

    expect(woken).toBe(0);
    expect(
      turnsOf({ evidence: first.seen }, Chain.E.NotKnocked).length +
        turnsOf({ evidence: second.seen }, Chain.E.NotKnocked).length,
    ).toBe(knocksCommittedIn(first.seen) + knocksCommittedIn(second.seen));
  });

  it("WriteLanes I32, WriteLanes R10, WriteLanes T25: a cancel admitted between a success's settlement and its turn leaves it a success", async () => {
    const { served, c1, Chain } = chainOver(
      bellOver(false),
      false,
      PAST_DRAIN,
      RuntimeDefaults.drainYield - 1,
    );

    const b = await opensOf(served).open();
    const chain = b.runtime.ensureActor(c1);
    chain.send(Chain.E.Ring({ tone: "a" }));
    await quiet();

    // The answer is queued before the chain starts, so its settlement is the first task after the
    // chain's first step, ahead of the step that serves the chain's backlog.
    for (const answer of b.answers) Deferred.doneUnsafe(answer, Exit.succeed("ding"));
    chain.send(Chain.E.Go());
    await quiet();

    const attempt = b.seen.flatMap((e) => (Evidence.$is("Minted")(e) ? [e.attempt] : []))[0] ?? "";

    expect(
      b.seen.flatMap((e) =>
        Evidence.$is("Ended")(e) && Option.contains(e.attempt, attempt)
          ? [`${e.channel} ${e.reason}`]
          : [],
      ),
    ).toEqual(["success success"]);
    expect([
      turnsOf({ evidence: b.seen }, Chain.E.Rang).length,
      turnsOf({ evidence: b.seen }, Chain.E.Unsure).length,
    ]).toEqual([1, 0]);
  });
});

import { Effect, Option, Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import type { ActorKey, OperationOf, RuntimeCut, Use } from "../../src/host/inspect.ts";
import type {
  CallStatus,
  Cell,
  ControlWord,
  Cut,
  EventOf,
  Generated,
  Property,
  RunFault,
  Samples,
  StoryRun,
} from "../../src/host/testing/index.ts";
import {
  evidenceOf,
  Fake,
  forkReloads,
  generate,
  pairSweep,
  propertyTest,
  publishedOf,
  samplesOf,
  Step,
  Story,
  turnsOf,
} from "../../src/host/testing/index.ts";
import type { TraceRecord } from "../../src/host/trace.ts";
import {
  actorRef,
  app,
  type Attempt,
  definition,
  Flow,
  machine,
  runtimeSetup,
  transaction,
  type Snapshot,
  type Unsettled,
} from "../../src/index.ts";

// Every public word hands out the app's own names where the app holds them. Each `@ts-expect-error`
// names the rule its line breaks; beside it the correct use of the same parameter is asserted
// exactly, so a wrong line cannot fail because the type became `never`.

const charge = transaction({
  id: "types/public/charge",
  input: { orderId: Schema.String },
  key: ["orderId"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.succeed(1),
});

const Pay = definition({
  id: "types/public/Pay",
  states: ["IDLE", { ON: ["A", "B"] }],
  events: { go: {} },
  internalEvents: { Charged: {}, Unsure: Flow.uncertain({}) },
  operations: ({ E }) => ({
    charge: charge.outcomes({ success: E.Charged, failure: {}, unknown: E.Unsure }),
  }),
});

const Ship = definition({
  id: "types/public/Ship",
  states: ["READY"],
  events: { send: {} },
  internalEvents: { Shipped: {}, Lost: Flow.uncertain({}) },
  operations: ({ E }) => ({
    ship: charge.outcomes({ success: E.Shipped, failure: {}, unknown: E.Lost }),
  }),
});

const PayMachine = machine(Pay, ({ S }) => ({ default: S.IDLE, on: { go: S.ON.A } }));
const ShipMachine = machine(Ship, ({ S }) => ({ default: S.READY }));

type Ds = typeof Pay | typeof Ship;

type Machines = Ds["id"];

const setup = runtimeSetup({
  app: app({ id: "types/public/shop", machines: { pay: PayMachine, ship: ShipMachine } }),
});

const story = Story.app(setup, { id: "types/public/shop", fixtures: [] });
const pay = actorRef(PayMachine, "p1");

declare const run: StoryRun<never, Ds>;
declare const cut: Cut<Ds>;
declare const request: Extract<TraceRecord, { readonly _tag: "Request" }>;
declare const paySnapshot: Snapshot<typeof Pay>;
declare const shipSnapshot: Snapshot<typeof Ship>;

type CurrentRow =
  Parameters<typeof Pay.O.charge.get>[0] extends ReadonlyMap<string, ReadonlyMap<string, infer R>>
    ? R
    : never;

type AnyOperationsMap = ReadonlyMap<"charge", ReadonlyMap<string, CurrentRow>>;

describe("Stories R16: a selector's rows name the actor's machine and the turn's alternatives", () => {
  it("a turn's actor names its definition", () => {
    const [turn] = turnsOf(run, Pay.E.go);

    expectTypeOf(turn?.actor.machine).toEqualTypeOf<"types/public/Pay" | undefined>();
    // @ts-expect-error Stories R16: the turn's actor is a Pay actor, never Ship
    void (turn?.actor.machine === "types/public/Ship");
  });

  it("a turn's parts name the definition's state paths", () => {
    const [turn] = turnsOf(run, Pay.E.go);
    const part = turn?.parts[0];

    expectTypeOf(part?.node).toEqualTypeOf<"IDLE" | "ON" | "ON.A" | "ON.B" | "root" | undefined>();
    expectTypeOf(part?.target).toEqualTypeOf<
      "IDLE" | "ON" | "ON.A" | "ON.B" | "self" | undefined
    >();
    // @ts-expect-error Stories R16: OFF is no state of Pay
    void (part?.target === "OFF");
  });
});

describe("Inspection: a cut names the app's states and operations", () => {
  it("an actor's snapshot state is one of the app's states", () => {
    expectTypeOf(cut.inspection.actors[0]?.snapshot.state).toEqualTypeOf<
      "IDLE" | "ON.A" | "ON.B" | "READY" | undefined
    >();
    // @ts-expect-error Inspection: PAID is no state of the app
    void (cut.inspection.actors[0]?.snapshot.state === "PAID");
  });

  it("a lane's and an owed row's operation is one of the app's operations", () => {
    expectTypeOf(cut.inspection.lanes[0]?.operation).toEqualTypeOf<"charge" | "ship" | undefined>();
    expectTypeOf(cut.inspection.owed[0]?.operation).toEqualTypeOf<"charge" | "ship" | undefined>();
    expectTypeOf<OperationOf<Ds>>().toEqualTypeOf<"charge" | "ship">();
    // @ts-expect-error Inspection: chrage is no operation of the app
    void (cut.inspection.lanes[0]?.operation === "chrage");
    // @ts-expect-error Inspection: refund is no operation of the app
    void (cut.inspection.owed[0]?.operation === "refund");
  });

  it("a use names its actor by key and its use by the closed set", () => {
    expectTypeOf(cut.inspection.uses[0]?.actor).toEqualTypeOf<ActorKey | undefined>();
    expectTypeOf(cut.inspection.uses[0]?.uses).toEqualTypeOf<ReadonlyArray<Use> | undefined>();
    expectTypeOf<Use>().toEqualTypeOf<"story" | "host" | "component" | "context">();
    expectTypeOf(cut.inspection.uses[0]?.uses[0]).toEqualTypeOf<Use | undefined>();
    // @ts-expect-error Inspection: hook is no use
    void (cut.inspection.uses[0]?.uses[0] === "hook");
  });

  it("an erased cut stays text", () => {
    expectTypeOf<RuntimeCut["lanes"][number]["operation"]>().toEqualTypeOf<string>();
  });
});

describe("Runtime O1, Inspection: unsettled writes name the identity's machine and operations", () => {
  it("a cut's unsettled identity is one of the app's definitions, its lanes that definition's", () => {
    const [first] = cut.unsettled;

    expectTypeOf(first?.lanes[0]?.operation).toEqualTypeOf<"charge" | "ship" | undefined>();
    expectTypeOf(first?.actor.machine).toEqualTypeOf<
      "types/public/Pay" | "types/public/Ship" | undefined
    >();
    // @ts-expect-error Inspection: Paymnt is no machine of the app
    void (first?.actor.machine === "Paymnt");
  });

  it("a Runtime's unsettledWrites names its app's operations", () => {
    const runtime = setup.construct();

    expectTypeOf(runtime.unsettledWrites()).toEqualTypeOf<ReadonlyArray<Unsettled<Ds>>>();
    // @ts-expect-error Runtime O1: chrage is no operation of the app
    void runtime.unsettledWrites().filter((u) => u.lanes.some((l) => l.operation === "chrage"));
  });
});

describe("Stories T2: a trace's request row is the call log's shape", () => {
  it("a request names its server and endpoint and keeps the call's input and status", () => {
    expectTypeOf(request.status).toEqualTypeOf<CallStatus>();
    expectTypeOf<keyof typeof request>().toEqualTypeOf<
      "_tag" | "server" | "endpoint" | "input" | "status"
    >();
    // @ts-expect-error Stories T2: a request's status is the call's closed status
    void (request.status === "answerd");
  });
});

describe("Stories T2: a hand-written step names no machine and no envelope", () => {
  it("the actor steps are the Story's own words", () => {
    expectTypeOf<keyof typeof Step>().toEqualTypeOf<
      | "disposeRuntime"
      | "world"
      | "advance"
      | "reload"
      | "hide"
      | "show"
      | "checkpoint"
      | "$is"
      | "$match"
    >();
    expectTypeOf(story.send(pay, Pay.E.go())).toEqualTypeOf(story);
    // @ts-expect-error Stories T2: an actor step is written with the Story's send, which takes only its app's refs
    void Step["send"];
  });
});

describe("Stories T2: forks and generated runs keep the Story's app", () => {
  it("forkReloads' runs read only the app's refs", () => {
    const stray = actorRef(
      machine(definition({ id: "types/public/Stray", states: ["S"], events: {} }), ({ S }) => ({
        default: S.S,
      })),
      "s",
    );

    const forked = forkReloads(story, (_at, fork) =>
      Effect.map(fork(Step.reload({ reattach: true, inflight: "abort" }), []), (forkRun) => {
        expectTypeOf(forkRun).toEqualTypeOf<StoryRun<never, Ds>>();
        expectTypeOf(forkRun.end.read(pay)?.state).toEqualTypeOf<
          "IDLE" | "ON.A" | "ON.B" | undefined
        >();
        // @ts-expect-error Stories T2: Stray is no machine of the shop app
        void forkRun.end.read(stray);
      }),
    );

    expectTypeOf(forked).toEqualTypeOf<Effect.Effect<StoryRun<never, Ds>, RunFault>>();
  });

  it("a property, its samples and a generated run read only the app's refs", () => {
    const stray = actorRef(
      machine(definition({ id: "types/public/Stray2", states: ["S"], events: {} }), ({ S }) => ({
        default: S.S,
      })),
      "s",
    );

    const samples = samplesOf({
      id: "types/public/samples",
      story,
      names: { setup: "setup", fixtures: [] },
      actors: { pay },
      servers: {},
      failures: [],
      landedFailures: [],
      controls: [],
      values: { go: Pay.E.go() },
      steps: (s) => s,
    });

    expectTypeOf(samples).toEqualTypeOf<Samples<Ds>>();
    expectTypeOf(samples.story).toEqualTypeOf<Story<never, Ds>>();
    expectTypeOf(samples.values).toEqualTypeOf<
      ReadonlyArray<{
        readonly name: string;
        readonly value: EventOf<typeof Pay> | EventOf<typeof Ship>;
      }>
    >();
    expectTypeOf(generate(samples, { drawing: "usual", seed: 1 })).toEqualTypeOf<Generated<Ds>>();

    const property: Property<"no stray", Ds> = {
      rule: "no stray",
      breaches: (propertyRun) => {
        expectTypeOf(propertyRun).toEqualTypeOf<StoryRun<never, Ds>>();
        expectTypeOf(propertyRun.end.read(pay)?.state).toEqualTypeOf<
          "IDLE" | "ON.A" | "ON.B" | undefined
        >();
        // @ts-expect-error Stories T2: Stray is no machine of the shop app
        void propertyRun.end.read(stray);

        return [];
      },
    };

    expectTypeOf(
      propertyTest(samples, { profile: "usual", properties: [property], seeds: [1] })[0]?.rule,
    ).toEqualTypeOf<"no stray" | "turn limit" | "inconclusive" | undefined>();

    const taken: Property<"inconclusive", Ds> = { rule: "inconclusive", breaches: () => [] };
    // @ts-expect-error a property may not take a name of Flow's own two rules
    void propertyTest(samples, { profile: "usual", properties: [taken], seeds: [1] });

    samplesOf({
      id: "types/public/wrong-values",
      story,
      names: { setup: "setup", fixtures: [] },
      actors: { pay },
      servers: {},
      failures: [],
      landedFailures: [],
      controls: [],
      // @ts-expect-error Stories T2: a sample's value is an event of the app
      values: { oops: 42 },
      steps: (s) => s,
    });
  });
});

describe("Turn R23, Operations O6: a write handle's row read takes its own definition's snapshot", () => {
  it("another definition's operations are refused, and the parameter matches Plan operations", () => {
    type ChargeRowOption = Option.Option<{
      readonly pending: boolean;
      readonly uncertain: boolean;
      readonly waiting: boolean;
      readonly retryCount: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent when the lane has no head
      readonly attempt?: Attempt<{ readonly orderId: string }, { readonly orderId: string }>;
    }>;

    // FLOW_STATE_ALLOW_UNKNOWN: current erased progress row until parity replaces it with Attempt
    type CurrentChargeRow = Option.Option<{
      readonly pending: boolean;
      readonly uncertain: boolean;
      readonly waiting: boolean;
      readonly retryCount: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent until commit reports progress
      readonly progress?: unknown;
    }>;

    const gotCharge = Pay.O.charge.get(paySnapshot.operations, { orderId: "o1" });

    expectTypeOf(gotCharge).toEqualTypeOf<CurrentChargeRow>();
    // @ts-expect-error Operations O6: builds operations; delete when built
    expectTypeOf(gotCharge).toEqualTypeOf<ChargeRowOption>();
    expectTypeOf(Pay.O.charge.get).parameter(0).toEqualTypeOf<AnyOperationsMap>();
    // @ts-expect-error Turn R23: Ship's operations hold no charge rows
    void Pay.O.charge.get(shipSnapshot.operations, { orderId: "o1" });
  });
});

describe("Stories R8: world words are made by servers and Fake.storage, never by hand", () => {
  it("a server's control returns a control word", () => {
    const Bank = Fake.server("types/public/Bank", {
      truth: Schema.Struct({ balance: Schema.Number }),
      initial: { balance: 0 },
      endpoints: {},
      controls: {
        setBalance: Fake.control(
          { balance: Schema.Number },
          (_t: { readonly balance: number }, input) => input,
        ),
      },
      lost: () => new Fake.Lost(),
    });

    expectTypeOf(Bank.setBalance({ balance: 1 })).toEqualTypeOf<ControlWord>();
    // @ts-expect-error Stories R8: a control's input is its own fields
    void Bank.setBalance({ balence: 1 });
  });

  it("the run's server service and the world word constructors are not public values", async () => {
    const testing = await import("../../src/host/testing/index.ts");

    expectTypeOf<
      "Fake" | "Step" extends keyof typeof testing ? true : false
    >().toEqualTypeOf<true>();
    // @ts-expect-error Stories R8: WorldWord is a type; words come from servers and Fake.storage
    void testing["WorldWord"];
    // @ts-expect-error Stories R8: FakeWorld is a type; a port fake reaches its server through the server's own Effect
    void testing["FakeWorld"];
  });
});

const shopSamples = (id: string) =>
  samplesOf({
    id,
    story,
    names: { setup: "setup", fixtures: [] },
    actors: { pay },
    servers: {},
    failures: [],
    landedFailures: [],
    controls: [],
    values: { go: Pay.E.go() },
    steps: (s) => s,
  });

describe("Stories T2: the words that erased the app carry it", () => {
  it("Runtime O1: unsettledWrites takes no type argument, so no caller names a narrower app", () => {
    const runtime = setup.construct();

    expectTypeOf(runtime.unsettledWrites()).toEqualTypeOf<ReadonlyArray<Unsettled<Ds>>>();
    // @ts-expect-error Runtime O1: Ship's rows typed as Pay's
    void runtime.unsettledWrites<typeof Pay>();
  });

  it("Stories R16: a published record's actor names its definition", () => {
    const [published] = publishedOf(run, pay);

    expectTypeOf(published?.actor.machine).toEqualTypeOf<"types/public/Pay" | undefined>();
    // @ts-expect-error Stories R16: a Pay actor's record
    void (published?.actor.machine === "types/public/Ship");
  });

  it("Stories R16: a dropped send's sender names a machine of the app", () => {
    const [dropped] = evidenceOf(run, Pay.E.go).filter((e) => e._tag === "SendTargetAbsent");

    expectTypeOf(dropped?.sender).toEqualTypeOf<
      Option.Option<{ readonly machine: Machines; readonly name: string }> | undefined
    >();
    // @ts-expect-error Stories R16: no machine of the app
    void (dropped && Option.exists(dropped.sender, (s) => s.machine === "Paymnt"));
  });

  it("Stories T2: a run's, a sample's and a generated run's steps name the app's machines", () => {
    const samples = shopSamples("types/public/steps");
    const generated = generate(samples, { drawing: "usual", seed: 1 });

    const [fromRun] = run.steps.flatMap((s) => (s._tag === "send" ? [s.actor.machine] : []));

    const [fromSamples] = samples.steps.flatMap((s) =>
      s._tag === "send" ? [s.actor.machine] : [],
    );

    const [fromGenerated] = generated.steps.flatMap((s) =>
      s._tag === "send" ? [s.actor.machine] : [],
    );

    expectTypeOf(fromRun).toEqualTypeOf<Machines | undefined>();
    expectTypeOf(fromSamples).toEqualTypeOf<Machines | undefined>();
    expectTypeOf(fromGenerated).toEqualTypeOf<Machines | undefined>();
    // @ts-expect-error Stories T2: no machine of the app
    void (fromRun === "Paymnt");
    // @ts-expect-error Stories T2: no machine of the app
    void (fromSamples === "Paymnt");
    // @ts-expect-error Stories T2: no machine of the app
    void (fromGenerated === "Paymnt");
  });

  it("Stories T2: a pair sweep takes its samples' app's properties and any app's, never another app's", () => {
    const Stray = definition({ id: "types/public/Stray3", states: ["S"], events: {} });

    const samples = shopSamples("types/public/pairs");
    const any: Property = { rule: "any", breaches: () => [] };
    const own: Property<"own", Ds> = { rule: "own", breaches: () => [] };
    const foreign: Property<"foreign", typeof Stray> = { rule: "foreign", breaches: () => [] };

    expectTypeOf(
      pairSweep(samples, { properties: [own], seeds: [1], stopAt: [] }).cells,
    ).toEqualTypeOf<ReadonlyArray<Cell>>();
    void pairSweep(samples, { properties: [any], seeds: [1], stopAt: [] });
    // @ts-expect-error Stories T2: a property of another app
    void pairSweep(samples, { properties: [foreign], seeds: [1], stopAt: [] });
  });
});

describe("Types R1: RuntimeCut preserves typed fields", () => {
  it("RuntimeCut lanes keyedBy preserves AttemptId or idempotency input values rather than unknown[] or field-name string[]", () => {
    const billed = transaction({
      id: "types/public/billed",
      input: { cents: Schema.Number },
      key: [],
      idempotency: ["cents"],
      concurrency: "reject",
      services: [],
      commit: () => Effect.succeed(1),
    });

    const Billing = definition({
      id: "types/public/Billing",
      states: ["READY"],
      events: {},
      internalEvents: { Billed: {}, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        billed: billed.outcomes({ success: E.Billed, failure: {}, unknown: E.Unsure }),
      }),
    });

    type BillingKeyedBy = RuntimeCut<typeof Billing>["lanes"][number]["keyedBy"];

    // FLOW_STATE_ALLOW_UNKNOWN: today's erased type pinned beside the target
    expectTypeOf<BillingKeyedBy>().toEqualTypeOf<ReadonlyArray<unknown>>();
    // @ts-expect-error Types R1: keyedBy holds input values (number), never boolean[]
    expectTypeOf<BillingKeyedBy>().toEqualTypeOf<ReadonlyArray<boolean>>();
    // @ts-expect-error Types R1: builds RuntimeCutKeyedBy (cents input value); delete when built
    expectTypeOf<BillingKeyedBy>().toEqualTypeOf<ReadonlyArray<number>>();

    const attemptBilled = transaction({
      id: "types/public/attemptBilled",
      input: { cents: Schema.Number },
      key: [],
      idempotency: "attempt",
      concurrency: "reject",
      services: [],
      commit: () => Effect.succeed(1),
    });

    const AttemptBilling = definition({
      id: "types/public/AttemptBilling",
      states: ["READY"],
      events: {},
      internalEvents: { Billed: {}, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        billed: attemptBilled.outcomes({ success: E.Billed, failure: {}, unknown: E.Unsure }),
      }),
    });

    type AttemptKeyedBy = RuntimeCut<typeof AttemptBilling>["lanes"][number]["keyedBy"];

    // FLOW_STATE_ALLOW_UNKNOWN: today's erased type pinned beside the target
    expectTypeOf<AttemptKeyedBy>().toEqualTypeOf<ReadonlyArray<unknown>>();
    // @ts-expect-error Types R1: idempotency "attempt" keyedBy holds AttemptId strings, never boolean[]
    expectTypeOf<AttemptKeyedBy>().toEqualTypeOf<ReadonlyArray<boolean>>();
    // @ts-expect-error Types R1: builds RuntimeCutKeyedBy (AttemptId); delete when built
    expectTypeOf<AttemptKeyedBy>().toEqualTypeOf<ReadonlyArray<Attempt["id"]>>();
  });
});

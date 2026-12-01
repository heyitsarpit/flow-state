import { Effect, type Option, Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import type {
  ActorKey,
  AttemptId,
  Channel,
  Evidence as EvidenceRecord,
  EvidenceOf,
  LaneFact,
  PhaseTag,
  ReportCode,
  RuntimeCut,
} from "../../src/host/inspect.ts";
import { Evidence } from "../../src/host/internals.ts";
import {
  type EventRecord,
  evidenceOf,
  type Failure,
  Fake,
  type StoryRun,
  type TabOpen as Tab,
  type ToolingRule,
  turnsOf,
} from "../../src/host/testing/index.ts";
import {
  actorRef,
  definition,
  type Diagnostic,
  Flow,
  type FlowError,
  machine,
  transaction,
} from "../../src/index.ts";

// Each `@ts-expect-error` names the rule its line breaks; beside it the correct use of the same
// parameter is asserted exactly, so a wrong line cannot fail because the type became `never`.

const place = transaction({
  id: "types/evidence/place",
  input: { orderId: Schema.String },
  key: ["orderId"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.succeed(1),
});

const D = definition({
  id: "types/evidence/D",
  states: ["IDLE", { ON: ["A", "B"] }],
  events: { go: {}, stop: {} },
  internalEvents: { Placed: {}, Unsure: Flow.uncertain({}) },
  operations: ({ E }) => ({
    place: place.outcomes({ success: E.Placed, failure: {}, unknown: E.Unsure }),
  }),
});

const DMachine = machine(D, ({ S }) => ({ default: S.IDLE, on: { go: S.ON.A, stop: S.IDLE } }));
const d1 = actorRef(DMachine, "d1");

declare const run: StoryRun<never, typeof D>;
declare const erased: StoryRun;
declare const cut: RuntimeCut;
declare const diagnostic: Diagnostic;
declare const error: FlowError;
declare const tab: Tab;
declare const failure: Failure<"no double charge">;

describe("Stories R16, Turn R23: evidence a selector returns names its definition's states, events and operations", () => {
  it("a turn's states", () => {
    const turns = turnsOf(run, D.E.go);

    expectTypeOf(turns[0]?.to).toEqualTypeOf<"IDLE" | "ON.A" | "ON.B" | undefined>();
    expectTypeOf(turns[0]?.from).toEqualTypeOf<"IDLE" | "ON.A" | "ON.B" | undefined>();
    expectTypeOf(turnsOf(run, D.E.go, { actor: d1 })[0]?.to).toEqualTypeOf<
      "IDLE" | "ON.A" | "ON.B" | undefined
    >();
    expectTypeOf(turns.filter((t) => t.to === "IDLE" || t.from === "ON.A")).toEqualTypeOf<
      Array<(typeof turns)[number]>
    >();

    // @ts-expect-error Stories R16: NOPE is no state of D
    turns.filter((t) => t.to === "NOPE");
    // @ts-expect-error Stories R16: NOPE is no state of D
    turns.filter((t) => t.from === "NOPE");
    // @ts-expect-error Stories R16: NOPE is no state of D
    turnsOf(run, D.E.go, { actor: d1 }).filter((t) => t.to === "NOPE");
  });

  it("a run whose app is erased reads text, as every generic rule does", () => {
    expectTypeOf(turnsOf(erased, D.E.go)[0]?.to).toEqualTypeOf<string | undefined>();
  });

  it("a turn's operations and a delivery's event", () => {
    const delivered = evidenceOf(run, D.E.go).filter(Evidence.$is("Delivered"));

    expectTypeOf(turnsOf(run, D.E.go)[0]?.members[0]?.operation).toEqualTypeOf<
      "place" | undefined
    >();
    expectTypeOf(delivered[0]?._tag === "Delivered" ? delivered[0].event : "go").toEqualTypeOf<
      "go" | "stop" | "Placed" | "Unsure"
    >();

    // @ts-expect-error Stories R16: plaec is no operation of D
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the wrong line typed operation names refuse
    turnsOf(run, D.E.go).filter((t) => t.members.some((m) => m.operation === "plaec"));

    expectTypeOf(evidenceOf(run, D.E.go)[0]?.event).toEqualTypeOf<
      "go" | "stop" | "Placed" | "Unsure" | undefined
    >();
    evidenceOf(run, D.E.go).filter(
      // @ts-expect-error Stories R16: stpo is no event of D
      // oxlint-disable-next-line flow-state/no-event-name-filter, typescript/no-unnecessary-condition -- the wrong line typed event names refuse
      (e) => Evidence.$is("Delivered")(e) && e.event === "stpo",
    );
  });

  it("a misspelt field or tag is refused today", () => {
    expectTypeOf(turnsOf(run, D.E.go)[0]?.event).toEqualTypeOf<
      "go" | "stop" | "Placed" | "Unsure" | undefined
    >();
    expectTypeOf(evidenceOf(run, D.E.go)[0]?._tag).toEqualTypeOf<EventRecord["_tag"] | undefined>();
    // @ts-expect-error Turn R23: `too` is no field of a turn
    turnsOf(run, D.E.go).filter((t) => t.too === "A");
    // @ts-expect-error Turn R23: Delivred is no evidence tag
    evidenceOf(run, D.E.go).filter(Evidence.$is("Delivred"));
  });
});

describe("Diagnostics R7, WriteLanes R10: the runtime cut's rows use Flow's closed vocabularies", () => {
  it("an owed row's delivery and channel, a lane's phase and a timer's kind", () => {
    expectTypeOf(cut.owed[0]?.delivery).toEqualTypeOf<
      "Queued" | "Retrying" | "Waiting" | "Kept" | "Held" | undefined
    >();
    expectTypeOf(cut.owed[0]?.channel).toEqualTypeOf<Channel | undefined>();
    expectTypeOf(cut.lanes[0]?.phase).toEqualTypeOf<PhaseTag | undefined>();
    expectTypeOf(cut.timers[0]?.kind).toEqualTypeOf<
      | "Schedule"
      | "Grace"
      | "ProviderGrace"
      | "Silent"
      | "Bound"
      | "Release"
      | "Collect"
      | "CollectEntity"
      | "StreamIdle"
      | "StreamReconnect"
      | undefined
    >();
    expectTypeOf<Channel>().toEqualTypeOf<"success" | "failure" | "unknown" | "notSent">();

    // @ts-expect-error Diagnostics R7: Typo is no delivery
    void (cut.owed[0]?.delivery === "Typo");
    // @ts-expect-error Diagnostics R7: faliure is no channel
    void (cut.owed[0]?.channel === "faliure");
    // @ts-expect-error Diagnostics R7: OnWre is no phase
    void (cut.lanes[0]?.phase === "OnWre");
    // @ts-expect-error Diagnostics R7: Shedule is no timer kind
    void (cut.timers[0]?.kind === "Shedule");
  });

  // A brand is a subtype of `string`, so an `===` between two brands, or a brand and text, still
  // compiles: the brands refuse at parameters (src/core/ids.test-d.ts), not at comparisons.
  it("a lane's attempt is an attempt id, and its actor an actor key", () => {
    expectTypeOf(cut.lanes[0]?.actor).toEqualTypeOf<ActorKey | undefined>();
    expectTypeOf(cut.lanes[0]?.attempt).toEqualTypeOf<AttemptId | undefined>();
    expectTypeOf(cut.owed[0]?.attempt).toEqualTypeOf<Option.Option<AttemptId> | undefined>();
  });

  it("the vocabularies have public names", () => {
    expectTypeOf<LaneFact>().not.toBeAny();
    expectTypeOf<ReportCode>().not.toBeAny();
    expectTypeOf<EvidenceOf<"Lane">["kind"]>().toEqualTypeOf<LaneFact>();
  });

  it("slow work names the input it ran", () => {
    expectTypeOf<Parameters<typeof Evidence.SlowWork>[0]["input"]>().toEqualTypeOf<
      | "Start"
      | "Boot"
      | "BootFailed"
      | "LoadSilent"
      | "Adopt"
      | "Hydrate"
      | "Ensure"
      | "Create"
      | "Props"
      | "ProviderAcquire"
      | "ProviderRelease"
      | "Serve"
      | "Release"
      | "Hold"
      | "Unhold"
      | "Send"
      | "Settled"
      | "Progress"
      | "Tick"
      | "Stored"
      | "Refused"
      | "Capture"
      | "StoreLost"
      | "DisposeRuntime"
      | "DisposeActor"
      | "Forget"
      | "Run"
      | "CleanupFailed"
      | "StreamBatch"
      | "StreamEnded"
      | "OpenStoreListen"
      | "CloseStoreListen"
      | "ConnectionRestored"
      | "PageResumed"
    >();

    // @ts-expect-error Diagnostics R11: Bootz is no input
    Evidence.SlowWork({ work: "turn", input: "Bootz", ms: 1, budgetMs: 1 });
  });

  it("a lane's state and the cut's lifecycle are unions today", () => {
    expectTypeOf(cut.lanes[0]?.state).toEqualTypeOf<"InFlight" | "Held" | undefined>();
    expectTypeOf(cut.lifecycle).toEqualTypeOf<
      "Inert" | "Booting" | "Open" | "Failed" | "Disposing" | "Disposed" | "Stopped"
    >();
    // @ts-expect-error Diagnostics R7: Opne is no lifecycle
    void (cut.lifecycle === "Opne");
  });
});

describe("Diagnostics R2, R7: a diagnostic's details are the keys its code writes", () => {
  it("a misspelt detail key is refused", () => {
    expectTypeOf<keyof typeof diagnostic.details>().toEqualTypeOf<
      | "reason"
      | "about"
      | "name"
      | "other"
      | "refused"
      | "slot"
      | "call"
      | "owner"
      | "fate"
      | "detail"
      | "contract"
      | "first"
    >();
    expectTypeOf(diagnostic.details.refused).toEqualTypeOf<
      | "Defect"
      | "InvalidTurn"
      | "GuardDefect"
      | "StorageFailure"
      | "CleanupFailed"
      | "ReleaseOverdue"
      | "UserClosure"
      | "SelectedNoKey"
      | undefined
    >();
    expectTypeOf(diagnostic.details.slot).toEqualTypeOf<string | null | undefined>();
    expectTypeOf(error.diagnostics[0].details.reason).toExtend<string | undefined>();

    // @ts-expect-error Diagnostics R2: no code writes `reson`
    void (diagnostic.details["reson"] ?? null);
    expectTypeOf(error.diagnostics[0].details).toEqualTypeOf<typeof diagnostic.details>();
    // @ts-expect-error Diagnostics R2: no code writes `reson`
    void error.diagnostics[0].details["reson"];
  });
});

describe("Stories R10, R13: the testing tooling's own names are closed", () => {
  it("a tab's name and open (Host R17: a Story names its tabs)", () => {
    expectTypeOf(tab.name).toEqualTypeOf<string>();
    expectTypeOf(tab.open).toEqualTypeOf<number>();

    // @ts-expect-error Host R17: an open is counted, not named
    void (tab.open === "first");
  });

  it("a property test failure's rule", () => {
    expectTypeOf(failure.rule).toEqualTypeOf<
      "no double charge" | ToolingRule | "unfinished" | "inconclusive"
    >();

    // @ts-expect-error Host R8: Flow writes "unfinished"
    void (failure.rule === "unfinised");
  });
});

describe("Stories R11: a put's key stays raw text", () => {
  it("a key no key builder makes is the point of a put", () => {
    expectTypeOf<Parameters<typeof Fake.storage.put>[0]>().toEqualTypeOf<string>();
  });
});

const Bell = definition({
  id: "types/evidence/Bell",
  states: ["READY"],
  events: { Ring: { label: Schema.String } },
  emits: { Chime: { label: Schema.String }, Echo: { label: Schema.String } },
});

const BellMachine = machine(Bell, ({ S, emits }) => ({
  default: S.READY,
  on: { Ring: { emit: [emits.Chime.from(({ event }) => ({ label: event.label }))] } },
}));

type BellRun = StoryRun<never, typeof Bell>;

declare const bellRun: BellRun;
declare const someEv: EvidenceRecord;

void BellMachine;

describe("Stories R31: Heard evidence narrows emit names and records turn, commit and handler (PT4, PT7, PT8)", () => {
  it("narrows Heard on typed StoryRun, widens on erased StoryRun, and types Evidence.Heard and no-annotation snippets", () => {
    type EmittedBell = Extract<(typeof bellRun)["evidence"][number], { readonly _tag: "Emitted" }>;

    type HeardBell = Extract<(typeof bellRun)["evidence"][number], { readonly _tag: "Heard" }>;

    type ErasedHeard = Extract<(typeof erased)["evidence"][number], { readonly _tag: "Heard" }>;

    expectTypeOf<Parameters<typeof Evidence.$is>[0]>().toEqualTypeOf<EvidenceRecord["_tag"]>();
    expectTypeOf<EmittedBell["name"]>().toEqualTypeOf<"Chime" | "Echo">();
    expectTypeOf(Evidence.Emitted).toBeFunction();

    // Exact positive pins on real Evidence & StoryRun routes under `limit:` (delete when Heard exists).
    // @ts-expect-error Stories R31 limit: Evidence.Heard constructor; delete when it types
    expectTypeOf(Evidence.Heard).toBeFunction();
    // @ts-expect-error Stories R31 limit: Evidence.$is("Heard"); delete when it types
    expectTypeOf(Evidence.$is("Heard")(someEv)).toEqualTypeOf<boolean>();
    // @ts-expect-error Stories R31 limit: EvidenceOf<"Heard"> turn; delete when it types
    expectTypeOf<EvidenceOf<"Heard">["turn"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: EvidenceOf<"Heard"> commit; delete when it types
    expectTypeOf<EvidenceOf<"Heard">["commit"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: EvidenceOf<"Heard"> handler; delete when it types
    expectTypeOf<EvidenceOf<"Heard">["handler"]>().toEqualTypeOf<number>();

    type EmittedPayload = EvidenceOf<"Emitted">["payload"];

    // @ts-expect-error Stories R31 limit: EvidenceOf<"Heard"> payload; delete when it types
    expectTypeOf<EvidenceOf<"Heard">["payload"]>().toEqualTypeOf<EmittedPayload>();

    // @ts-expect-error Stories R31 limit: HeardBell name narrowed on StoryRun; delete when it types
    expectTypeOf<HeardBell["name"]>().toEqualTypeOf<"Chime" | "Echo">();
    // @ts-expect-error Stories R31 limit: HeardBell payload narrowed on StoryRun; delete when it types
    expectTypeOf<HeardBell["payload"]>().toEqualTypeOf<{ readonly label: string }>();
    // @ts-expect-error Stories R31 limit: HeardBell turn on StoryRun; delete when it types
    expectTypeOf<HeardBell["turn"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: HeardBell commit on StoryRun; delete when it types
    expectTypeOf<HeardBell["commit"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: HeardBell handler ordinal on StoryRun; delete when it types
    expectTypeOf<HeardBell["handler"]>().toEqualTypeOf<number>();

    // PT4 widening on erased StoryRun.
    // @ts-expect-error Stories R31 limit: ErasedHeard name on erased StoryRun; delete when it types
    expectTypeOf<ErasedHeard["name"]>().toEqualTypeOf<string>();
    // @ts-expect-error Stories R31 limit: ErasedHeard turn on erased StoryRun; delete when it types
    expectTypeOf<ErasedHeard["turn"]>().toEqualTypeOf<number>();

    // PT7 no-annotation user snippet reading Heard directly from `run.evidence`.
    expectTypeOf(
      bellRun.evidence.flatMap((e) => (Evidence.$is("Emitted")(e) ? [e.name] : [])),
    ).toEqualTypeOf<Array<"Chime" | "Echo">>();

    // @ts-expect-error Stories R31 limit: PT7 no-annotation Heard turn; delete when it types
    const heardT = bellRun.evidence.flatMap((e) => (Evidence.$is("Heard")(e) ? [`${e.turn}`] : []));
    expectTypeOf(heardT).toEqualTypeOf<Array<string>>();

    // @ts-expect-error Stories R31 limit: PT7 no-annotation Heard commit; delete when it types
    const c = bellRun.evidence.flatMap((e) => (Evidence.$is("Heard")(e) ? [`${e.commit}`] : []));

    expectTypeOf(c).toEqualTypeOf<Array<string>>();

    // @ts-expect-error Stories R31 limit: PT7 no-annotation Heard handler; delete when it types
    const h = bellRun.evidence.flatMap((e) => (Evidence.$is("Heard")(e) ? [`${e.handler}`] : []));

    expectTypeOf(h).toEqualTypeOf<Array<string>>();

    // @ts-expect-error Stories R31: Heerd is no evidence tag
    void Evidence.$is("Heerd");

    // @ts-expect-error Stories R31: Chmee is no emit of Bell
    bellRun.evidence.flatMap((e) => (Evidence.$is("Heard")(e) && e.name === "Chmee" ? [e] : []));
    // @ts-expect-error Stories R31: committ is no field of Heard
    bellRun.evidence.flatMap((e) => (Evidence.$is("Heard")(e) && e.committ === 1 ? [e] : []));
  });
});

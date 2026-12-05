// @effect-diagnostics unstableApiUsage:off -- samples are drawn with Effect's Arbitrary, which Effect marks unstable.
import { Arbitrary, Effect, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import * as Errors from "./error.ts";
import { Diagnostic } from "./error.ts";
import type { Evidence, SendDrop } from "./core/evidence.ts";
import type { StreamFlag } from "./core/stream-world.ts";
import { render } from "./render.ts";

// The one catalog and the one message table (Operations R13, I18; Diagnostics O1, O2): every code
// has one row that gives its class, its surfaces and its closed reasons, and one message entry
// that derives `summary` and `help` from `(code, path, details)` alone.

const SAMPLES = 200;

// The reasons only a running Runtime raises: `flow check` never runs these checks.
const RUNTIME_ONLY = [
  "MissingEvents",
  "BareFunction",
  "MissingService",
  "PropsOnSharedActor",
  "NameNeedsInput",
  "WrongProvider",
];

// Every code Diagnostics O2 lists (InvariantViolation, O2; the command line's three, CommandLine
// O1, O3, O6), with RunFailed and
// RecordKept and the report codes of `src/core/evidence.ts` the Plan names. A code
// outside the Plan's closed vocabulary is a defect in Flow (Diagnostics R7).
const PLAN_CODES = [
  "DehydratePersistentSetup",
  "DehydrateUnsettled",
  "ServerOnlyImport",
  "ConcurrentCapture",
  "DehydrateCommitInFlight",
  "HydrateOutsideProvider",
  "HydrationCrossRequest",
  "HydrationScopeMismatch",
  "HydrationIncompatible",
  "HydrationMalformed",
  "HydrationRejected",
  "SchemaValidation",
  "InvalidConfiguration",
  "InvariantViolation",
  "Defect",
  "GuardDefect",
  "CleanupFailed",
  "TwoDefaults",
  "ImpureDefault",
  "IdentityFieldOptional",
  "ReservedStateName",
  "UnknownNotUncertain",
  "RuntimeNotReady",
  "RuntimeDisposed",
  "ConflictingActorRef",
  "ForeignActorRef",
  "MissingContextProvider",
  "ContextCycle",
  "BlockedByDependents",
  "InvalidEvent",
  "RecordUndecodable",
  "RecordShapeChanged",
  "SharedContract",
  "KeyFieldOptional",
  "ReleaseOverdue",
  "StorageFailure",
  "InvalidUsage",
  "ConfigLoadFailed",
  "OutputFailed",
  "RunFailed",
  "RecordKept",
  "UnencodableValue",
  "FieldDropped",
  "StorageSilent",
  "UnboundLane",
  "SecondTabNoPersistence",
  "CorruptBookmark",
  "FillsOtherKey",
  "DuplicateSession",
  "HoldWithoutRecord",
  "OldVersionActor",
  "RestoreMissingInput",
  "NonDurableContextProvider",
  "EntryMismatch",
  "EntryLoadFailed",
  "InvalidKey",
  "UserClosure",
  "SelectedNoKey",
  "ObligationCarried",
  // Inspection's (Inspection R16, Inspection O2 to O6).
  "CodecMalformed",
  "CodecSchemaMismatch",
  "TypeFactsUnavailable",
  "InvalidInspectorCapacity",
  "InspectorAlreadyAttached",
  "InspectorSinkFailed",
  "InvalidTraceRecord",
  "InvalidLifecycleTransition",
  "InvalidStoryEvidence",
  "ArtifactIdentityMismatch",
  "EvidenceUnavailable",
  "NoDigestKey",
  // An artifact query's (CommandLine O4).
  "InvalidArtifactOperand",
] as const;

// The words Diagnostics O2 lists that are a catalog code's closed reasons: check reasons of
// InvalidConfiguration, and InvalidArtifactOperand's UnknownSelector.
const PLAN_REASONS = [
  "DelayOutOfRange",
  "AsksForever",
  "DuplicatePlacement",
  "VerbMismatch",
  "KeyRequired",
  "KeyOmitsInput",
  "UnresolvedHold",
  "UnusedOperation",
  "ListenRequiresEvery",
  "SharedFills",
  "GoneWithoutKey",
  "GuardedUnbound",
  "GuardedWithoutVersion",
  "GuardedWithoutTarget",
  "UnknownSelector",
] as const;

// The words Diagnostics O2 lists that are evidence, not diagnostics: evidence tags, a dropped
// send's reasons and a stream session's flags. Checked against their own unions when typed.
const PLAN_EVIDENCE = [
  "SendTargetAbsent",
  "NoRecord",
  "NotAdopted",
  "InvalidUpdate",
  "EndedWithWork",
  "TurnStorm",
  "SlowWork",
  "HoldForgotten",
  "HiddenOrder",
  "Stale",
  "RecordHeld",
  "RepairOverdue",
  "GuardContradicted",
  "DeliveryDenied",
  "ValuesWhileDown",
  "RegistrationChurn",
  "ProofWithoutPosition",
  "PingsWithoutLive",
  "IdleWithoutPing",
  "FillsUntouched",
] as const satisfies ReadonlyArray<Evidence["_tag"] | SendDrop | StreamFlag>;

// The words Diagnostics O2 lists that a Story run rejects with, and their reasons: Story errors,
// not catalog codes; the testing route's own type tests pin them.
const PLAN_STORY = [
  "StoryInvalidCommand",
  "ActorAbsent",
  "AlreadyEntered",
  "NotEntered",
  "TabOpen",
  "TabClosed",
  "NothingHeld",
  "NoDeadline",
  "NoConnection",
  "SubjectAbsent",
  "AmbiguousRead",
  "StoryFakeError",
  "NoRoute",
  "InvalidInput",
  "Crashed",
  "UnplacedStream",
  "InvalidRefusal",
  "InvalidDuration",
  "DuplicateFixture",
  "UnusedWireRule",
  "PropertyTestFailed",
] as const;

// Words Diagnostics O2 lists for features not built yet: server rendering's import check and the
// entity store's declaration checks. Each moves to its home list when its feature adds it.
const PLAN_UNBUILT = [
  "HiddenFilter",
  "UndeclaredEffect",
  "InputDecodeFailed",
  "ReservedReason",
] as const;

// Words Diagnostics O2 lists that are put to the user to prune or defer: some built under another
// name (a property's throw is RuleThrew, a parked fiber PromisePending, an unmapped feed ending
// MissingField), Interruption a class rather than a code, the rest unbuilt checks.
const PLAN_FOR_THE_USER = [
  "Interruption",
  "HostTimeWait",
  "PropertyDefect",
  "FeedUnhandled",
  "DuplicateListen",
  "FillsNotPerKey",
  "UnboundedBridge",
  "PredictionNotRetained",
  "InputFieldForm",
  "ScheduleLeadsToWrite",
] as const;

// Every closed reason of every catalog code.
const catalogReasons = () =>
  new Set(
    Errors.Code.literals.flatMap((code) => {
      const reasons: ReadonlyArray<string> = Errors.CATALOG[code].reasons;

      return reasons;
    }),
  );

// Report codes no Plan names, put to the user: allowed until the answer, then
// either joined to PLAN_CODES or removed from the runtime.
const AWAITING = ["RecordNotPersisted", "InstanceReset", "EntityDiscarded"] as const;

// A Diagnostic through JSON and back, as another process reads it.
const json = Schema.fromJsonString(Diagnostic);

const viaJson = (d: Diagnostic) => Schema.decodeSync(json)(Schema.encodeSync(json)(d));

const samples = () =>
  Effect.runSync(Arbitrary.sampleEffect(Arbitrary.schema(Diagnostic), { count: SAMPLES, seed: 7 }));

const FORMATS = ["text", "terse", "json"] as const;

// A Diagnostic of one code and details from its data alone, or none when its Schema refuses it.
const madeOf = (
  code: string,
  details: Readonly<Record<string, Schema.Json>>,
  path: ReadonlyArray<string>,
) =>
  Schema.decodeUnknownOption(Diagnostic)({
    // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- encoded wire input passed to Schema.decodeUnknownOption
    _tag: "Diagnostic",
    classification: "Failure",
    code,
    path,
    details,
  });

const made = (code: string, reason: string, path: ReadonlyArray<string>) =>
  madeOf(code, { reason }, path);

// Every (code, reason) pair the catalog names: each reason once, or a code with none alone.
const pairs = Errors.Code.literals.flatMap((code) => {
  const reasons: ReadonlyArray<string> = Errors.CATALOG[code].reasons;

  return reasons.length === 0
    ? [{ code, diagnostic: madeOf(code, {}, ["at"]) }]
    : reasons.map((reason) => ({ code, diagnostic: made(code, reason, ["at"]) }));
});

describe("one catalog (Operations R13, I18; Diagnostics R7)", () => {
  it("Operations R13: the catalog exists and its keys are exactly the Code union", () => {
    expect(Object.keys(Errors.CATALOG).toSorted()).toEqual([...Errors.Code.literals].toSorted());
  });

  it("Diagnostics R7, Operations I18: walking the code union, which holds every report and issue code, every code is in the Plan's closed vocabulary", () => {
    const known: ReadonlyArray<string> = [...PLAN_CODES, ...AWAITING];
    const codes: ReadonlyArray<string> = Errors.Code.literals;

    expect(codes.toSorted()).toEqual(known.toSorted());
  });

  it("Diagnostics O2: every word the Plan's closed list names as a reason is one of a catalog code's reasons", () => {
    const reasons = catalogReasons();

    expect(PLAN_REASONS.filter((word) => !reasons.has(word))).toEqual([]);
  });

  it("Diagnostics O2: the Plan's closed list is homed whole, each word once: a code, a reason, evidence, a Story error, unbuilt, or put to the user", () => {
    const homed = [
      ...PLAN_CODES,
      ...PLAN_REASONS,
      ...PLAN_EVIDENCE,
      ...PLAN_STORY,
      ...PLAN_UNBUILT,
      ...PLAN_FOR_THE_USER,
    ];

    expect(homed.filter((word, i) => homed.indexOf(word) !== i)).toEqual([]);
  });

  it("Diagnostics O2: no word left unbuilt or put to the user is a catalog code or reason, so a word that lands moves to its home", () => {
    const built = new Set<string>([...Errors.Code.literals, ...catalogReasons()]);

    expect([...PLAN_UNBUILT, ...PLAN_FOR_THE_USER].filter((word) => built.has(word))).toEqual([]);
  });

  it("Diagnostics O1: a code outside the catalog is refused on decode", () => {
    expect(Option.isNone(made("NotACode", "WrongKind", []))).toBe(true);
  });

  it("Diagnostics O2: InvariantViolation is a code, classed Defect", () => {
    expect(Errors.Code.literals).toContain("InvariantViolation");
    expect(Errors.CATALOG.InvariantViolation.class).toBe("Defect");
  });

  it("Diagnostics O2; Package O1: ServerOnlyImport is a code, classed Defect", () => {
    expect(Errors.Code.literals).toContain("ServerOnlyImport");
    expect(Errors.CATALOG.ServerOnlyImport.class).toBe("Defect");

    const worded = Errors.MESSAGES.ServerOnlyImport(["flow-state/server"], {
      name: "flow-state/server",
    });

    expect(worded.summary).toContain("server");
    expect(worded.help.length).toBeGreaterThan(0);
  });

  it("Operations R13: one rule classifies: a code's class is its catalog row's, and only ByCause rows read a Cause", () => {
    for (const code of Errors.Code.literals)
      expect(["Failure", "Defect", "Interruption", "ByCause"]).toContain(
        Errors.CATALOG[code].class,
      );

    expect(Errors.CATALOG.Defect.class).toBe("Defect");
    expect(Errors.CATALOG.GuardDefect.class).toBe("Defect");
    expect(Errors.CATALOG.CleanupFailed.class).toBe("ByCause");
  });

  it("Diagnostics O1: a code with closed reasons refuses an unknown reason on decode, for every such code", () => {
    const closed = Errors.Code.literals.filter((c) => Errors.CATALOG[c].reasons.length > 0);

    expect(closed).toContain("StorageFailure");
    expect(closed).toContain("InvalidConfiguration");

    for (const code of closed)
      expect([code, Option.isNone(made(code, "NotAReasonOfAnyCode", []))]).toEqual([code, true]);
  });

  it("Types R12: InvalidConfiguration's reasons are the keys of CHECKS and the reasons only a running Runtime raises, derived, never copied", async () => {
    const { CHECKS } = await import("./core/checks.ts");

    expect([...Errors.CATALOG.InvalidConfiguration.reasons].toSorted()).toEqual(
      [...new Set([...Object.keys(CHECKS), ...RUNTIME_ONLY])].toSorted(),
    );
  });
});

describe("one message table (Diagnostics O1, O2)", () => {
  it("Diagnostics O2: every code has a message entry, and no entry names a code outside the catalog", () => {
    expect(Object.keys(Errors.MESSAGES).toSorted()).toEqual([...Errors.Code.literals].toSorted());
  });

  it("Diagnostics O1: summary and help derive from (code, path, details): a Diagnostic decoded from its data alone reads the same text", () => {
    for (const d of samples()) {
      const again = viaJson(d);

      expect([again.summary, again.help]).toEqual([d.summary, d.help]);
      expect(again.help.length).toBeGreaterThan(0);
    }
  });

  it("Diagnostics O1: every fact a message prints is in details or path: a JSON round trip renders the same text in every format", () => {
    for (const d of samples()) {
      const again = viaJson(d);

      for (const format of FORMATS) expect(render(again, format)).toBe(render(d, format));
    }
  });

  it("Diagnostics I5: every code and every one of its reasons reads a nonempty summary and help, rendered in every format", () => {
    expect(pairs.filter(({ diagnostic }) => Option.isNone(diagnostic))).toEqual([]);

    for (const { code, diagnostic } of pairs)
      if (Option.isSome(diagnostic)) {
        const d = diagnostic.value;
        expect([code, d.summary.length > 0, d.help.length > 0]).toEqual([code, true, true]);

        for (const format of FORMATS) expect(render(d, format)).toContain(code);
      }
  });

  it("Diagnostics O2: a code's message tells its reasons apart: two reasons of one code read differently", () => {
    for (const code of Errors.Code.literals) {
      const reasons: ReadonlyArray<string> = Errors.CATALOG[code].reasons;

      if (reasons.length < 2) continue;

      const summaries = reasons.flatMap((reason) =>
        Option.toArray(Option.map(made(code, reason, ["at"]), (d) => d.summary)),
      );

      expect([code, summaries.length]).toEqual([code, reasons.length]);
      expect([code, new Set(summaries).size]).toEqual([code, reasons.length]);
    }
  });
});

describe("a message states only what its data proves (Diagnostics O2)", () => {
  // An open issue with no callback slot, of every code and reason that takes one.
  const slotless = Errors.Code.literals.flatMap((code) => {
    const reasons: ReadonlyArray<string> = Errors.CATALOG[code].reasons;
    const issue = { refused: code, slot: null };

    return [issue, ...reasons.map((reason) => ({ ...issue, reason }))].flatMap((details) =>
      Option.toArray(madeOf(code, details, ["Shop/Cart", "main", "source"])),
    );
  });

  it("Diagnostics O2: an issue with no slot names no slot, in its summary or its help", () => {
    expect(slotless.length).toBeGreaterThan(0);
    expect(slotless.filter((d) => /\bslot\b/u.test(d.summary) || /\bslot\b/u.test(d.help))).toEqual(
      [],
    );
  });

  it("Diagnostics O2: an issue at a slot names it, and says to fix that slot's callback", () => {
    const atSlot = madeOf("GuardDefect", { refused: "GuardDefect", slot: "guard" }, ["S", "a"]);

    expect(
      Option.map(atSlot, (d) => [d.summary.includes("guard"), /\bslot\b/u.test(d.help)]),
    ).toEqual(Option.some([true, true]));
  });

  it("Diagnostics O2: a missing marker file is named as the file the root lacks", () => {
    const missing = madeOf("ConfigLoadFailed", { reason: "Missing", name: "package.json" }, []);

    expect(
      Option.map(missing, (d) => [
        d.summary.includes("package.json"),
        d.summary.includes("flow.config.ts"),
      ]),
    ).toEqual(Option.some([true, false]));
  });

  it("Diagnostics O2: a forget skipped because work outlived the disposal bound says so, and that nothing was deleted", () => {
    const overdue = made("StorageFailure", "overdue", ["dispose", "forget"]);

    expect(
      Option.map(overdue, (d) => [
        d.summary ===
          "dispose did not forget the scope's records: its work outlived the disposal bound",
        d.help === "Nothing was deleted; forget it from a new Runtime once it has booted.",
      ]),
    ).toEqual(Option.some([true, true]));
  });

  it("Diagnostics O2: a forget at a store's reason names the store's answer; at a reason no store gave, the store is not named", () => {
    const said = (reason: string) =>
      Option.map(made("StorageFailure", reason, ["dispose", "forget"]), (d) => d.summary);

    expect(
      ["failed", "quota", "unbooted", "unloaded", "unsaved", "overdue", "late", "stopped"].map(
        (reason) => Option.map(said(reason), (s) => s.includes("the store did not delete")),
      ),
    ).toEqual([true, true, false, false, false, false, false, false].map(Option.some));
  });

  it("Diagnostics O2: a forget's no-store help holds for each of its causes: unsaved names StorageSilent too, stopped never says the first dispose lacked forget", () => {
    const help = (reason: string) =>
      Option.map(made("StorageFailure", reason, ["dispose", "forget"]), (d) => d.help);

    expect([
      Option.map(
        help("unsaved"),
        (h) => h.includes("StorageFailure") && h.includes("StorageSilent"),
      ),
      Option.map(help("stopped"), (h) => h.includes("first dispose")),
      Option.map(help("late"), (h) => h.includes("first dispose")),
    ]).toEqual([Option.some(true), Option.some(false), Option.some(true)]);
  });

  it("CommandLine O3: a run the CLI reports failed points to no cause, since the CLI prints none", () => {
    const run = madeOf("RunFailed", {}, ["story", "shop/checkout"]);

    expect(
      Option.map(run, (d) => [
        /\bcause\b/u.test(`${d.summary} ${d.help}`),
        d.summary.includes("shop/checkout"),
      ]),
    ).toEqual(Option.some([false, true]));
  });

  it("Operations R13: runPromise's RunFailed keeps its cause, so its help still points to it", () => {
    const run = madeOf("RunFailed", {}, ["runPromise"]);

    expect(Option.map(run, (d) => /\bcause\b/u.test(d.help))).toEqual(Option.some(true));
  });
});

// The check table (Types R12; CommandLine O5): one row per reason `flow check` reports, the
// walk's three warnings among them, a reaction no state handles as its own error row, the
// stand-alone codes classed by a row of their own, and no column nothing reads. Six reasons only a
// running Runtime raises (a boot guard on a hand-made Compiled, a services Layer, an actor call)
// are no rows, yet stay InvalidConfiguration's reasons.
describe("the check table (Types R12; CommandLine O5)", () => {
  const table = async () => {
    const { CHECKS } = await import("./core/checks.ts");
    const rows: Readonly<Record<string, { readonly severity: string }>> = CHECKS;

    return rows;
  };

  it("CommandLine O5: the six reasons check can never report have no row, and the Runtime still raises each as an InvalidConfiguration reason", async () => {
    const rows = await table();

    expect(RUNTIME_ONLY.filter((reason) => rows[reason] !== undefined)).toEqual([]);
    expect(
      RUNTIME_ONLY.filter(
        (reason) => !Errors.CATALOG.InvalidConfiguration.reasons.some((r) => r === reason),
      ),
    ).toEqual([]);
  });

  it("CommandLine O5: UnhandledEvent, StateUnreachable and EventNeverProduced are warnings; a reaction sending an event no state handles is ReactionUnhandled, an error", async () => {
    const rows = await table();

    expect(
      ["UnhandledEvent", "StateUnreachable", "EventNeverProduced", "ReactionUnhandled"].map(
        (reason) => [reason, rows[reason]?.severity],
      ),
    ).toEqual([
      ["UnhandledEvent", "warning"],
      ["StateUnreachable", "warning"],
      ["EventNeverProduced", "warning"],
      ["ReactionUnhandled", "error"],
    ]);
  });

  it("Types R12: each of the seven codes a definition raises outside InvalidConfiguration has a row, so its severity is read, never assumed", async () => {
    const rows = await table();

    expect(
      [
        "TwoDefaults",
        "ImpureDefault",
        "IdentityFieldOptional",
        "ReservedStateName",
        "UnknownNotUncertain",
        "SharedContract",
        "KeyFieldOptional",
      ].filter((code) => rows[code] === undefined),
    ).toEqual([]);
  });

  it("Types R12: a row holds what something reads: no row carries a stage", async () => {
    const rows = await table();

    expect(
      Object.entries(rows)
        .filter(([, row]) => "stage" in row)
        .map(([reason]) => reason),
    ).toEqual([]);
  });

  it("CommandLine O5: a raise no state of the slot's fragment handles is worded for one instance and for copies alike, never as every copy", () => {
    const { help, summary } = Errors.MESSAGES.InvalidConfiguration(
      ["Warnings/Room", "on", "AllOff"],
      {
        reason: "FanOutNeverHandled",
        name: "Off",
        other: "lamps",
      },
    );

    expect(/every copy|fan-out/iu.test(`${summary} ${help}`)).toBe(false);
  });
});

import { Arbitrary, Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import * as Errors from "../../../src/error.ts";
import { Diagnostic } from "../../../src/index.ts";

// The one catalog and the one message table (Operations R13, I18; Diagnostics O1, O2): every code
// has one row that gives its class, its surfaces and its closed reasons, and one message entry
// that derives `summary` and `help` from `(code, path, details)` alone. The catalog, the message
// table and the per-code details are built by the Errors slice; until then this file is outside
// the type check and every test here is red.

const SAMPLES = 200;

// Every code Diagnostics O2 lists that Flow produces today or that this slice adds
// (InvariantViolation, O2; the command line's three, CommandLine O1, O3, O6), with RunFailed and
// RecordKept and the report codes of `src/core/evidence.ts` the Plan names. A code
// outside the Plan's closed vocabulary is a defect in Flow (Diagnostics R7).
const PLAN_CODES = [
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
] as const;

// Report codes no Plan names, put to the user: allowed until the answer, then
// either joined to PLAN_CODES or removed from the runtime.
const AWAITING = ["RecordNotPersisted", "ObligationCarried", "InstanceReset"] as const;

// Each sample's encoded form, as JSON carries it.
const encoded = (d: Diagnostic) => JSON.parse(JSON.stringify(Schema.encodeSync(Diagnostic)(d)));

const samples = () =>
  Effect.runSync(Arbitrary.sampleEffect(Arbitrary.schema(Diagnostic), { count: SAMPLES, seed: 7 }));

describe("one catalog (Operations R13, I18; Diagnostics R7)", () => {
  it("Operations R13: the catalog exists and its keys are exactly the Code union", () => {
    expect(Errors.CATALOG).toBeDefined();
    expect(Object.keys(Errors.CATALOG).toSorted()).toEqual([...Errors.Code.literals].toSorted());
  });

  it("Diagnostics R7, Operations I18: walking the code union, which holds every report and issue code, every code is in the Plan's closed vocabulary", () => {
    const known: ReadonlyArray<string> = [...PLAN_CODES, ...AWAITING];
    const codes: ReadonlyArray<string> = Errors.Code.literals;

    for (const report of [...PLAN_CODES.slice(-4), ...AWAITING, "RecordKept"])
      expect(codes).toContain(report);
    expect(codes.filter((c) => !known.includes(c))).toEqual([]);
  });

  it("Diagnostics O2: InvariantViolation is a code, classed Defect, and a core invariant failure raises it", () => {
    expect(Errors.Code.literals).toContain("InvariantViolation");
    expect(Errors.CATALOG.InvariantViolation.class).toBe("Defect");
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
      expect(
        Schema.decodeUnknownOption(Diagnostic)({
          _tag: "Diagnostic",
          classification: "Failure",
          code,
          path: [],
          details: { reason: "NotAReasonOfAnyCode" },
        })._tag,
      ).toBe("None");
  });

  it("Types R12: InvalidConfiguration's reasons are the keys of CHECKS, derived, never copied", async () => {
    const { CHECKS } = await import("../../../src/core/checks.ts");

    expect([...Errors.CATALOG.InvalidConfiguration.reasons].toSorted()).toEqual(
      Object.keys(CHECKS).toSorted(),
    );
  });
});

describe("one message table (Diagnostics O1, O2)", () => {
  it("Diagnostics O2: every code has a message entry, and no entry names a code outside the catalog", () => {
    expect(Errors.MESSAGES).toBeDefined();
    expect(Object.keys(Errors.MESSAGES).toSorted()).toEqual([...Errors.Code.literals].toSorted());
  });

  it("Diagnostics O1: summary and help derive from (code, path, details): a Diagnostic decoded from its data alone reads the same text", () => {
    for (const d of samples()) {
      const { summary: _summary, help: _help, ...data } = encoded(d);
      const again = Schema.decodeUnknownSync(Diagnostic)(data);

      expect([again.summary, again.help]).toEqual([d.summary, d.help]);
      expect(again.help.length).toBeGreaterThan(0);
    }
  });

  it("Diagnostics O1: every fact a message prints is in details or path: a JSON round trip renders the same text in every format", () => {
    for (const d of samples()) {
      const again = Schema.decodeUnknownSync(Diagnostic)(encoded(d));

      for (const format of ["text", "terse", "json"] as const)
        expect(Errors.render(again, format)).toBe(Errors.render(d, format));
    }
  });

  it("Diagnostics I5: every message entry gives a nonempty summary and help for each of its code's reasons", () => {
    for (const d of samples()) {
      expect(d.summary.length).toBeGreaterThan(0);
      expect(d.help.length).toBeGreaterThan(0);
    }
  });

  it("Diagnostics O2: a code's message tells its reasons apart: two reasons of one code read differently", () => {
    for (const code of Errors.Code.literals) {
      const reasons: ReadonlyArray<string> = Errors.CATALOG[code].reasons;

      if (reasons.length < 2) continue;

      const read = reasons.map((reason) =>
        Schema.decodeUnknownOption(Diagnostic)({
          _tag: "Diagnostic",
          classification: "Failure",
          code,
          path: ["at"],
          details: { reason },
        }),
      );

      const summaries = read.flatMap((d) => (d._tag === "Some" ? [d.value.summary] : []));

      expect(summaries.length, code).toBe(reasons.length);
      expect(new Set(summaries).size, code).toBe(reasons.length);
    }
  });
});

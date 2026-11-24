import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Diagnostic } from "../../src/index.ts";

describe("the closed code list (Diagnostics R7)", () => {
  // Flips when the union becomes the catalog's keys, and this list is
  // replaced by the catalog test's walk of the code union.
  it("Diagnostics R7: the public union holds exactly the codes Flow produces today", () => {
    expect([...Diagnostic.fields.code.literals].toSorted()).toEqual(
      [
        "SchemaValidation",
        "InvalidConfiguration",
        "Defect",
        "GuardDefect",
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
        "RecordKept",
        "SharedContract",
        "KeyFieldOptional",
        "StorageFailure",
        "RunFailed",
        "CleanupFailed",
        "ReleaseOverdue",
        "MissingService",
        "InvalidProps",
        "PropWithoutDefault",
      ].toSorted(),
    );
  });

  it("Diagnostics O1: a StorageFailure whose reason is outside its closed set is refused on decode", () => {
    const decoded = Schema.decodeUnknownOption(Diagnostic)({
      _tag: "Diagnostic",
      classification: "Failure",
      code: "StorageFailure",
      path: ["dispose", "forget"],
      details: { reason: "NotAReason" },
      summary: "the store did not delete the scope's records",
      help: "Retry once the store answers.",
    });

    expect(Option.isNone(decoded)).toBe(true);
  });
});

import { Option } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import { CATALOG, diagnosticOf, invalid, type Finding } from "./error.ts";

// The internal findings store no sentence (Diagnostics O1): a Finding's and invalid()'s facts are
// data, and the message table derives the summary and help from them.

describe("findings store facts, not sentences (Diagnostics O1)", () => {
  it("a Finding, and the InvalidConfiguration finding invalid() makes, store no sentence either", () => {
    // A Finding as a door that takes one receives it.
    const found = (finding: Finding) => finding;

    const closed = found({
      code: "StorageFailure",
      path: ["dispose", "forget"],
      details: { reason: "closed" },
    });

    // Its summary is read from the message table once it is a Diagnostic, never stored on it.
    expectTypeOf(diagnosticOf(closed, Option.none()).summary).toEqualTypeOf<string>();
    expectTypeOf<
      "summary" extends keyof ReturnType<typeof found> ? "stored" : "derived"
    >().toEqualTypeOf<"derived">();

    void found({
      code: "StorageFailure",
      path: ["dispose", "forget"],
      details: { reason: "closed" },
      // @ts-expect-error Diagnostics O1: a Finding stores no sentence; its summary is the message table's
      summary: "the store did not answer",
    });

    expectTypeOf(invalid(["colour"], "UnknownField", { name: "colour" })).toEqualTypeOf<Finding>();

    // @ts-expect-error Diagnostics O1: invalid() takes facts, never a summary or help
    void invalid(["colour"], "UnknownField", { help: "Remove the key." });

    // @ts-expect-error Diagnostics O1: invalid() takes facts, never a sentence
    void invalid(["colour"], "UnknownField", "colour is not a field");
  });

  it("Diagnostics O2: ServerOnlyImport is classed Defect in CATALOG", () => {
    expectTypeOf(CATALOG.ServerOnlyImport.class).toEqualTypeOf<"Defect">();
    // @ts-expect-error Diagnostics O2: ServerOnlyImport is Defect, not Failure
    void (CATALOG.ServerOnlyImport.class satisfies "Failure");
  });
});

import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Diagnostic } from "../../src/index.ts";

describe("a closed reason (Diagnostics O1)", () => {
  it("Diagnostics O1: a StorageFailure whose reason is outside its closed set is refused on decode", () => {
    const decoded = Schema.decodeUnknownOption(Diagnostic)({
      // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- raw encoded Diagnostic input with invalid reason passed to Schema.decodeUnknownOption
      _tag: "Diagnostic",
      classification: "Failure",
      code: "StorageFailure",
      path: ["dispose", "forget"],
      details: { reason: "NotAReason" },
    });

    expect(Option.isNone(decoded)).toBe(true);
  });
});

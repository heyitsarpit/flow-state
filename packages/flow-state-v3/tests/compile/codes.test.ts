import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Diagnostic } from "../../src/index.ts";

describe("a closed reason (Diagnostics O1)", () => {
  it("Diagnostics O1: a StorageFailure whose reason is outside its closed set is refused on decode", () => {
    const decoded = Schema.decodeUnknownOption(Diagnostic)({
      _tag: "Diagnostic",
      classification: "Failure",
      code: "StorageFailure",
      path: ["dispose", "forget"],
      details: { reason: "NotAReason" },
    });

    expect(Option.isNone(decoded)).toBe(true);
  });
});

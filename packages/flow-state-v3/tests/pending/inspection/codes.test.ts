import { describe, expect, it } from "vite-plus/test";
import { CATALOG } from "../../../src/host/internals.ts";

// Each inspection code is catalogued (Inspection R16; Diagnostics O2): a code outside the
// catalog is a Flow defect.

const failures = [
  "CodecSchemaMismatch",
  "TypeFactsUnavailable",
  "InvalidInspectorCapacity",
  "InspectorAlreadyAttached",
  "InspectorSinkFailed",
  "InvalidTraceRecord",
  "InvalidLifecycleTransition",
  "InvalidStoryEvidence",
  "ArtifactIdentityMismatch",
] as const;

const rows = new Map(Object.entries(CATALOG));

const classOf = (code: string) => rows.get(code)?.class ?? "absent";

const reasonsOf = (code: string) => rows.get(code)?.reasons ?? "absent";

describe("the inspection codes are in the catalog (Inspection R16)", () => {
  for (const code of failures)
    it(`Inspection R16: ${code} is catalogued as a Failure`, () => {
      expect(classOf(code)).toBe("Failure");
    });

  it("Inspection R16: CodecMalformed is a Failure with the codec's nine reasons", () => {
    expect(classOf("CodecMalformed")).toBe("Failure");
    expect(reasonsOf("CodecMalformed")).toEqual([
      "utf8",
      "json",
      "nonCanonical",
      "cycle",
      "negativeZero",
      "nonFinite",
      "loneSurrogate",
      "notPlain",
      "sparse",
    ]);
  });

  it("Inspection R16: EvidenceUnavailable is catalogued", () => {
    expect(rows.has("EvidenceUnavailable")).toBe(true);
  });
});

import { describe, expect, it } from "vite-plus/test";
import { CATALOG } from "../../../src/host/internals.ts";

// Each server-data code is catalogued with its class (Diagnostics O2; Hydration R1-R6): a code
// outside the catalog is a Flow defect.

const classes = {
  DehydratePersistentSetup: "Failure",
  DehydrateUnsettled: "Failure",
  ConcurrentCapture: "Failure",
  DehydrateCommitInFlight: "Failure",
  HydrateOutsideProvider: "Defect",
  HydrationCrossRequest: "Defect",
  HydrationScopeMismatch: "Failure",
  HydrationIncompatible: "Failure",
  HydrationMalformed: "Failure",
  HydrationRejected: "Failure",
} as const;

const rows = new Map(Object.entries(CATALOG));

describe("the server-data codes are in the catalog (Diagnostics O2; Hydration R1-R6)", () => {
  for (const [code, rule] of Object.entries(classes))
    it(`Diagnostics O2: ${code} is catalogued as a ${rule}`, () => {
      expect(rows.get(code)?.class ?? "absent").toBe(rule);
    });
});

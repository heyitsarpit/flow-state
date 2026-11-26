import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vite-plus/test";

// Routed from Host B's close: the surface walk's listeners throw on purpose, and each report
// reaches the page's `reportError`, which the default suite's environment rethrows, so the run
// counts hundreds of unhandled errors and exits 1 with every test green. A host report a test
// makes must be observable by the test, never an unhandled error (Host R3, the `throw` rule).

describe("a listener's throw in the surface walk is a report the test hears (Host R3)", () => {
  it("Host R3: the surface walk run by the default suite's command ends with no unhandled error and exits 0", () => {
    const ran = spawnSync(
      "nub",
      ["run", "test", "--", "packages/flow-state-v3/tests/surface/surface.test.ts"],
      {
        encoding: "utf8",
        timeout: 120_000,
      },
    );
    const errors = /errors=(\d+)/u.exec(`${ran.stdout}${ran.stderr}`)?.[1] ?? "none";

    expect({ status: ran.status, errors }).toEqual({ status: 0, errors: "none" });
  });
});

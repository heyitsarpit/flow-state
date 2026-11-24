import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { cli } from "../../cli/run.ts";

// SharedTransaction silenced per transaction in flow.config.ts (the user, 2026-11-23): the same app
// that warns in tests/cli/check.test.ts is silent here, and every other warning still shows.

const root = fileURLToPath(new URL("./projects/silenced", import.meta.url));

describe("a silenced warning (CommandLine O5, O6)", () => {
  it("CommandLine O5: SharedTransaction silenced for Warnings/charge is not printed; FanOutNeverHandled still is", async () => {
    const checked = await cli(["check", "--project-root", root]);

    expect(checked.code).toBe(0);
    expect(checked.stdout).not.toContain("SharedTransaction");
    expect(checked.stdout).toContain("FanOutNeverHandled");
  });
});

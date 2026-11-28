import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { entriesOf } from "./output.ts";
import { cli } from "./run.ts";

// SharedTransaction silenced per transaction in flow.config.ts: the same app that warns in
// check.test.ts is silent here for one transaction, and still warns for the other and for every
// other warning.

const root = fileURLToPath(new URL("./projects/silenced", import.meta.url));

const lines = (stdout: string, facts: ReadonlyArray<string>) =>
  entriesOf(stdout).filter((line) => facts.every((fact) => line.includes(fact)));

describe("a silenced warning (CommandLine O5, O6)", () => {
  it("CommandLine O5: SharedTransaction silenced for Warnings/charge is not printed; Warnings/refund and FanOutNeverHandled still are", async () => {
    const checked = await cli(["check", "--project-root", root]);

    expect(checked.code).toBe(0);
    expect(lines(checked.stdout, ["SharedTransaction", "Warnings/charge"])).toEqual([]);
    expect(lines(checked.stdout, ["SharedTransaction", "Warnings/refund"])).toHaveLength(1);
    expect(lines(checked.stdout, ["FanOutNeverHandled"])).toHaveLength(1);
  });

  it("CommandLine O5: a warning silenced for a fragment's id is not printed", async () => {
    const checked = await cli(["check", "--project-root", root]);

    expect(lines(checked.stdout, ["ExitUnreachable"])).toEqual([]);
  });
});

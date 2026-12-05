import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { entriesOf } from "./output.ts";
import { cli } from "./run.ts";

// KeyOmitsInput (Operations R18; CommandLine O5): a resource whose key leaves out an input field
// warns; one whose key names every field does not, and a warning never fails the check.

const project = fileURLToPath(new URL("./projects/key-omits", import.meta.url));

describe("KeyOmitsInput (Operations R18)", () => {
  it("Operations R18: a resource keyed by the account alone, though its input names the currency, warns once, and the check exits 0", async () => {
    const checked = await cli(["check", "--all", "--project-root", project]);
    const lines = entriesOf(checked.stdout).filter((line) => line.includes("KeyOmitsInput"));

    expect(checked.code).toBe(0);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("KeyOmits/balance");
    expect(lines.filter((line) => line.includes("KeyOmits/rates"))).toEqual([]);
  });
});

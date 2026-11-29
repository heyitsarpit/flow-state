import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { entriesOf } from "./output.ts";
import { cli } from "./run.ts";

// UnresolvedHold, UnusedOperation and UnusedEmit (CommandLine O5; StaticCli R11): a write whose
// unknown ending holds its lane with no retry or cancel, an operation nothing asks or places, and
// an emit no transition emits each warn once, on the careless form only; the careful form, which
// cancels, places and emits, and a write under cancel, whose unknown holds nothing, do not; a
// warning never fails the check.

const project = fileURLToPath(new URL("./projects/unused-and-holds", import.meta.url));

const checked = () => cli(["check", "--all", "--project-root", project]);

const linesOf = async (reason: string) =>
  entriesOf((await checked()).stdout).filter((line) => line.includes(reason));

describe("held lanes, unused operations and unused emits (CommandLine O5)", () => {
  it("CommandLine O5: the check exits 0, since each of these is a warning", async () => {
    expect((await checked()).code).toBe(0);
  });

  it("CommandLine O5: a reject write whose unknown handler neither retries nor cancels warns UnresolvedHold once", async () => {
    const lines = await linesOf("UnresolvedHold");

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Holds/Careless");
  });

  it("CommandLine O5 (must not): a write cancelled on its unknown ending, and a write under cancel, hold nothing", async () => {
    const lines = await linesOf("UnresolvedHold");

    expect(lines.filter((line) => line.includes("Holds/Careful"))).toEqual([]);
    expect(lines.filter((line) => line.includes("Holds/Replacing"))).toEqual([]);
  });

  it("CommandLine O5: a read no action asks and no state places warns UnusedOperation; a placed one does not", async () => {
    const lines = await linesOf("UnusedOperation");

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Holds/Careless");
  });

  it("StaticCli R11: an emit no transition emits warns UnusedEmit; an emitted one does not", async () => {
    const lines = await linesOf("UnusedEmit");

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Holds/Careless");
  });
});

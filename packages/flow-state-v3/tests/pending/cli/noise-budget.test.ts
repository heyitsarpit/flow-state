import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { cli } from "../../cli/run.ts";

// The default trace's noise budget (CommandLine O1), pending for the trace layout redesign: the
// default trace still prints evidence numbers and @-times.

const projectRoot = fileURLToPath(new URL("../../..", import.meta.url));
const at = ["--project-root", projectRoot];

describe("the default trace (CommandLine O1)", () => {
  it("CommandLine O1: the default trace keeps the noise budget: no evidence numbers, rule paths, kind tags, minted ids or @0ms", async () => {
    const traced = await cli(["trace", "home/card-usual", ...at]);

    expect(traced.code).toBe(0);
    expect(
      /#\d+\b|on\.\w+\[\d+\]|\((?:Turn|Other)\)|\b(?:att|call)-[0-9a-f]{8,}|@0ms/u.test(
        traced.stdout,
      ),
    ).toBe(false);
  });
});

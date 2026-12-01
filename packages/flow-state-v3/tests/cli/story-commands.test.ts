import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { cardUsual } from "../../fixtures/home/stories/readings.ts";
import { trace } from "../../src/host/inspect.ts";
import { lineWith } from "./output.ts";
import { cli } from "./run.ts";

// The Story commands (Stories R30, I33; CommandLine O1, O2, O4): story describe, story list
// --coverage, story run --trace-output with --overwrite, and trace over an exported artifact.

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const at = ["--project-root", projectRoot];

const scratch = () => mkdtempSync(join(tmpdir(), "flow-trace-output-"));

describe("story describe (Stories R30)", () => {
  it("Stories R30: prints the plan alone: the subject, every step with its index in its data form, the checkpoints and the fake servers", async () => {
    const described = await cli(["story", "describe", "home/card-usual", ...at]);

    expect(described.code).toBe(0);
    expect(lineWith(described.stdout, ["0", "ensure"])).toBeDefined();
    expect(lineWith(described.stdout, ["checkpoint", "refreshed"])).toBeDefined();
    expect(lineWith(described.stdout, ["Sensors"])).toBeDefined();
    expect(described.stdout.match(/^\s*\d+\s/gmu)?.length).toBe(cardUsual.steps.length);
  });

  it("Stories R30: the JSON plan names the subject and the fake servers too", async () => {
    const described = await cli([
      "story",
      "describe",
      "home/card-usual",
      "--format",
      "json",
      ...at,
    ]);

    expect(described.code).toBe(0);
    expect(described.stdout).toContain('"subject":{"kind":"app","app":"home"}');
    expect(described.stdout).toContain('"servers":["Sensors"]');
  });

  it("Stories R30: an unknown Story id fails InvalidUsage before loading, exit 2", async () => {
    const described = await cli(["story", "describe", "home/nope", ...at]);

    expect(described.code).toBe(2);
    expect(described.stderr).toContain("home/nope");
  });
});

describe("story list --coverage (Stories R30)", () => {
  it("Stories R30: lists what no Story reaches, stated as reached or not, never as checked", async () => {
    const listed = await cli(["story", "list", "--coverage", "--app", "home", ...at]);

    expect(listed.code).toBe(0);
    expect(listed.stdout).toContain("not reached");
    expect(listed.stdout).not.toContain("checked");
    // Coverage runs every Story of the app.
  }, 120_000);
});

describe("story run --trace-output and --overwrite (Stories R30, I33)", () => {
  it("Stories R30: writes the run's Trace artifact, which imports back to the same Story", async () => {
    const path = join(scratch(), "card.flowtrace");
    const ran = await cli(["story", "run", "home/card-usual", "--trace-output", path, ...at]);

    expect(ran.code).toBe(0);
    expect(trace.import(readFileSync(path)).storyId).toBe("home/card-usual");
  });

  it("Stories R30, I33: an existing file is refused without --overwrite and left unchanged; with it, replaced whole", async () => {
    const path = join(scratch(), "card.flowtrace");
    writeFileSync(path, "keep");

    const refused = await cli(["story", "run", "home/card-usual", "--trace-output", path, ...at]);

    expect(refused.code).toBe(2);
    expect(readFileSync(path, "utf8")).toBe("keep");

    const replaced = await cli([
      "story",
      "run",
      "home/card-usual",
      "--trace-output",
      path,
      "--overwrite",
      ...at,
    ]);

    expect(replaced.code).toBe(0);
    expect(trace.import(readFileSync(path)).storyId).toBe("home/card-usual");
  });

  it("Stories R30: --overwrite without a destination, and - as a destination, fail InvalidUsage", async () => {
    const lone = await cli(["story", "run", "home/card-usual", "--overwrite", ...at]);
    const dash = await cli(["story", "run", "home/card-usual", "--trace-output", "-", ...at]);

    expect([lone.code, dash.code]).toEqual([2, 2]);
    expect(lone.stderr).toContain("--overwrite needs --trace-output");
    expect(dash.stderr).toContain("not a destination");
  });

  it("Stories R30, I33: a dangling symlink at the destination, or a temporary file left from an earlier write, is refused before the run (wrong ending: the run passes and the write fails after it)", async () => {
    const dir = scratch();
    const dangling = join(dir, "dangling.flowtrace");
    const stale = join(dir, "stale.flowtrace");
    symlinkSync(join(dir, "gone.txt"), dangling);
    writeFileSync(join(dir, ".stale.flowtrace.flow-tmp"), "left");

    const linked = await cli([
      "story",
      "run",
      "home/card-usual",
      "--trace-output",
      dangling,
      ...at,
    ]);

    const left = await cli(["story", "run", "home/card-usual", "--trace-output", stale, ...at]);

    expect([linked.code, left.code]).toEqual([2, 2]);
    expect(linked.stderr).toContain("pass --overwrite to replace it");
    expect(left.stderr).toContain("left from an earlier write");
    expect(linked.stdout + left.stdout).not.toContain("passed");
  });

  it("Stories R30: replacing a symlink changes the link entry, never its target", async () => {
    const dir = scratch();
    const target = join(dir, "target.txt");
    const link = join(dir, "link.flowtrace");
    writeFileSync(target, "target");
    symlinkSync(target, link);

    const ran = await cli([
      "story",
      "run",
      "home/card-usual",
      "--trace-output",
      link,
      "--overwrite",
      ...at,
    ]);

    expect(ran.code).toBe(0);
    expect(readFileSync(target, "utf8")).toBe("target");
  });
});

describe("trace over an exported artifact (Stories R30; CommandLine O4)", () => {
  const exported = async () => {
    const path = join(scratch(), "card.flowtrace");
    await cli(["story", "run", "home/card-usual", "--trace-output", path, ...at]);

    return path;
  };

  it("CommandLine O4: trace <artifact> prints the timeline from the file alone, with no project", async () => {
    const path = await exported();
    const traced = await cli(["trace", path]);

    expect(traced.code).toBe(0);
    expect(lineWith(traced.stdout, ["ensure"])).toBeDefined();
  });

  it("CommandLine O4: trace <artifact> prints through the run's step-grouped layout: step headers with their data, rows on the rail, no plumbing", async () => {
    const path = await exported();
    const traced = await cli(["trace", path]);
    const live = await cli(["trace", "home/card-usual", ...at]);
    const headers = (text: string) => text.split("\n").filter((line) => line.startsWith("step "));
    const rows = (text: string) => text.match(/^\s+[│╰]─?\s+#\d+\s+\w+/gmu) ?? [];

    expect(traced.code).toBe(0);
    expect(headers(traced.stdout).map((line) => line.split(" · ")[0])).toEqual(
      headers(live.stdout).map((line) => line.split(" · ")[0]),
    );
    expect(lineWith(traced.stdout, ["step 3", "advance 60000ms"])).toBeDefined();
    expect(rows(traced.stdout).map((row) => row.replace(/\s+/gu, " "))).toEqual(
      rows(live.stdout).map((row) => row.replace(/\s+/gu, " ")),
    );
    expect(/^\s+Task$/mu.test(traced.stdout)).toBe(false);
  });

  it("CommandLine O4: --attempt selects one Attempt; an unknown one in complete evidence fails with UnknownSelector in JSON and a clear text error", async () => {
    const path = await exported();

    const [unknown, unknownJson] = await Promise.all([
      cli(["trace", path, "--attempt", "att-nope"]),
      cli(["trace", path, "--attempt", "att-nope", "--format", "json"]),
    ]);

    expect([unknown.code, unknownJson.code]).toEqual([2, 2]);
    expect(unknown.stderr).toContain("the artifact has no attempt att-nope");
    expect(unknown.stderr).not.toContain("UnknownSelector");
    expect(unknownJson.stderr).toContain("UnknownSelector");
  });

  it("CommandLine O4: --sequence is for entity queries only, and --entity splits its key at the first colon", async () => {
    const path = await exported();
    const lone = await cli(["trace", path, "--sequence", "3"]);
    const entity = await cli(["trace", path, "--entity", "Reading:lounge:main"]);

    expect(lone.code).toBe(2);
    expect(entity.stdout + entity.stderr).toContain("lounge:main");
  });

  it("CommandLine O4: --read selects a domain entry's repairs; an unknown entry fails with UnknownSelector in JSON", async () => {
    const path = await exported();

    const [read, readJson] = await Promise.all([
      cli(["trace", path, "--read", "nope.entry"]),
      cli(["trace", path, "--read", "nope.entry", "--format", "json"]),
    ]);

    expect([read.code, readJson.code]).toEqual([2, 2]);
    expect(read.stderr).toContain("the artifact has no read nope.entry");
    expect(read.stderr).not.toContain("UnknownSelector");
    expect(readJson.stderr).toContain("UnknownSelector");
  });
});

describe("trace --at and the default trace (Stories R30; CommandLine O1)", () => {
  it("CommandLine O1: an unknown checkpoint fails before running, naming the Story's checkpoints in text and UnknownCheckpoint in JSON", async () => {
    const [traced, tracedJson] = await Promise.all([
      cli(["trace", "home/card-usual", "--at", "nope", ...at]),
      cli(["trace", "home/card-usual", "--at", "nope", "--format", "json", ...at]),
    ]);

    expect([traced.code, tracedJson.code]).toEqual([2, 2]);
    expect(traced.stderr).toContain(
      'the Story has no checkpoint named "nope"; it has: shown, refreshed',
    );
    expect(traced.stderr).not.toContain("UnknownCheckpoint");
    expect(traced.stderr).toContain("Pass one of those names to --at.");
    expect(tracedJson.stderr).toContain("UnknownCheckpoint");
  });
});

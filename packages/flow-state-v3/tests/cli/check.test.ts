import { fileURLToPath } from "node:url";
import { Predicate } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../fixtures/index.ts";
import { switchedOn } from "../switches.ts";
import { cli } from "./run.ts";

// `flow check`, `flow explain` and `flow graph` (CommandLine O1, O3, O5, O6; Types R4, R5, R11, I6,
// Q7) and the CLI's failures printed as Diagnostics (Diagnostics O3, O4). Expected results come from
// the Plans; each output's exact layout is the user's to accept, so each test asserts the facts a
// line must carry, never the layout. Each test is red until the Errors slice builds the command.

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const project = (name: string) => fileURLToPath(new URL(`./projects/${name}`, import.meta.url));

const at = (root: string) => ["--project-root", root];

// The stdout line that names every one of `facts`, or none; a pattern fact must match.
const lineWith = (stdout: string, facts: ReadonlyArray<string | RegExp>) =>
  stdout
    .split("\n")
    .find((line) =>
      facts.every((fact) => (Predicate.isString(fact) ? line.includes(fact) : fact.test(line))),
    );

// A stack frame, an Effect fiber id or a source location: what a Cause or a stack prints.
const LEAKS = [/\n\s+at /u, /#\d+/u, /\.(?:ts|js|mjs):\d+:\d+/u];

describe("flow check over every fixture app (CommandLine O5; the catalog's step 10)", () => {
  it("CommandLine O5: every fixture app checks clean: exit 0, one document on stdout, nothing on stderr", async () => {
    const checked = await cli(["check", ...at(projectRoot)]);

    expect(checked.code).toBe(0);
    expect(checked.stderr).toBe("");
    expect(checked.stdout.endsWith("\n")).toBe(true);

    for (const m of manifests) expect(checked.stdout).toContain(m.app.id);
  });

  // Operations Q15's construction finding is a warning.
  it("Operations Q15: a saved read kept no time once unshown is a warning, not an error: draft's outline", async () => {
    const checked = await cli(["check", ...at(projectRoot)]);

    expect(checked.code).toBe(0);
    expect(lineWith(checked.stdout, ["Draft/outline", "gcTime"])).toBeDefined();
  });
});

describe("findings reported whole (Types R4, R11, I6; CommandLine O5)", () => {
  it("Types R4, I6: every finding of every machine is listed once, none hidden by another machine's, and an error exits 1", async () => {
    const checked = await cli(["check", ...at(project("errors"))]);

    expect(checked.code).toBe(1);
    expect(checked.stderr).toBe("");

    const expected = [
      ["Errors/Lamp", "UnknownField", "colour"],
      ["Errors/Lamp", "UnknownState", "DIM"],
      ["Errors/Fan", "PropWithoutDefault", "speed"],
      ["Errors/Clock", "DelayOutOfRange", "TICKING"],
    ];

    expect(expected.filter((facts) => lineWith(checked.stdout, facts) === undefined)).toEqual([]);
  });

  it("Types R4, I6: two findings at one path are two lines: a schedule placed without its declared key and restart", async () => {
    const checked = await cli(["check", ...at(project("errors"))]);
    const pump = ["Errors/Pump", "pump"];

    expect([
      lineWith(checked.stdout, [...pump, "KeysMissing"]) === undefined,
      lineWith(checked.stdout, [...pump, "RestartOnMissing"]) === undefined,
    ]).toEqual([false, false]);
    expect(lineWith(checked.stdout, ["app", "errors"])).toContain("6 errors");
  });

  it("Types R11: a module of machines with findings loads: no authoring constructor raises, so check names them rather than ConfigLoadFailed", async () => {
    const checked = await cli(["check", ...at(project("errors"))]);

    expect(checked.code).toBe(1);
    expect(checked.stdout).toContain("Errors/Lamp");
    expect(checked.stdout + checked.stderr).not.toContain("ConfigLoadFailed");
  });
});

describe("a finding says where (Types R5, Q7; Diagnostics O4)", () => {
  it("Types Q7: the source adapter names the file, the export and the line it reads along the definition path", async () => {
    const checked = await cli(["check", ...at(project("located"))]);

    expect(checked.code).toBe(1);
    expect(lineWith(checked.stdout, [/lamp\.ts:13\b/u, "LampMachine", "colour"])).toBeDefined();
  });

  it("Types Q7: a key written again in a later machine is read at that machine's line, not the first `colour` in the file", async () => {
    const checked = await cli(["check", ...at(project("located"))]);

    expect(lineWith(checked.stdout, [/lamp\.ts:29\b/u, "ShadeMachine", "colour"])).toBeDefined();
  });

  it("Types Q7: a finding about an exported subroutine is read where the subroutine is written, not at a machine that places it", async () => {
    const checked = await cli(["check", ...at(project("warnings"))]);

    expect(
      lineWith(checked.stdout, ["ExitUnreachable", /app\.ts:108\b/u, /\bConfirm;/u]),
    ).toBeDefined();
  });

  it("Types Q7: a shared transaction is named at its own export; one the project does not export, at its app's", async () => {
    const checked = await cli(["check", ...at(project("warnings"))]);

    expect([
      lineWith(checked.stdout, ["Warnings/charge", /\bcharge;/u]) === undefined,
      lineWith(checked.stdout, ["Warnings/refund", /\bwarnings;/u]) === undefined,
    ]).toEqual([false, false]);
  });

  it("Diagnostics O4: a key the path cannot be read to in the source gets its file and export and no invented line", async () => {
    const checked = await cli(["check", ...at(project("located"))]);
    const dim = lineWith(checked.stdout, ["DimMachine", "colour"]);

    expect(dim ?? "").toContain("lamp.ts");
    expect(/lamp\.ts:\d/u.test(dim ?? "")).toBe(false);
  });
});

describe("warnings never fail the check (CommandLine O5)", () => {
  const WARNINGS = {
    FanOutNeverHandled: ["Warnings/Room", "FanOutNeverHandled", "Off"],
    SharedTransaction: ["SharedTransaction", "Warnings/charge"],
    "an unreachable subroutine exit": ["Warnings/Confirm", "Abandoned"],
    "a listed cancel of a write whose lane the actor owns": ["Warnings/Saving", "whenAbandoned"],
  } satisfies Record<string, ReadonlyArray<string>>;

  for (const [warning, facts] of Object.entries(WARNINGS))
    it(`CommandLine O5: ${warning} is a warning, named on its own line, and the check exits 0`, async () => {
      const checked = await cli(["check", ...at(project("warnings"))]);

      expect(checked.code).toBe(0);
      expect(lineWith(checked.stdout, facts)).toBeDefined();
    });
});

describe("what is not a warning (CommandLine O5)", () => {
  const linesWith = (stdout: string, facts: ReadonlyArray<string>) =>
    stdout.split("\n").filter((line) => facts.every((fact) => line.includes(fact)));

  it("CommandLine O5: an exit a reachable state takes is not reported; the unreachable one is, once, though two machines place its subroutine", async () => {
    const checked = await cli(["check", ...at(project("warnings"))]);

    expect(linesWith(checked.stdout, ["ExitUnreachable", "Confirmed"])).toEqual([]);
    expect(linesWith(checked.stdout, ["ExitUnreachable"])).toHaveLength(1);
  });

  it("CommandLine O5: a subroutine's exits taken only by its fillings of a placed subroutine's exits are reachable", async () => {
    const checked = await cli(["check", ...at(project("warnings"))]);

    expect(linesWith(checked.stdout, ["Warnings/Ask"])).toEqual([]);
  });

  it("CommandLine O5: a listed cancel warns only on a saved actor that drops it at disposal: once, at the saved machine", async () => {
    const checked = await cli(["check", ...at(project("warnings"))]);
    const cancels = linesWith(checked.stdout, ["CancelOnOwnedLane"]);

    expect(cancels).toHaveLength(1);
    expect(cancels[0]).toContain("LedgerMachine");
    expect(linesWith(checked.stdout, ["Warnings/Keeping"])).toEqual([]);
  });

  it("Operations Q15: among the fixtures only draft's outline is a saved read kept no time", async () => {
    const checked = await cli(["check", ...at(projectRoot)]);
    const saved = linesWith(checked.stdout, ["SavedNeverKept"]);

    expect(saved).toHaveLength(1);
    expect(saved[0]).toContain("Draft/outline");
  });
});

describe("flow graph and flow explain (CommandLine O1; Types R4)", () => {
  it("CommandLine O1: every alternative a fixture's Story took is a graph edge under the same name, and every emit it made", async () => {
    const graph = await cli(["graph", ...at(projectRoot)]);

    const runs = await Promise.all(
      manifests
        .flatMap((m) => {
          const stories = Object.values(m.stories);

          return switchedOn("FLOW_EVERY_STORY_CLI") ? stories : stories.slice(0, 1);
        })
        .map((story) => story.run()),
    );

    const names = runs.flatMap((run) =>
      run.evidence.flatMap((e) =>
        e._tag === "Turn" ? e.parts.flatMap((part) => [part.at, ...part.emits]) : [],
      ),
    );

    expect(graph.code).toBe(0);
    expect(names.length).toBeGreaterThan(0);
    expect([...new Set(names)].filter((name) => !graph.stdout.includes(name))).toEqual([]);
  });

  it("CommandLine O1: explain names a schedule's pause reasons and its armed and disarmed events", async () => {
    const explained = await cli(["explain", "Home/Room", ...at(projectRoot)]);

    expect(explained.code).toBe(0);
    expect(lineWith(explained.stdout, ["poll", "Vacation"])).toBeDefined();
    expect(lineWith(explained.stdout, ["poll", "Saving"])).toBeDefined();
    expect(lineWith(explained.stdout, ["ping", "Away"])).toBeDefined();
  });

  it("CommandLine O1: an unknown machine fails InvalidUsage before loading, exit 2, naming the operand", async () => {
    const explained = await cli(["explain", "Home/Nope", ...at(projectRoot)]);

    expect(explained.code).toBe(2);
    expect(explained.stdout).toBe("");
    expect(explained.stderr).toContain("Home/Nope");
  });
});

describe("the CLI prints Diagnostics, never a Cause (Diagnostics O3, O4; CommandLine O3)", () => {
  it("Diagnostics O3: a defect while listing Stories prints a rendered Diagnostic with no stack, fiber id or thrown message, exit 2", async () => {
    const listed = await cli(["story", "list", ...at(project("dies"))]);

    expect(listed.code).toBe(2);
    expect(listed.stdout).toBe("");
    expect(listed.stderr).toContain("Defect");
    expect(listed.stderr).not.toContain("SECRET-thrown-while-listing");

    expect(LEAKS.filter((leak) => leak.test(listed.stderr))).toEqual([]);
  });

  it("CommandLine O6: a root with no flow.config.ts prints ConfigLoadFailed as a Diagnostic, exit 2", async () => {
    const listed = await cli(["check", ...at(fileURLToPath(new URL(".", import.meta.url)))]);

    expect(listed.code).toBe(2);
    expect(listed.stdout).toBe("");
    expect(listed.stderr).toContain("ConfigLoadFailed");
  });
});

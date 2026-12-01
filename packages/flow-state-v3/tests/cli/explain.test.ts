import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { paletteTold } from "../../fixtures/command-palette/told-app.ts";
import { factsOf, fixtureMachines, lineWith, machinesOf, named } from "./output.ts";
import { cli } from "./run.ts";

// `flow explain` (CommandLine O1): static answers from the compiled graph, with no
// guard evaluated and no Story run: a machine's schedules, emits and reactions; the alternatives a
// state would try for an event, in order, with what decides each; who sends an event; and what a
// code or a check's reason means. Expected lines come from the fixtures' source, by hand, or from
// the definitions; each test asserts the facts a line carries, never its layout.

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const walkRoot = fileURLToPath(new URL("./projects/walk", import.meta.url));

// The palette app grown with its command menu, which the fixture manifest leaves out.
const toldRoot = fileURLToPath(new URL("./projects/told", import.meta.url));
const at = (root: string) => ["--project-root", root];

const lineIndex = (stdout: string, facts: ReadonlyArray<string>) =>
  stdout.split("\n").findIndex((line) => facts.every((fact) => named(line, fact)));

const compiledOf = (id: string) =>
  fixtureMachines.find(({ compiled }) => compiled.id === id)?.compiled;

describe("a machine's facts (CommandLine O1)", () => {
  it("CommandLine O1: explain names a schedule's pause reasons and its armed and disarmed events", async () => {
    const explained = await cli(["explain", "Home/Room", ...at(projectRoot)]);

    expect(explained.code).toBe(0);
    expect(
      lineWith(explained.stdout, ["poll", "Vacation"], ["ping", "boost", "Away"]),
    ).toBeDefined();
    expect(lineWith(explained.stdout, ["poll", "Saving"], ["ping", "boost", "Away"])).toBeDefined();
    expect(
      lineWith(explained.stdout, ["ping", "Away"], ["poll", "Vacation", "Saving"]),
    ).toBeDefined();
    expect(lineWith(explained.stdout, ["boost", "Boost"], ["poll", "ping"])).toBeDefined();
    expect(lineWith(explained.stdout, ["boost", "CancelBoost"], ["poll", "ping"])).toBeDefined();
  });

  it("CommandLine O1: explain names each emit with the place of every alternative that emits it: Auth/Session's SignedOut", async () => {
    const explained = await cli(["explain", "Auth/Session", ...at(projectRoot)]);

    const session = compiledOf("Auth/Session");

    const places = [...(session?.states.values() ?? [])]
      .flatMap((n) => [...n.on.values()].flat())
      .concat([...(session?.root.values() ?? [])].flat())
      .concat((session?.slots ?? []).flatMap((slot) => [...slot.exits.values()].flat()))
      .filter((a) => a.emits.some((e) => e.name === "SignedOut"))
      .map((a) => a.at);

    expect(explained.code).toBe(0);
    expect(places.length > 0).toBe(true);
    expect(
      places.filter(
        (place) =>
          lineWith(
            explained.stdout,
            ["SignedOut", place],
            places.filter((other) => other !== place),
          ) === undefined,
      ),
    ).toEqual([]);
  });

  it("CommandLine O1: explain names each props reaction with the event it sends: Palette/Menu's commands (Listed) and open (Hidden)", async () => {
    const explained = await cli(["explain", "Palette/Menu", ...at(toldRoot)]);

    expect([
      lineWith(explained.stdout, ["commands", "Listed"], ["open", "Hidden"]) !== undefined,
      lineWith(explained.stdout, ["open", "Hidden"], ["commands", "Listed"]) !== undefined,
    ]).toEqual([true, true]);
  });

  it("CommandLine O1: explain names who sends each internal event: Walk/Note's Saved by the save's success, and that no state handles it", async () => {
    const explained = await cli(["explain", "Walk/Note", ...at(walkRoot)]);
    const saved = lineWith(explained.stdout, ["Saved", "save", "success"], ["SaveUnsure"]);

    expect(explained.code).toBe(0);
    expect([saved !== undefined, /unhandled|no state/iu.test(saved ?? "")]).toEqual([true, true]);
  });
});

describe("every line says something about the machine (CommandLine O1)", () => {
  it("CommandLine O1: each line of explain, for very different machines and for a state and event, names a fact of that machine; nothing else is printed", async () => {
    const asked = [
      ["Home/Room"],
      ["Auth/Session"],
      ["Palette/Menu"],
      ["Wizard/Quote"],
      ["Git/Sync"],
      ["Music/Player", "OFF", "Pause"],
    ];

    // The fixed lines of the accepted layout (mockup 05): a section's title, an empty terminal
    // list or rule list, and the footer's divider.
    const LAYOUT = [
      /^(?:schedules|emits|props reactions|internal events and who sends them)$/u,
      /^events raised when another machine's data changes \(context\)$/u,
      /^ {2}╰─ terminals? +none$/u,
      /^ {2}╰─ no invariants, turn rules, or terminals declared$/u,
      /^─+$/u,
    ];

    const extra = [];

    for (const operands of asked) {
      const told = operands[0] === "Palette/Menu";
      const explained = await cli(["explain", ...operands, ...at(told ? toldRoot : projectRoot)]);

      const compiled = told
        ? machinesOf(paletteTold).find((c) => c.id === "Palette/Menu")
        : compiledOf(operands[0] ?? "");

      const facts = compiled === undefined ? [] : factsOf(compiled);

      const lines = explained.stdout
        .split("\n")
        .filter((line) => line.trim() !== "")
        .filter((line) => !LAYOUT.some((layout) => layout.test(line)));

      if (explained.code !== 0 || lines.length === 0)
        extra.push(`${operands.join(" ")}: printed nothing`);

      extra.push(
        ...lines
          .filter((line) => !facts.some((fact) => named(line, fact)))
          .map((line) => `${operands.join(" ")}: ${line}`),
      );
    }

    expect(extra).toEqual([]);
  });
});

describe("what a state does with an event (CommandLine O1)", () => {
  it("CommandLine O1: Music/Household's Next lists its alternatives in order: the first decided by a closure that denies GroupDone, the second by nothing", async () => {
    const explained = await cli(["explain", "Music/Household", "HOME", "Next", ...at(projectRoot)]);
    const first = lineIndex(explained.stdout, ["on.Next[0]"]);
    const second = lineIndex(explained.stdout, ["on.Next[1]"]);

    expect(explained.code).toBe(0);
    expect([first >= 0, second > first]).toEqual([true, true]);
    expect(lineWith(explained.stdout, ["on.Next[0]", "GroupDone"], ["on.Next[1]"])).toBeDefined();
    expect(lineWith(explained.stdout, ["on.Next[1]"], ["guard"])).toBeDefined();
  });

  it("CommandLine O1: a state falls through to its parent's handler: Music/Player in ON.PLAYING takes ON's Pause to ON.PAUSED; OFF does not", async () => {
    const playing = await cli([
      "explain",
      "Music/Player",
      "ON.PLAYING",
      "Pause",
      ...at(projectRoot),
    ]);

    const off = await cli(["explain", "Music/Player", "OFF", "Pause", ...at(projectRoot)]);

    expect([playing.code, off.code]).toEqual([0, 0]);
    expect(lineWith(playing.stdout, ["states.ON.on.Pause[0]", "ON.PAUSED"])).toBeDefined();
    expect(lineWith(off.stdout, ["states.ON.on.Pause[0]", "OFF"])).toBeUndefined();
  });

  it("CommandLine O1: an event a state does not handle is named Unhandled there, with the states that do: Music/Player's Pause in OFF, handled in ON", async () => {
    const explained = await cli(["explain", "Music/Player", "OFF", "Pause", ...at(projectRoot)]);

    expect(explained.code).toBe(0);

    const on = lineWith(explained.stdout, ["Pause", "ON"], ["OFF"]);

    expect(lineWith(explained.stdout, ["Unhandled", "OFF"])).toBeDefined();
    expect([on !== undefined, /unhandled/iu.test(on ?? "")]).toEqual([true, false]);
  });

  it("CommandLine O1: a machine explain omits raises-a-copy-skips by default and still shows raises in graph", async () => {
    const [explained, graphed] = await Promise.all([
      cli(["explain", "Wizard/Quote", ...at(projectRoot)]),
      cli(["graph", "Wizard/Quote", ...at(projectRoot)]),
    ]);

    expect([explained.code, graphed.code]).toEqual([0, 0]);
    expect(explained.stdout).not.toContain("raises a copy skips");
    expect(graphed.stdout).toContain("MAIN_DRIVER");
  });
});

describe("what a code means (CommandLine O1; Diagnostics O2)", () => {
  it("Diagnostics O2: explain InvalidConfiguration lists its reasons, one a line, with their severity: the walk's warnings and the reaction row among them", async () => {
    const explained = await cli(["explain", "InvalidConfiguration", ...at(projectRoot)]);

    // By hand, from the rules check reports: a body rule, a definition rule, an app rule,
    // the walk's three warnings, the reaction row and an existing warning.
    const reasons = [
      ["UnknownField", "error"],
      ["DelayOutOfRange", "error"],
      ["DuplicateMachineId", "error"],
      ["ReactionUnhandled", "error"],
      ["UnhandledEvent", "warning"],
      ["StateUnreachable", "warning"],
      ["EventNeverProduced", "warning"],
      ["SharedTransaction", "warning"],
    ];

    expect(explained.code).toBe(0);
    const names = reasons.map(([reason = ""]) => reason);

    expect(
      reasons.filter(
        (facts) =>
          lineWith(
            explained.stdout,
            facts,
            names.filter((name) => name !== facts[0]),
          ) === undefined,
      ),
    ).toEqual([]);
  });

  it("Diagnostics O2: explain of a check's reason prints its severity and how to comply: SharedTransaction is a warning a config may silence", async () => {
    const explained = await cli(["explain", "SharedTransaction", ...at(projectRoot)]);

    expect(explained.code).toBe(0);
    expect(lineWith(explained.stdout, ["SharedTransaction", "warning"])).toBeDefined();
    expect(explained.stdout).toContain("silence");
  });
});

describe("explain's operands (CommandLine O1)", () => {
  it("CommandLine O1: an unknown machine fails InvalidUsage before loading, exit 2, naming the operand", async () => {
    const explained = await cli(["explain", "Home/Nope", ...at(projectRoot)]);

    expect(explained.code).toBe(2);
    expect(explained.stdout).toBe("");
    expect(explained.stderr).toContain("Home/Nope");
  });

  it("CommandLine O1, O4: recorded evidence is trace's: trace --at prints the run up to a checkpoint and each actor's state there, as explain --trace --at did, and nothing after it", async () => {
    const traced = await cli(["trace", "home/card-usual", "--at", "shown", ...at(projectRoot)]);
    const lines = traced.stdout.split("\n");

    expect(traced.code).toBe(0);
    expect(lineWith(traced.stdout, ["shown"])).toBeDefined();
    expect(lines.some((l) => l.includes("Home/Thermometer/") && named(l, "SHOWN"))).toBe(true);
    expect(lines.filter((line) => named(line, "refreshed") || named(line, "advance"))).toEqual([]);
  });

  it("CommandLine O2: trace --at prints the cut's sections: actors, held by, work with lazy entries, tabs and store, calls; its values digested as the trace's are", async () => {
    const traced = await cli(["trace", "home/card-usual", "--at", "shown", ...at(projectRoot)]);
    const cut = traced.stdout.slice(traced.stdout.indexOf("cut shown"));
    const cutLines = cut.split("\n");

    expect(lineWith(cut, ["cut shown", "step 1", "runtime Open"])).toBeDefined();
    expect(cutLines.some((l) => l.includes("Home/Thermometer/") && named(l, "story"))).toBe(true);
    expect(lineWith(cut, ["lazy entries", "none"])).toBeDefined();
    expect(lineWith(cut, ["tabs", "main: shown, open 1"])).toBeDefined();
    expect(lineWith(cut, ["loads", "main:1 at boot loaded"])).toBeDefined();
    expect(lineWith(cut, ["Sensors.reading", "answered"])).toBeDefined();
    expect(cut).not.toContain("lounge");
  });

  it("CommandLine O1: explain is static, recorded evidence is trace's: --trace is not one of its flags, so it fails, exit 2", async () => {
    const explained = await cli(["explain", "Home/Room", "--trace", "-", ...at(projectRoot)]);

    expect(explained.code).toBe(2);
    expect(explained.stdout).not.toContain("poll");
  });
});

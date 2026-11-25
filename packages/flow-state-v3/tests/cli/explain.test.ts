import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { fixtureMachines } from "./output.ts";
import { cli } from "./run.ts";

// `flow explain` (CommandLine O1): static answers from the compiled graph, with no
// guard evaluated and no Story run: a machine's schedules, emits and reactions; the alternatives a
// state would try for an event, in order, with what decides each; who sends an event; and what a
// code or a check's reason means. Expected lines come from the fixtures' source, by hand, or from
// the definitions; each test asserts the facts a line carries, never its layout.

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const walkRoot = fileURLToPath(new URL("./projects/walk", import.meta.url));
const at = (root: string) => ["--project-root", root];

// The stdout line that names every one of `facts`, or none.
const lineWith = (stdout: string, facts: ReadonlyArray<string>) =>
  stdout.split("\n").find((line) => facts.every((fact) => line.includes(fact)));

const lineIndex = (stdout: string, facts: ReadonlyArray<string>) =>
  stdout.split("\n").findIndex((line) => facts.every((fact) => line.includes(fact)));

describe("a machine's facts (CommandLine O1)", () => {
  it("CommandLine O1: explain names a schedule's pause reasons and its armed and disarmed events", async () => {
    const explained = await cli(["explain", "Home/Room", ...at(projectRoot)]);

    expect(explained.code).toBe(0);
    expect(lineWith(explained.stdout, ["poll", "Vacation"])).toBeDefined();
    expect(lineWith(explained.stdout, ["poll", "Saving"])).toBeDefined();
    expect(lineWith(explained.stdout, ["ping", "Away"])).toBeDefined();
  });

  it("CommandLine O1: explain names each emit with the place of every alternative that emits it: Auth/Session's SignedOut", async () => {
    const explained = await cli(["explain", "Auth/Session", ...at(projectRoot)]);

    const session = fixtureMachines.find(
      ({ compiled }) => compiled.id === "Auth/Session",
    )?.compiled;

    const places = [...(session?.states.values() ?? [])]
      .flatMap((n) => [...n.on.values()].flat())
      .concat([...(session?.root.values() ?? [])].flat())
      .concat((session?.slots ?? []).flatMap((slot) => [...slot.exits.values()].flat()))
      .filter((a) => a.emits.some((e) => e.name === "SignedOut"))
      .map((a) => a.at);

    expect(explained.code).toBe(0);
    expect(places.length > 0).toBe(true);
    expect(
      places.filter((place) => lineWith(explained.stdout, ["SignedOut", place]) === undefined),
    ).toEqual([]);
  });

  it("CommandLine O1: explain names each props reaction with the event it sends: Palette/Menu's commands (Listed) and open (Hidden)", async () => {
    const explained = await cli(["explain", "Palette/Menu", ...at(projectRoot)]);

    expect([
      lineWith(explained.stdout, ["commands", "Listed"]) !== undefined,
      lineWith(explained.stdout, ["open", "Hidden"]) !== undefined,
    ]).toEqual([true, true]);
  });

  it("CommandLine O1: explain names who sends each internal event: Walk/Note's Saved by the save's success, and that no state handles it", async () => {
    const explained = await cli(["explain", "Walk/Note", ...at(walkRoot)]);
    const saved = lineWith(explained.stdout, ["Saved", "save", "success"]);

    expect(explained.code).toBe(0);
    expect([saved !== undefined, /unhandled|no state/iu.test(saved ?? "")]).toEqual([true, true]);
  });
});

describe("what a state does with an event (CommandLine O1)", () => {
  it("CommandLine O1: Music/Household's Next lists its alternatives in order: the first decided by a closure whose deny codes are unseen, the second by nothing", async () => {
    const explained = await cli(["explain", "Music/Household", "HOME", "Next", ...at(projectRoot)]);
    const first = lineIndex(explained.stdout, ["on.Next[0]"]);
    const second = lineIndex(explained.stdout, ["on.Next[1]"]);

    expect(explained.code).toBe(0);
    expect([first >= 0, second > first]).toEqual([true, true]);
    expect(lineWith(explained.stdout, ["on.Next[0]", "unseen"])).toBeDefined();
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
    expect(off.stdout.includes("states.ON.on.Pause[0] ")).toBe(false);
  });

  it("CommandLine O1: an event a state does not handle is named Unhandled there, with the states that do: Music/Player's Pause in OFF, handled in ON", async () => {
    const explained = await cli(["explain", "Music/Player", "OFF", "Pause", ...at(projectRoot)]);

    expect(explained.code).toBe(0);

    const on = explained.stdout
      .split("\n")
      .find((l) => l.includes("Pause") && /\bON\b/u.test(l) && !l.includes("OFF"));

    expect(lineWith(explained.stdout, ["Unhandled", "OFF"])).toBeDefined();
    expect([on !== undefined, /unhandled/iu.test(on ?? "")]).toEqual([true, false]);
  });

  it("CommandLine O1: a raise names each state of the placed fragment that skips it: Wizard/Quote's Licence into MAIN_DRIVER is skipped in CLAIMS", async () => {
    const explained = await cli(["explain", "Wizard/Quote", ...at(projectRoot)]);

    expect(explained.code).toBe(0);
    expect(lineWith(explained.stdout, ["Licence", "MAIN_DRIVER", "CLAIMS"])).toBeDefined();
  });
});

describe("what a code means (CommandLine O1; Diagnostics O2)", () => {
  it("Diagnostics O2: explain InvalidConfiguration lists its reasons with their severity, the walk's warnings and the renamed reaction row among them", async () => {
    const explained = await cli(["explain", "InvalidConfiguration", ...at(projectRoot)]);

    // By hand, from the rules check reports: a body rule, a definition rule, an app rule,
    // the walk's three warnings, the reaction row's new name and an existing warning.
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
    expect(reasons.filter((facts) => lineWith(explained.stdout, facts) === undefined)).toEqual([]);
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

  it("CommandLine O1: explain is static, recorded evidence is trace's: --trace is not one of its flags, so it fails, exit 2", async () => {
    const explained = await cli(["explain", "Home/Room", "--trace", "-", ...at(projectRoot)]);

    expect(explained.code).toBe(2);
    expect(explained.stdout).not.toContain("poll");
  });
});

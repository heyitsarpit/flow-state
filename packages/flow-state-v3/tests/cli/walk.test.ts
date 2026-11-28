import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { entriesOf } from "./output.ts";
import { cli } from "./run.ts";

// The warnings `flow check` derives from one reachability and producer walk over each Compiled
// (CommandLine O5; Types R12): an event something sends that no state handles (`UnhandledEvent`,
// for operation endings and schedule sends), a state no path enters (`StateUnreachable`), and a
// handled internal event nothing sends (`EventNeverProduced`); each beside a near case it must not
// report. And `app()` returns a value as `machine()` does, so an app's own findings print beside
// its machines' (Types R11). Each test asserts the facts a line carries, never its layout.

const project = (name: string) => fileURLToPath(new URL(`./projects/${name}`, import.meta.url));
const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const at = (root: string) => ["--project-root", root];

const linesWith = (stdout: string, facts: ReadonlyArray<string>) =>
  entriesOf(stdout).filter((line) => facts.every((fact) => line.includes(fact)));

describe("UnhandledEvent: something sends it, no state handles it (CommandLine O5)", () => {
  it("CommandLine O5: a save's success no state handles and a schedule's send no state handles each warn, naming the machine and the event; the check exits 0", async () => {
    const checked = await cli(["check", ...at(project("walk"))]);

    expect(checked.code).toBe(0);
    expect([
      linesWith(checked.stdout, ["Walk/Note", "UnhandledEvent", "Saved"]).length,
      linesWith(checked.stdout, ["Walk/Kettle", "UnhandledEvent", "Cooled"]).length,
    ]).toEqual([1, 1]);
  });

  it("CommandLine O5: a handled ending, an event heard only by a schedule's armOn, and a public event no one sends do not warn", async () => {
    const checked = await cli(["check", ...at(project("walk"))]);

    expect([
      linesWith(checked.stdout, ["UnhandledEvent", "SaveUnsure"]),
      linesWith(checked.stdout, ["UnhandledEvent", "Whistle"]),
      linesWith(checked.stdout, ["UnhandledEvent", "Walk/Door"]),
    ]).toEqual([[], [], []]);
    expect(linesWith(checked.stdout, ["UnhandledEvent"])).toHaveLength(2);
  });
});

describe("StateUnreachable: no path enters the state (CommandLine O5)", () => {
  it("CommandLine O5: a compound's child nothing targets warns; its default sibling and states reached by a history or a target do not", async () => {
    const checked = await cli(["check", ...at(project("walk"))]);

    expect(
      linesWith(checked.stdout, ["StateUnreachable"]).map(
        (l) => l.includes("Walk/Toaster") && l.includes("DARK"),
      ),
    ).toEqual([true]);
  });
});

describe("EventNeverProduced: a handled internal event nothing sends (CommandLine O5)", () => {
  it("CommandLine O5: an internal event handled but sent by no ending, schedule, reaction or raise warns; one a schedule sends does not", async () => {
    const checked = await cli(["check", ...at(project("walk"))]);

    expect(
      linesWith(checked.stdout, ["EventNeverProduced"]).map(
        (l) => l.includes("Walk/Cart") && l.includes("Loaded"),
      ),
    ).toEqual([true]);
  });
});

describe("the fixtures hold none of these (CommandLine O5)", () => {
  it("CommandLine O5: every fixture app checks with no UnhandledEvent, StateUnreachable or EventNeverProduced, and exits 0", async () => {
    const checked = await cli(["check", ...at(projectRoot)]);

    expect(checked.code).toBe(0);
    expect(
      ["UnhandledEvent", "StateUnreachable", "EventNeverProduced"].flatMap((reason) =>
        linesWith(checked.stdout, [reason]),
      ),
    ).toEqual([]);
  });
});

describe("app() returns a value (Types R11)", () => {
  it("Types R11: an app with one machine under two keys and two machines with one id loads; check lists both beside a machine's own finding and exits 1", async () => {
    const checked = await cli(["check", ...at(project("twice"))]);

    expect(checked.code).toBe(1);
    expect(checked.stdout + checked.stderr).not.toContain("ConfigLoadFailed");
    expect([
      linesWith(checked.stdout, ["MachineTwice", "again"]).length,
      linesWith(checked.stdout, ["DuplicateMachineId", "chime"]).length,
      linesWith(checked.stdout, ["Twice/Lamp", "UnknownState", "DIM"]).length,
    ]).toEqual([1, 1, 1]);
  });
});

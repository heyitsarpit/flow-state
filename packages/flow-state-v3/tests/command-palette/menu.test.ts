import { Effect, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { onEvidence } from "../../src/host/internals.ts";
import { runtimeSetup } from "../../src/index.ts";
import { AppCommands } from "../../fixtures/command-palette/adapters/commands.ts";
import { command } from "../../fixtures/command-palette/commands.ts";
import { played } from "../rules/played.ts";
import { emitBreaches } from "../rules/emits.ts";
import { Evidence } from "../../src/host/internals.ts";

// The view's own command menu: its commands, auto-highlight, wait and visibility are props.
// Expected results: Changes R6, R8, R20, R21, I16 and its Props paragraph (a props update writes
// only props, at its place in the mailbox; an equal one is silent; its reactions are served first);
// Machines O1, O7, O8; Runtime O3, O4 (createActor and setProps; an explicit undefined returns a
// prop to its default, an absent one keeps its value).

const stories = () => import("../../fixtures/command-palette/stories/told.ts");

const DEFAULTS = { commands: [], autoHighlight: true, clearAfterMs: 1000, open: true };

const local = async () => {
  const { paletteTold } = await import("../../fixtures/command-palette/told-app.ts");
  const { Menu, MenuMachine } = await import("../../fixtures/command-palette/machines/menu.ts");
  const { menuCommands } = await stories();
  const runtime = runtimeSetup({ app: paletteTold, services: AppCommands }).construct();
  Effect.runSync(runtime.ready());
  const evidence: Array<Evidence> = [];
  onEvidence(runtime, (e) => void evidence.push(e));

  return { runtime, Menu, MenuMachine, menuCommands, evidence };
};

describe("a menu's props (Changes R8, R20, I16; Machines O1, O7, O8)", () => {
  it("Machines O1, O8: a menu made with no props shows each prop's default before any use, and chooses nothing", async () => {
    const run = await played((await stories()).menuStories.menuDefaults);

    expect(run.checkpoints.made.props).toEqual(DEFAULTS);
    expect(emitBreaches(run)).toEqual([]);
  });

  it("Runtime O3: createActor overlays the given props on the defaults; the snapshot shows props beside memory", async () => {
    const { runtime, MenuMachine, menuCommands } = await local();

    const menu = runtime.createActor(MenuMachine, {
      input: {},
      props: { commands: menuCommands, open: false },
    });

    expect(Option.map(menu.getSnapshot(), (s) => [s.props, s.memory])).toEqual(
      Option.some([
        { ...DEFAULTS, commands: menuCommands, open: false },
        { query: "", highlighted: null, recent: [] },
      ]),
    );
  });

  it("Changes R8, I16: a props update is published alone, writing no memory, restarting the wait that reads the list, then its reaction is a turn of its own; the same list again is silent", async () => {
    const { runtime, MenuMachine, menuCommands, evidence } = await local();
    const menu = runtime.createActor(MenuMachine, { input: {}, props: { commands: menuCommands } });
    const shorter = [command("cut", "Cut")];

    evidence.length = 0;
    menu.setProps({ commands: shorter });

    const first = evidence.map((e) => {
      if (Evidence.$is("Published")(e)) return `Published ${e.why}`;

      return Evidence.$is("Schedule")(e) ? `Schedule ${e.schedule} ${e.action}` : e._tag;
    });

    const memory = evidence.flatMap((e) => (Evidence.$is("Published")(e) ? [e.memory] : []));
    evidence.length = 0;
    menu.setProps({ commands: [command("cut", "Cut")] });

    expect(first).toEqual([
      "PropsChanged",
      "Schedule clear restart",
      "Published Other",
      "Turn",
      "Published Turn",
    ]);
    expect(memory[0]).toEqual({ query: "", highlighted: null, recent: [] });
    expect(evidence).toEqual([]);
  });

  it("Changes R6, R8, R21: a props update keeps its place in the mailbox, its reaction served before the next mail: queued behind a Move and ahead of an Enter, the Enter reads the new list", async () => {
    const { runtime, Menu, MenuMachine, menuCommands, evidence } = await local();
    const menu = runtime.createActor(MenuMachine, { input: {}, props: { commands: menuCommands } });
    const chose: Array<string> = [];
    let first = true;

    menu.onEmit({ Chose: ({ command: c }) => void chose.push(c) });
    onEvidence(runtime, (e) => {
      if (!first || !Evidence.$is("Turn")(e)) return;
      first = false;
      menu.send(Menu.E.Move({ by: 1 }));
      menu.setProps({ commands: [command("cut", "Cut"), command("paste", "Paste")] });
      menu.send(Menu.E.Enter());
    });
    menu.send(Menu.E.Typed({ text: "" }));

    expect(evidence.flatMap((e) => (Evidence.$is("Turn")(e) ? [e.event] : []))).toEqual([
      "Typed",
      "Move",
      "Listed",
      "Enter",
    ]);
    expect(chose).toEqual(["cut"]);
  });

  it("Runtime O3: setProps merges; an explicit undefined returns that prop to its default; an absent one keeps its value", async () => {
    const { runtime, MenuMachine, menuCommands } = await local();

    const menu = runtime.createActor(MenuMachine, {
      input: {},
      props: { commands: menuCommands, clearAfterMs: 50 },
    });

    menu.setProps({ open: false });
    menu.setProps({ clearAfterMs: undefined });

    expect(Option.map(menu.getSnapshot(), (s) => s.props)).toEqual(
      Option.some({ ...DEFAULTS, commands: menuCommands, open: false }),
    );
  });

  it("Changes Props: a patch that fails a prop's Schema is refused SchemaValidation (PropsRefused) at setProps: no mail, nothing published", async () => {
    const { runtime, MenuMachine, menuCommands, evidence } = await local();
    const { loose } = await import("../../src/test/loose.ts");
    const menu = runtime.createActor(MenuMachine, { input: {}, props: { commands: menuCommands } });

    evidence.length = 0;
    expect(() => menu.setProps(loose({ clearAfterMs: "soon" }))).toThrow(
      expect.objectContaining({
        code: "SchemaValidation",
        diagnostics: [
          expect.objectContaining({
            details: expect.objectContaining({ reason: "PropsRefused" }),
          }),
        ],
      }),
    );
    expect(evidence).toEqual([]);
  });

  it("Changes R20: a props update sent before its menu is disposed in the same slice is served first, first in first served; the last snapshot shows the new props", async () => {
    const { runtime, Menu, MenuMachine, menuCommands } = await local();
    const menu = runtime.createActor(MenuMachine, { input: {}, props: { commands: menuCommands } });
    let first = true;

    onEvidence(runtime, (e) => {
      if (!first || !Evidence.$is("Turn")(e)) return;
      first = false;
      menu.setProps({ commands: [] });
      runtime.disposeActor(menu);
    });
    menu.send(Menu.E.Typed({ text: "c" }));

    expect(Option.map(menu.getSnapshot(), (s) => [s.lifecycle, s.props.commands])).toEqual(
      Option.some(["disposed", []]),
    );
  });

  it("Changes Props: a setProps after its menu was disposed changes nothing: the last snapshot keeps the old props", async () => {
    const { runtime, Menu, MenuMachine, menuCommands } = await local();
    const menu = runtime.createActor(MenuMachine, { input: {}, props: { commands: menuCommands } });
    let first = true;

    onEvidence(runtime, (e) => {
      if (!first || !Evidence.$is("Turn")(e)) return;
      first = false;
      runtime.disposeActor(menu);
      menu.setProps({ commands: [] });
    });
    menu.send(Menu.E.Typed({ text: "c" }));

    expect(Option.map(menu.getSnapshot(), (s) => [s.lifecycle, s.props.commands])).toEqual(
      Option.some(["disposed", menuCommands]),
    );
  });
});

describe("props reactions (Changes Props: each reaction of a changed prop, in declaration order)", () => {
  it("Changes Props: one patch changing both reacting props serves their reactions in declaration order, Listed before Hidden, before any other mail", async () => {
    const { runtime, Menu, MenuMachine, menuCommands, evidence } = await local();
    const menu = runtime.createActor(MenuMachine, { input: {}, props: { commands: menuCommands } });
    let first = true;

    onEvidence(runtime, (e) => {
      if (!first || !Evidence.$is("Turn")(e)) return;
      first = false;
      menu.setProps({ commands: [command("cut", "Cut")], open: false });
      menu.send(Menu.E.Enter());
    });
    menu.send(Menu.E.Typed({ text: "c" }));

    expect(evidence.flatMap((e) => (Evidence.$is("Turn")(e) ? [e.event] : []))).toEqual([
      "Typed",
      "Listed",
      "Hidden",
      "Enter",
    ]);
  });

  it("Changes Props, R7: a reaction whose `when` throws sends no event and is that reaction's issue until it next runs clean; the props still change and the other reaction runs", async () => {
    const { Effect: E, Schema } = await import("effect");
    const { app, definition, machine } = await import("../../src/index.ts");
    const level = Schema.Number.pipe(Schema.withDecodingDefaultKey(E.succeed(0)));

    // A gauge written in plain code whose reaction reads a level it cannot take below zero.
    const Gauge = definition({
      id: "Palette/Gauge",
      states: ["SHOWN"],
      events: {},
      internalEvents: { Low: {}, Moved: {} },
      memory: {},
      props: { low: level, high: level },
    });

    const GaugeMachine = machine(Gauge, ({ S, E: Ev, P }) => ({
      default: S.SHOWN,
      onProps: [
        P.low.change({
          when: (now) => {
            if (now < 0) throw new Error("a level below zero");

            return true;
          },
          event: Ev.Low,
        }),
        P.high.change({ event: Ev.Moved }),
      ],
      on: { Low: {}, Moved: {} },
    }));

    const runtime = runtimeSetup({
      app: app({ id: "gauges", machines: { gauge: GaugeMachine } }),
    }).construct();

    E.runSync(runtime.ready());
    const gauge = runtime.createActor(GaugeMachine, { input: {} });
    const turns: Array<string> = [];

    onEvidence(runtime, (e) => void (Evidence.$is("Turn")(e) ? turns.push(e.event) : undefined));
    gauge.setProps({ low: -1, high: 1 });

    expect(turns).toEqual(["Moved"]);
    expect(Option.map(gauge.getSnapshot(), (s) => [s.props, s.issues.length])).toEqual(
      Option.some([{ low: -1, high: 1 }, 1]),
    );

    gauge.setProps({ low: 2 });

    expect(turns).toEqual(["Moved", "Low"]);
    expect(Option.map(gauge.getSnapshot(), (s) => s.issues.length)).toEqual(Option.some(0));
  });
});

describe("props under load (fixtures.md L5; Changes R8, R20, R21)", () => {
  it("Changes R8, R21: 200 patches sent in a row while the palette's run is held are each served in order, the equal ones silent, and the menu ends on the last list", async () => {
    const { paletteTold, told } = await import("../../fixtures/command-palette/told-app.ts");
    const { Palette } = await import("../../fixtures/command-palette/machines/palette.ts");
    const { Menu, MenuMachine } = await import("../../fixtures/command-palette/machines/menu.ts");
    const { CommandsApi } = await import("../../fixtures/command-palette/services.ts");
    const { commands, configure } = await import("../../fixtures/command-palette/stories/usual.ts");
    const { Layer } = await import("effect");
    // A test double of the commands service whose answer never comes: the run stays held.
    const held = Layer.succeed(CommandsApi, CommandsApi.of({ run: () => Effect.never }));
    const runtime = runtimeSetup({ app: paletteTold, services: held }).construct();
    Effect.runSync(runtime.ready());
    const palette = runtime.ensureActor(told);
    const menu = runtime.createActor(MenuMachine, { input: {}, props: {} });
    const evidence: Array<Evidence> = [];

    const lists = Array.from({ length: 200 }, (_, n) =>
      Array.from({ length: 1 + Math.floor(n / 2) }, (_, k) =>
        command(`c${String(k)}`, `C${String(k)}`),
      ),
    );

    let first = true;

    palette.send(configure(commands));
    palette.send(Palette.E.Run({ key: "calendar" }));
    onEvidence(runtime, (e) => {
      evidence.push(e);

      if (!first || !Evidence.$is("Turn")(e)) return;
      first = false;

      for (const list of lists) menu.setProps({ commands: list });
      menu.send(Menu.E.Enter());
    });
    menu.send(Menu.E.Typed({ text: "" }));

    expect(evidence.filter(Evidence.$is("PropsChanged"))).toHaveLength(100);
    expect(Option.map(menu.getSnapshot(), (s) => s.props.commands.length)).toEqual(
      Option.some(100),
    );
    expect(evidence.flatMap((e) => (Evidence.$is("Turn")(e) ? [e.event] : [])).at(-1)).toBe(
      "Enter",
    );
  });
});

describe("every reader of memory reads the props of the same snapshot (Changes R22; Machines O3)", () => {
  it("guard and emit mapper: typing then Enter chooses Copy and tells its label from the props", async () => {
    const run = await played((await stories()).menuStories.menuUsual);

    expect(emitBreaches(run)).toEqual([]);
    expect(run.checkpoints.chosen.memory).toEqual({
      query: "",
      highlighted: null,
      recent: ["copy"],
    });
  });

  it("onProps and updateMemory: a highlight the new list drops leaves with it; Enter then chooses from the new list. Wrong ending: Copy", async () => {
    const run = await played((await stories()).menuStories.menuShrunk);

    expect(run.checkpoints["on copy"].memory.highlighted).toBe("copy");
    expect(run.checkpoints.shrunk.memory.highlighted).toBe(null);
    expect(run.checkpoints.same.memory).toEqual(run.checkpoints.shrunk.memory);
    expect(run.evidence.filter(Evidence.$is("PropsChanged"))).toHaveLength(1);
    expect(emitBreaches(run)).toEqual([]);
  });

  it("a schedule's delay, restartOn and paused read props: the view's wait, a new list starting it over, a hidden menu holding it", async () => {
    const run = await played((await stories()).menuStories.menuWaits);
    const query = (name: keyof typeof run.checkpoints) => run.checkpoints[name].memory.query;

    expect([
      query("cleared"),
      query("still typed"),
      query("started over"),
      query("hidden"),
    ]).toEqual(["", "c", "c", ""]);
    expect([query("held"), query("shown")]).toEqual(["cu", ""]);
  });

  it("a keyed schedule's keys read props: Cut, dropped by the view, stops flashing at once; Copy fades after its moment", async () => {
    const run = await played((await stories()).menuStories.menuFlash);

    expect(run.checkpoints.flashing.memory.recent).toEqual(["copy", "cut"]);
    expect(run.checkpoints["cut dropped"].schedules.flash).toHaveLength(1);
    expect(run.checkpoints.faded.memory.recent).toEqual(["cut"]);
  });
});

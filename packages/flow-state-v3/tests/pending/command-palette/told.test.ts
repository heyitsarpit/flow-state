import { Effect, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { attachInspector, type Evidence } from "../../../src/host/inspect.ts";
import { runtimeSetup } from "../../../src/index.ts";
import { AppCommands } from "../../../fixtures/command-palette/adapters/commands.ts";
import { played } from "../../rules/played.ts";
import { sweptClean } from "../../fragments.ts";
import { emitBreaches } from "../channels.ts";

// The shared palette tells the page what ran; the view's own menu tells it what was chosen.
// Expected results: Changes R1, R5, R7, R19, I5, I14; Host R3, I4 (deliver once per publication,
// after the screen state, each listener guarded); Runtime O3 (a listener is not a use).

const stories = () => import("../../../fixtures/command-palette/pending/stories.ts");

const grown = async () => {
  const { paletteTold, told } = await import("../../../fixtures/command-palette/pending/app.ts");
  const { Palette } = await import("../../../fixtures/command-palette/pending/palette.ts");
  const { Menu, MenuMachine } = await import("../../../fixtures/command-palette/pending/menu.ts");
  const { menuCommands } = await stories();
  const { commands, configure } =
    await import("../../../fixtures/command-palette/stories/usual.ts");
  // The palette's services as its production Layer, unpersisted: these checks read the host only.
  const runtime = runtimeSetup({ app: paletteTold, services: AppCommands }).construct();
  Effect.runSync(runtime.ready());

  return { runtime, told, Palette, Menu, MenuMachine, menuCommands, commands, configure };
};

describe("the palette tells the page what ran (Changes R19, I5, I14)", () => {
  // Each Story's `emits` steps hold the exact ordered emits since the step before (Testing O1).
  it.fails("Changes R19: Enter on Profile and Run on Calendar each tell once, in turn order; a page, a disabled command and a running one tell nothing", async () => {
    expect(emitBreaches(await played((await stories()).toldStories.toldRan))).toEqual([]);
  });

  it.fails("Changes R19: a run tells when it starts: a failure, a lost answer and a retry tell nothing", async () => {
    expect(emitBreaches(await played((await stories()).toldStories.toldFailed))).toEqual([]);
  });

  it.fails("Changes I14, R5: a reload and the answer that lands after it tell nothing more", async () => {
    expect(emitBreaches(await played((await stories()).toldStories.toldReloaded))).toEqual([]);
  });

  it.fails("Changes R19 (L5): 64 runs in a row under held answers each tell once, in order; the first again while out and the answers landing tell nothing", async () => {
    const run = await played((await stories()).toldStories.toldBurst);

    expect(emitBreaches(run)).toEqual([]);
    expect(run.evidence.filter((e) => e._tag === "Emitted")).toHaveLength(64);
  });

  it.fails("Changes I14: a reload at every step of the palette's and the menu's Stories breaks no run rule and tells nothing more", async () => {
    const { toldStories, menuStories } = await stories();

    await sweptClean([...Object.values(toldStories), ...Object.values(menuStories)]);
  });
});

describe("listeners (Host R3, I4; Runtime O3)", () => {
  it.fails("Host R3: a listener that reads getSnapshot at the emit sees its turn: the menu cleared and the command among the recent ones", async () => {
    const { runtime, Menu, MenuMachine, menuCommands } = await grown();
    const menu = runtime.createActor(MenuMachine, { input: {}, props: { commands: menuCommands } });
    const seen: Array<unknown> = [];

    menu.onEmit({
      Chose: ({ command }) =>
        seen.push(
          Option.map(menu.getSnapshot(), (s) => [command, s.memory.query, s.memory.recent]),
        ),
    });
    menu.send(Menu.E.Typed({ text: "co" }));
    menu.send(Menu.E.Enter());

    expect(seen).toEqual([Option.some(["copy", "", ["copy"]])]);
  });

  it.fails("Host R3, Changes R7: a listener that throws is one report; the next listener still runs, and the thrower stays for the next emit", async () => {
    const { runtime, Menu, MenuMachine, menuCommands } = await grown();
    const menu = runtime.createActor(MenuMachine, { input: {}, props: { commands: menuCommands } });
    const calls: Array<string> = [];

    menu.onEmit({
      Chose: ({ command }) => {
        calls.push(`thrower ${command}`);
        throw new Error("the view's element is gone");
      },
    });
    menu.onEmit({ Chose: ({ command }) => void calls.push(`next ${command}`) });
    menu.send(Menu.E.Typed({ text: "cut" }));
    menu.send(Menu.E.Enter());
    menu.send(Menu.E.Typed({ text: "copy" }));
    menu.send(Menu.E.Enter());

    expect(calls).toEqual(["thrower cut", "next cut", "thrower copy", "next copy"]);
    expect(Option.map(menu.getSnapshot(), (s) => s.memory.recent)).toEqual(
      Option.some(["cut", "copy"]),
    );
  });

  it.fails("Host R3: two listeners hear each emit in listener order and emits in turn order; one that stops hears no more", async () => {
    const { runtime, told, Palette, commands, configure } = await grown();
    const palette = runtime.ensureActor(told);
    const calls: Array<string> = [];

    palette.send(configure(commands));
    const stop = palette.onEmit({ CommandRan: ({ command }) => void calls.push(`a ${command}`) });
    palette.onEmit({ CommandRan: ({ command }) => void calls.push(`b ${command}`) });
    palette.send(Palette.E.Run({ key: "calendar" }));
    stop();
    palette.send(Palette.E.Run({ key: "profile" }));

    expect(calls).toEqual(["a calendar", "b calendar", "b profile"]);
  });

  it.fails("Host R3: a listener added inside a delivery hears nothing of the publication being delivered", async () => {
    const { runtime, told, Palette, commands, configure } = await grown();
    const palette = runtime.ensureActor(told);
    const calls: Array<string> = [];

    palette.send(configure(commands));
    palette.onEmit({
      CommandRan: ({ command }) => {
        calls.push(`first ${command}`);
        palette.onEmit({ CommandRan: ({ command: later }) => void calls.push(`late ${later}`) });
      },
    });
    palette.send(Palette.E.Run({ key: "calendar" }));
    palette.send(Palette.E.Run({ key: "profile" }));

    expect(calls).toEqual(["first calendar", "first profile", "late profile"]);
  });

  it.fails("Changes R1, Host R3: a menu disposed in the slice of its last turn still tells its listeners that turn's emit, at that publication", async () => {
    const { runtime, Menu, MenuMachine, menuCommands } = await grown();
    const menu = runtime.createActor(MenuMachine, { input: {}, props: { commands: menuCommands } });
    const other = runtime.createActor(MenuMachine, {
      input: {},
      props: { commands: menuCommands },
    });
    const calls: Array<string> = [];

    menu.onEmit({ Chose: ({ command }) => void calls.push(command) });
    other.onEmit({
      Chose: () => {
        menu.send(Menu.E.Enter());
        runtime.disposeActor(menu);
      },
    });
    other.send(Menu.E.Enter());

    expect(calls).toEqual(["cut"]);
    expect(Option.map(menu.getSnapshot(), (s) => s.lifecycle)).toEqual(Option.some("disposed"));
  });

  it.fails("Host R3: each local menu's listeners hear only that menu's emits, before and after another is disposed", async () => {
    const { runtime, Menu, MenuMachine, menuCommands } = await grown();
    const first = runtime.createActor(MenuMachine, {
      input: {},
      props: { commands: menuCommands },
    });
    const second = runtime.createActor(MenuMachine, {
      input: {},
      props: { commands: menuCommands },
    });
    const calls: Array<string> = [];

    first.onEmit({ Chose: ({ command }) => void calls.push(`first ${command}`) });
    second.onEmit({ Chose: ({ command }) => void calls.push(`second ${command}`) });
    first.send(Menu.E.Enter());
    runtime.disposeActor(first);
    second.send(Menu.E.Enter());

    expect(calls).toEqual(["first cut", "second cut"]);
  });

  it.fails("Changes R19, W8, I15: an emit whose payload fails its Schema refuses the whole turn: nothing is told and nothing changes", async () => {
    const { app, definition, machine } = await import("../../../src/index.ts");
    const { loose } = await import("../../../src/test/loose.ts");
    const { Schema } = await import("effect");
    // A menu written in plain JavaScript whose mapper returns a number where a string belongs.
    const Broken = definition({
      id: "Palette/BrokenMenu",
      states: ["READY"],
      events: { Enter: {} },
      memory: {},
      emits: { Chose: { command: Schema.String } },
    });
    const BrokenMachine = machine(Broken, ({ S, emits }) => ({
      default: S.READY,
      on: { Enter: { emit: [emits.Chose.from(() => loose({ command: 5 }))] } },
    }));
    const broken = runtimeSetup({
      app: app({ id: "broken", machines: { menu: BrokenMachine } }),
    }).construct();
    Effect.runSync(broken.ready());
    const menu = broken.createActor(BrokenMachine, { input: {} });
    const calls: Array<unknown> = [];
    const evidence: Array<Evidence> = [];

    attachInspector(broken, (e) => void evidence.push(e));
    menu.onEmit({ Chose: (payload) => void calls.push(payload) });
    menu.send(loose({ _tag: "Enter" }));

    expect(calls).toEqual([]);
    expect(evidence.filter((e) => e._tag === "Turn" || e._tag === "Emitted")).toEqual([]);
    expect(evidence.some((e) => e._tag === "Issue")).toBe(true);
  });
});

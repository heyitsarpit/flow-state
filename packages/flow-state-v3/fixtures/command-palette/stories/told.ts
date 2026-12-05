import { samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { command, group } from "../commands.ts";
import { Commands } from "../server/commands.ts";
import { CommandsFake } from "../server/layer.ts";
import { commands, configure } from "./usual.ts";
import { paletteToldSetup, told } from "../told-app.ts";
import { Menu, MenuMachine } from "../machines/menu.ts";
import { Palette } from "../machines/palette.ts";

/**
 * The palette that tells the page what ran, over its port fake, configured with the usual list.
 */
export const toldStory = (id: string) =>
  Story.app(paletteToldSetup, { id, fixtures: [CommandsFake], runRules })
    .ensure(told)
    .send(told, configure(commands));

const ran = (command: string) => ({ name: "CommandRan", payload: { command } }) as const;

/**
 * Enter on Profile and Run on Calendar each tell the page once which command ran, in the order
 * they ran, while both answers are held; opening the theme page, the disabled Calculator and
 * Profile again while it runs tell it nothing.
 */
export const toldRan = toldStory("palette/told-ran")
  .send(told, Palette.E.Typed({ text: "pro" }))
  .world(Commands.run.hold(), Commands.run.hold())
  .send(told, Palette.E.Enter())
  .send(told, Palette.E.Run({ key: "calendar" }))
  .emits(told, [ran("profile"), ran("calendar")])
  .send(told, Palette.E.Run({ key: "theme" }))
  .send(told, Palette.E.Run({ key: "calculator" }))
  .send(told, Palette.E.Run({ key: "profile" }))
  .emits(told, [])
  .world(Commands.run.release(), Commands.run.release())
  .emits(told, [])
  .checkpoint("settled");

/**
 * A run whose answer is held when the page reloads: the reload and the answer that lands after it
 * tell the page nothing more. Wrong ending: the palette tells the page again after the reload,
 * and the page closes a palette the user just opened.
 */
export const toldReloaded = toldStory("palette/told-reloaded")
  .world(Commands.run.hold())
  .send(told, Palette.E.Run({ key: "settings" }))
  .emits(told, [ran("settings")])
  .reload()
  .world(Commands.run.release())
  .emits(told, [])
  .checkpoint("landed");

/**
 * Profile fails and Settings' answer is lost: each tells the page once, when it starts; the
 * failure and the loss tell nothing; Settings run again is a retry, which tells nothing.
 */
export const toldFailed = toldStory("palette/told-failed")
  .world(Commands.fail({ command: "profile", reason: "offline" }))
  .send(told, Palette.E.Run({ key: "profile" }))
  .world(Commands.heal({ command: "profile" }), Commands.run.drop({ at: "response" }))
  .send(told, Palette.E.Run({ key: "settings" }))
  .emits(told, [ran("profile"), ran("settings")])
  .send(told, Palette.E.Run({ key: "settings" }))
  .emits(told, [])
  .checkpoint("retried");

/**
 * How many commands the burst runs, each answer held.
 */
export const BURST = 64;

const burstCommands = Array.from({ length: BURST }, (_, n) => `task-${String(n)}`);

/**
 * A burst of runs faster than their answers: a list of {@link BURST} tasks, every answer held,
 * each run in a row and the first one again while it is still out; each tells the page once, in
 * the order it ran, and the answers that land after tell nothing.
 */
export const toldBurst = burstCommands
  .reduce(
    (story, key) => story.send(told, Palette.E.Run({ key })),
    Story.app(paletteToldSetup, {
      id: "palette/load-told-burst",
      fixtures: [CommandsFake],
      runRules,
    })
      .ensure(told)
      .send(
        told,
        configure([
          group(
            "Tasks",
            burstCommands.map((key) => command(key, key)),
          ),
        ]),
      )
      .world(...burstCommands.map(() => Commands.run.hold())),
  )
  .send(told, Palette.E.Run({ key: "task-0" }))
  .emits(told, burstCommands.map(ran))
  .world(...burstCommands.map(() => Commands.run.release()))
  .emits(told, [])
  .checkpoint("landed");

/**
 * The commands a view gives its menu: three, one disabled.
 */
export const menuCommands = [
  command("cut", "Cut"),
  command("copy", "Copy"),
  command("paste", "Paste", { disabled: true }),
];

/**
 * A view's menu over its three commands.
 */
export const menuStory = (id: string) =>
  Story.machine(MenuMachine, { id, props: { commands: menuCommands }, runRules });

/**
 * The user types "co" and chooses Copy: the menu tells the view once, by value and label, and
 * clears what was typed.
 */
export const menuUsual = menuStory("palette/menu-usual")
  .send(Menu.E.Typed({ text: "co" }))
  .emits([])
  .checkpoint("typed")
  .send(Menu.E.Enter())
  .emits([{ name: "Chose", payload: { command: "copy", label: "Copy" } }])
  .checkpoint("chosen");

/**
 * The user moves the highlight to Copy; the view's list drops Copy, so the highlight leaves with
 * it; the same list again is silent. Wrong ending: Enter after the shrink chooses Copy, a command
 * the view no longer lists.
 */
export const menuShrunk = menuStory("palette/menu-shrunk")
  .send(Menu.E.Move({ by: 1 }))
  .checkpoint("on copy")
  .props({ commands: [command("cut", "Cut"), command("paste", "Paste")] })
  .checkpoint("shrunk")
  .props({ commands: [command("cut", "Cut"), command("paste", "Paste")] })
  .checkpoint("same")
  .send(Menu.E.Enter())
  .emits([{ name: "Chose", payload: { command: "cut", label: "Cut" } }])
  .checkpoint("chosen");

/**
 * Typed text waits the view's second, then clears; a longer wait from the view is the next one's;
 * hiding the menu clears what was typed at once and holds the wait; a new list starts it over.
 */
export const menuWaits = menuStory("palette/menu-waits")
  .send(Menu.E.Typed({ text: "c" }))
  .advance("1 second")
  .checkpoint("cleared")
  .props({ clearAfterMs: 5000 })
  .send(Menu.E.Typed({ text: "c" }))
  .advance("4 seconds")
  .checkpoint("still typed")
  .props({ commands: [command("cut", "Cut")] })
  .advance("4 seconds")
  .checkpoint("started over")
  .props({ open: false })
  .checkpoint("hidden")
  .send(Menu.E.Typed({ text: "cu" }))
  .advance("1 minute")
  .checkpoint("held")
  .props({ open: true })
  .advance("5 seconds")
  .checkpoint("shown")
  .emits([]);

/**
 * Copy, once chosen, flashes for a moment; Cut, chosen and then dropped by the view, stops at
 * once.
 */
export const menuFlash = menuStory("palette/menu-flash")
  .send(Menu.E.Typed({ text: "copy" }))
  .send(Menu.E.Enter())
  .send(Menu.E.Typed({ text: "cut" }))
  .send(Menu.E.Enter())
  .emits([
    { name: "Chose", payload: { command: "copy", label: "Copy" } },
    { name: "Chose", payload: { command: "cut", label: "Cut" } },
  ])
  .checkpoint("flashing")
  .props({ commands: [command("copy", "Copy")] })
  .checkpoint("cut dropped")
  .advance("600 millis")
  .checkpoint("faded");

/**
 * A menu made before the view has its commands shows the defaults and chooses nothing.
 */
export const menuDefaults = Story.machine(MenuMachine, { id: "palette/menu-defaults", runRules })
  .checkpoint("made")
  .send(Menu.E.Enter())
  .send(Menu.E.Move({ by: 1 }))
  .emits([])
  .checkpoint("refused");

/**
 * Every Story of the palette that tells the page, by name.
 */
export const toldStories = { toldRan, toldReloaded, toldFailed, toldBurst };

/**
 * Every Story of the menu, by name.
 */
export const menuStories = { menuUsual, menuShrunk, menuWaits, menuFlash, menuDefaults };

/**
 * What a view does with its command menu, for generated runs: typing, moving, choosing, and the
 * props at their edges (no commands, 200 of them, a clear at once, the longest a timer holds and
 * one past it, the menu hidden and each prop back to its default).
 */
export const menuSamples = samplesOf({
  id: "palette-menu",
  story: menuStory("palette-menu/samples"),
  names: { setup: "MenuMachine", fixtures: [] },
  actors: {},
  servers: {},
  failures: [],
  landedFailures: [],
  controls: [],
  values: {},
  steps: (story) =>
    story
      .send(Menu.E.Typed({ text: "co" }))
      .send(Menu.E.Move({ by: 1 }))
      .send(Menu.E.Move({ by: -1 }))
      .send(Menu.E.Enter())
      .props({ commands: [] })
      .props({
        commands: Array.from({ length: 200 }, (_, n) => command(`c${n}`, `Command ${n}`)),
      })
      .props({ commands: menuCommands })
      .props({ clearAfterMs: 0 })
      .props({ clearAfterMs: 2 ** 31 - 1 })
      .props({ clearAfterMs: 2 ** 31 })
      .props({ clearAfterMs: undefined })
      .props({ open: false })
      .props({ open: true })
      .props({ autoHighlight: false })
      .props({ autoHighlight: undefined }),
});

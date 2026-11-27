import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { check, GuardOutcome, type Snapshot } from "../../../src/index.ts";
import { Menu, MenuMachine } from "../machines/menu.ts";
import { menuCommands } from "../stories/told.ts";

export const isMenuMoveAllowed = (snapshot: Snapshot<typeof Menu>) =>
  GuardOutcome.$is("Allowed")(check(snapshot, Menu.E.Move({ by: 1 })));

export const menuCheckStory = Story.machine(MenuMachine, {
  id: "palette/menu-guard",
  props: { commands: menuCommands },
  runRules,
})
  .checkpoint("beforeTyping")
  .send(Menu.E.Typed({ text: "o" }))
  .send(Menu.E.Move({ by: 1 }))
  .checkpoint("afterMoveSecond")
  .props({ commands: [] })
  .checkpoint("afterPropsShrinkOutOfRange");

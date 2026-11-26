import { Story } from "../../../src/host/testing/index.ts";
import { Menu, MenuMachine } from "../machines/menu.ts";
import { menuCommands } from "../stories/told.ts";

export const menuCheckStory = Story.machine(MenuMachine, {
  id: "palette/menu-guard",
  props: { commands: menuCommands },
})
  .checkpoint("beforeTyping")
  .send(Menu.E.Typed({ text: "o" }))
  .send(Menu.E.Move({ by: 1 }))
  .checkpoint("afterMoveSecond")
  .props({ commands: [] })
  .checkpoint("afterPropsShrinkOutOfRange");

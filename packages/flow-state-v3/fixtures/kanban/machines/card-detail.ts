import { Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";
import { Board } from "./board.ts";

/**
 * A card's detail panel, opened by the view for one card: the columns it may be moved to, read
 * from its board as context, and whether its move menu is open.
 */
export const CardDetail = definition({
  id: "Kanban/CardDetail",
  states: ["CLOSED", "MENU"],
  events: { OpenMenu: {}, CloseMenu: {} },
  memory: { card: Flow.input(Schema.String) },
  context: { columns: Flow.context(Board.M.columns) },
});

/**
 * The panel: the move menu opens and closes; its choices are the board's columns as they are now.
 */
export const CardDetailMachine = machine(CardDetail, ({ S }) => ({
  default: S.CLOSED,
  states: {
    CLOSED: { on: { OpenMenu: S.MENU } },
    MENU: { on: { CloseMenu: S.CLOSED } },
  },
}));

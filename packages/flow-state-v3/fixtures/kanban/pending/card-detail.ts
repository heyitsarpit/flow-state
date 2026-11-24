import { Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";
import { Board } from "../machines/board.ts";
import { CommentBox } from "./comment-box.ts";

/**
 * A card's detail panel, opened by the view for one card: the columns it may be moved to, read
 * from its board as context, whether its move menu is open, and whether its comment box is open.
 */
export const CardDetail = definition({
  id: "Kanban/CardDetail",
  states: ["CLOSED", "MENU"],
  events: {
    OpenMenu: {},
    CloseMenu: {},
    Comment: {},
    Type: { text: Schema.String },
    Save: { close: Schema.Boolean },
    Discard: {},
  },
  memory: {
    card: Flow.input(Schema.String),
    commenting: Flow.initial(Schema.Boolean, false),
  },
  context: { columns: Flow.context(Board.M.columns) },
  traits: { box: CommentBox.resetOn(Schema.NullOr(Schema.String)) },
});

/**
 * The panel: the move menu opens and closes; its choices are the board's columns as they are now.
 * The comment box is placed while the panel is commenting on its card; a save that closes it, or
 * a discard, removes it.
 */
export const CardDetailMachine = machine(CardDetail, ({ S, E }) => ({
  default: S.CLOSED,
  traits: {
    box: {
      input: ({ memory }) => ({ card: memory.card }),
      resetOn: ({ memory }) => (memory.commenting ? memory.card : null),
      callbacks: { onSaved: { updateMemory: () => ({ commenting: false }) } },
    },
  },
  on: {
    Comment: { updateMemory: () => ({ commenting: true }) },
    Type: { raise: [E.box.Type.from(({ event }) => ({ text: event.text }))] },
    Save: { raise: [E.box.Save.from(({ event }) => ({ close: event.close }))] },
    Discard: { updateMemory: () => ({ commenting: false }) },
  },
  states: {
    CLOSED: { on: { OpenMenu: S.MENU } },
    MENU: { on: { CloseMenu: S.CLOSED } },
  },
}));

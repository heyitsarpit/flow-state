import { Effect, Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";
import { MenuAction } from "./menu-action.ts";
import { MenuNav } from "./menu-nav.ts";
import { MoveTo } from "./move-to.ts";

/**
 * A card menu's items that run at once or start work: rename, archive and copy a link.
 */
export const Item = Schema.Literals(["rename", "archive", "copy-link"]);

/**
 * A card's priority, a radio group in the menu.
 */
export const Level = Schema.Literals(["low", "medium", "high"]);

/**
 * The menu a view opens for one card, by its "⋯" buttons or a long press on the card: rename,
 * archive, copy a link, move to another board through a submenu, and the card's priority. The
 * buttons mounted, whether the board is read-only or the menu disabled, and the card's priority
 * are the view's props; the menu tells the view what was chosen, that the card was archived,
 * where the card should move, the priority asked for, and when focus goes back to the button that
 * opened it.
 */
export const CardMenu = definition({
  id: "Kanban/CardMenu",
  states: [
    { CLOSED: ["IDLE", "PRESSING", { SHORTCUT: MenuAction }] },
    {
      OPEN: Flow.state(["MAIN", { RUNNING: MenuAction }, { MOVE: MoveTo }], {
        traits: { nav: MenuNav },
      }),
    },
  ],
  events: {
    Open: { trigger: Schema.String },
    Close: { reason: Schema.Literals(["escape", "outside"]) },
    Highlight: { item: Schema.String },
    Choose: { item: Item },
    Shortcut: { item: Schema.Literals(["archive"]) },
    Move: {},
    Pick: { board: Schema.String },
    Back: {},
    Priority: { level: Level },
    PressDown: { trigger: Schema.String, pointer: Schema.Literals(["touch", "mouse", "pen"]) },
    PressMoved: {},
    PressUp: {},
  },
  internalEvents: { LongPressed: {}, OpenerGone: {} },
  memory: {
    card: Flow.input(Schema.String),
    board: Flow.input(Schema.String),
    workspace: Flow.input(Schema.String),
    opener: Flow.initial(Schema.NullOr(Schema.String), null),
  },
  props: {
    triggers: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
    readOnly: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    disabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    priority: Level.pipe(Schema.withDecodingDefaultKey(Effect.succeed("medium" as const))),
  },
  emits: {
    Chose: { item: Item },
    Archived: { card: Schema.String },
    Moving: { board: Schema.String },
    Prioritized: { level: Level },
    Focus: { trigger: Schema.String },
  },
  schedules: { longPress: {}, orphaned: { key: { trigger: Schema.String } } },
});

/**
 * The card menu: closed, and each submenu and running action placed where its state is.
 */
export const CardMenuMachine = machine(CardMenu, ({ S }) => ({
  default: S.CLOSED,
  states: {
    CLOSED: {
      default: S.CLOSED.IDLE,
      states: {
        IDLE: {},
        PRESSING: {},
        SHORTCUT: {
          input: ({ memory }) => ({ card: memory.card }),
          exits: { Done: S.CLOSED.IDLE, Failed: S.CLOSED.IDLE },
        },
      },
    },
    OPEN: {
      default: S.OPEN.MAIN,
      states: {
        MAIN: {},
        RUNNING: {
          input: ({ memory }) => ({ card: memory.card }),
          exits: { Done: S.CLOSED, Failed: S.OPEN.MAIN },
        },
        MOVE: {
          input: ({ memory }) => ({ workspace: memory.workspace, current: memory.board }),
          exits: { Picked: S.CLOSED, Back: S.OPEN.MAIN },
        },
      },
    },
  },
}));

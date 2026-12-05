import { Effect, Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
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
 * The menu a view opens for one card, by its "⋯" buttons or a long press on the card (whose body
 * the view lists among its buttons, so the menu stays open while it is mounted): rename,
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
    NotArchived: { card: Schema.String, reason: Schema.String },
    Moving: { board: Schema.String },
    Prioritized: { level: Level },
    Focus: { trigger: Schema.String },
  },
  schedules: { longPress: {}, orphaned: { key: { trigger: Schema.String } } },
});

type Memory = typeof CardMenu.Memory.Type;

// Focus goes back to the button that opened the menu.
const focusBack = ({ memory }: { readonly memory: Memory }) => ({ trigger: memory.opener ?? "" });

/**
 * The card menu: opened by one of its buttons, or by a touch or pen held half a second on the
 * card, unless the view disables it; the same button again closes it. Escape closes it with focus
 * back to its button; a click outside, or its button gone from the page for fifty milliseconds,
 * closes it without. Rename and copy link tell the view and close; Archive tells the view and
 * waits, open, for the archive, which closes it when done and otherwise shows its failure on the
 * item and tells the view; Archive's shortcut does the same with the menu closed. "Move to" lists the workspace's
 * boards; picking another tells the view where the card goes and closes. A read-only board refuses
 * Archive, Move to and a pick; a disabled menu does not open, by a button or a long press; another
 * button while it is open is refused; a priority other than the view's asks the view for it.
 */
export const CardMenuMachine = machine(CardMenu, ({ S, E, emits }) => ({
  default: S.CLOSED,
  states: {
    CLOSED: {
      default: S.CLOSED.IDLE,
      states: {
        IDLE: {
          on: {
            Open: {
              target: S.OPEN,
              guard: [({ props }) => !props.disabled || deny("Disabled")],
              updateMemory: ({ event }) => ({ opener: event.trigger }),
            },
            PressDown: {
              target: S.CLOSED.PRESSING,
              guard: [
                ({ props }) => !props.disabled || deny("Disabled"),
                ({ event }) => event.pointer !== "mouse" || deny("Mouse"),
              ],
              updateMemory: ({ event }) => ({ opener: event.trigger }),
            },
            Shortcut: {
              target: S.CLOSED.SHORTCUT,
              guard: [({ props }) => !props.readOnly || deny("ReadOnly")],
              emit: [emits.Chose.from(({ event }) => ({ item: event.item }))],
              raise: [E.SHORTCUT.Go],
            },
          },
        },
        PRESSING: {
          on: {
            LongPressed: [
              { target: S.OPEN, guard: [({ props }) => !props.disabled || deny("Disabled")] },
              S.CLOSED.IDLE,
            ],
            PressMoved: S.CLOSED.IDLE,
            PressUp: S.CLOSED.IDLE,
          },
          schedules: {
            longPress: { schedule: "500 millis", send: E.LongPressed, armOn: [Flow.entry] },
          },
        },
        SHORTCUT: {
          input: ({ memory }) => ({ card: memory.card }),
          exits: {
            Done: {
              target: S.CLOSED.IDLE,
              emit: [emits.Archived.from(({ memory }) => ({ card: memory.card }))],
            },
            Failed: {
              target: S.CLOSED.IDLE,
              emit: [
                emits.NotArchived.from(({ memory, payload }) => ({
                  card: memory.card,
                  reason: payload.reason,
                })),
              ],
            },
          },
        },
      },
    },
    OPEN: {
      default: S.OPEN.MAIN,
      on: {
        Open: [
          {
            target: S.CLOSED,
            guard: [({ memory, event }) => event.trigger === memory.opener || deny("OtherButton")],
          },
        ],
        Close: [
          {
            target: S.CLOSED,
            guard: [({ event }) => event.reason === "escape" || deny("Outside")],
            emit: [emits.Focus.from(focusBack)],
          },
          S.CLOSED,
        ],
        OpenerGone: S.CLOSED,
        Highlight: { raise: [E.nav.Highlight.from(({ event }) => ({ item: event.item }))] },
      },
      schedules: {
        orphaned: {
          keys: ({ memory, props }) =>
            memory.opener !== null && !props.triggers.includes(memory.opener)
              ? [{ trigger: memory.opener }]
              : [],
          schedule: "50 millis",
          send: E.OpenerGone,
        },
      },
      states: {
        MAIN: {
          on: {
            Choose: [
              {
                target: S.CLOSED,
                guard: [({ event }) => event.item !== "archive" || deny("Archive")],
                emit: [
                  emits.Chose.from(({ event }) => ({ item: event.item })),
                  emits.Focus.from(focusBack),
                ],
              },
              {
                target: S.OPEN.RUNNING,
                guard: [({ props }) => !props.readOnly || deny("ReadOnly")],
                emit: [emits.Chose.from(({ event }) => ({ item: event.item }))],
                raise: [E.RUNNING.Go],
              },
            ],
            Move: {
              target: S.OPEN.MOVE,
              guard: [({ props }) => !props.readOnly || deny("ReadOnly")],
            },
            Priority: {
              guard: [({ props, event }) => event.level !== props.priority || deny("AlreadySet")],
              emit: [emits.Prioritized.from(({ event }) => ({ level: event.level }))],
            },
          },
        },
        RUNNING: {
          input: ({ memory }) => ({ card: memory.card }),
          exits: {
            Done: {
              target: S.CLOSED,
              emit: [
                emits.Archived.from(({ memory }) => ({ card: memory.card })),
                emits.Focus.from(focusBack),
              ],
            },
            Failed: {
              target: S.OPEN.MAIN,
              emit: [
                emits.NotArchived.from(({ memory, payload }) => ({
                  card: memory.card,
                  reason: payload.reason,
                })),
              ],
              raise: [
                E.nav.Failed.from(({ payload }) => ({ item: "archive", reason: payload.reason })),
              ],
            },
          },
        },
        MOVE: {
          input: ({ memory }) => ({ workspace: memory.workspace }),
          on: {
            Pick: {
              guard: [
                ({ props }) => !props.readOnly || deny("ReadOnly"),
                ({ event, memory }) => event.board !== memory.board || deny("SameBoard"),
              ],
              raise: [E.MOVE.Pick.from(({ event }) => ({ board: event.board }))],
            },
            Back: { raise: [E.MOVE.Back] },
          },
          exits: {
            Picked: {
              target: S.CLOSED,
              emit: [
                emits.Moving.from(({ payload }) => ({ board: payload.board })),
                emits.Focus.from(focusBack),
              ],
            },
            Back: {
              target: S.OPEN.MAIN,
              raise: [E.nav.Highlight({ item: "move" })],
            },
          },
        },
      },
    },
  },
}));

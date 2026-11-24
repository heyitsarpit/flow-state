import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { Workspace } from "../machines/workspace.ts";
import { Column, Listed } from "./column.ts";
import { FilterBar } from "../machines/filter-bar.ts";
import { Presence } from "../machines/presence.ts";
import { moveCard } from "../operations/writes.ts";

/**
 * A board, named by its id: its columns in order and who else has it open; the member working on
 * it is read as context, and only a signed-in member adds cards. Its board view shows each column, with its cards and their checklists;
 * its table view shows none, and the columns wait as they were until the board view is back.
 */
export const Board = definition({
  id: "Kanban/Board",
  persist: true,
  states: [
    {
      BOARD: Flow.state(
        {},
        {
          traits: {
            filter: FilterBar,
            lanes: Column.each({ of: "columns", by: "id", max: 20 }).resumable(),
          },
        },
      ),
    },
    "TABLE",
  ],
  events: {
    AddColumn: Listed.fields,
    RemoveColumn: { id: Schema.String },
    AddCard: { column: Schema.String, ...Listed.fields },
    RemoveCard: { column: Schema.String, id: Schema.String },
    AddItem: {
      card: Schema.String,
      id: Schema.String,
      text: Schema.String,
      signOff: Schema.Boolean,
    },
    CheckAll: { card: Schema.String },
    Comment: { card: Schema.String, text: Schema.String },
    Filter: { text: Schema.String },
    Seen: { member: Schema.String },
    ShowTable: {},
    ShowBoard: {},
    MoveCard: { card: Schema.String, from: Schema.String, to: Schema.String, title: Schema.String },
  },
  internalEvents: {
    Moved: { card: Schema.String, column: Schema.String },
    MoveRefused: { column: Schema.String },
    MoveUnsure: Flow.uncertain({}),
  },
  memory: {
    board: Flow.input(Schema.String),
    columns: Flow.initial(Schema.Array(Listed), []),
    moving: Flow.initial(
      Schema.Record(
        Schema.String,
        Schema.Struct({ from: Schema.String, to: Schema.String, title: Schema.String }),
      ),
      {},
    ),
    notice: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    moveCard: moveCard.outcomes({
      success: E.Moved.from((v, { input }) => ({ card: input.card, column: v.column })),
      failure: { Locked: E.MoveRefused.from((e) => ({ column: e.column })) },
      unknown: E.MoveUnsure,
    }),
  }),
  traits: { presence: Presence },
  context: { member: Flow.context(Workspace.M.member) },
});

/**
 * The board: columns are added and removed, and "check all" sent, in any view; cards and checklist
 * items reach the columns only in the board view, where a card or item lands in the column or card it
 * names. Switching to the table and back keeps every column as it was. A move goes to the boards
 * service first: the card leaves its column and joins the other once the move is confirmed, its
 * title with it and its checklist left behind; a refused or unsure move leaves it where it was.
 */
export const BoardMachine = machine(Board, ({ S, E, O }) => ({
  default: S.BOARD,
  on: {
    AddColumn: {
      updateMemory: ({ event, memory }) => ({
        columns: [...memory.columns, { id: event.id, title: event.title }],
      }),
    },
    RemoveColumn: {
      updateMemory: ({ event, memory }) => ({
        columns: memory.columns.filter((c) => c.id !== event.id),
      }),
    },
    Seen: { raise: [E.presence.Seen.from(({ event }) => ({ member: event.member }))] },
    CheckAll: { raise: [E.lanes.CheckAll.from(({ event }) => ({ card: event.card }))] },
  },
  states: {
    BOARD: {
      traits: { lanes: { input: ({ item }) => ({ id: item.id, title: item.title }) } },
      on: {
        AddCard: {
          guard: [({ context }) => (context.member ?? "") !== "" || deny("SignedOut")],
          raise: [
            E.lanes.AddCard.from(({ event }) => ({
              column: event.column,
              id: event.id,
              title: event.title,
            })),
          ],
        },
        RemoveCard: {
          raise: [E.lanes.RemoveCard.from(({ event }) => ({ column: event.column, id: event.id }))],
        },
        AddItem: {
          raise: [
            E.lanes.AddItem.from(({ event }) => ({
              card: event.card,
              id: event.id,
              text: event.text,
              signOff: event.signOff,
            })),
          ],
        },
        Comment: {
          raise: [E.lanes.Comment.from(({ event }) => ({ card: event.card, text: event.text }))],
        },
        Filter: { raise: [E.filter.Filter.from(({ event }) => ({ text: event.text }))] },
        ShowTable: S.TABLE,
        MoveCard: {
          updateMemory: ({ event, memory }) => ({
            moving: {
              ...memory.moving,
              [event.card]: { from: event.from, to: event.to, title: event.title },
            },
          }),
          actions: [
            O.moveCard.commit(({ memory, event }) => ({
              board: memory.board,
              card: event.card,
              to: event.to,
            })),
          ],
        },
        Moved: {
          updateMemory: ({ event, memory }) => ({
            moving: Object.fromEntries(
              Object.entries(memory.moving).filter(([c]) => c !== event.card),
            ),
          }),
          raise: [
            E.lanes.RemoveCard.from(({ event, memory }) => ({
              column: memory.moving[event.card]?.from ?? "",
              id: event.card,
            })),
            E.lanes.AddCard.from(({ event, memory }) => ({
              column: event.column,
              id: event.card,
              title: memory.moving[event.card]?.title ?? "",
            })),
          ],
        },
        MoveRefused: {
          updateMemory: ({ event }) => ({ moving: {}, notice: `${event.column} is locked` }),
        },
        MoveUnsure: { updateMemory: () => ({ moving: {}, notice: "not sure the card moved" }) },
      },
    },
    TABLE: { on: { ShowBoard: S.BOARD } },
  },
}));

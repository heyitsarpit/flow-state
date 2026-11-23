import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { Workspace } from "./workspace.ts";
import { Column, Listed } from "./column.ts";
import { FilterBar } from "./filter-bar.ts";
import { Presence } from "./presence.ts";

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
    Filter: { text: Schema.String },
    Seen: { member: Schema.String },
    ShowTable: {},
    ShowBoard: {},
  },
  memory: {
    board: Flow.input(Schema.String),
    columns: Flow.initial(Schema.Array(Listed), []),
  },
  traits: { presence: Presence },
  context: { member: Flow.context(Workspace.M.member) },
});

/**
 * The board: columns are added and removed in any view; cards, checklist items and "check all"
 * reach the columns only in the board view, where a card or item lands in the column or card it
 * names. Switching to the table and back keeps every column as it was.
 */
export const BoardMachine = machine(Board, ({ S, E }) => ({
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
        CheckAll: { raise: [E.lanes.CheckAll.from(({ event }) => ({ card: event.card }))] },
        Filter: { raise: [E.filter.Filter.from(({ event }) => ({ text: event.text }))] },
        ShowTable: S.TABLE,
      },
    },
    TABLE: { on: { ShowBoard: S.BOARD } },
  },
}));

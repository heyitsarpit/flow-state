import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { Workspace } from "./workspace.ts";
import { Column, Listed } from "./column.ts";
import { FilterBar } from "./filter-bar.ts";
import { Presence } from "./presence.ts";
import { KanbanCards } from "../domain/cards-domain.ts";
import { BoardEvent, boardEvents } from "../streams/board-socket.ts";

/**
 * A board, named by its id: its columns in order and who else has it open; the member working on
 * it is read as context, and only a signed-in member adds cards. Its board view shows each column, with its cards and their checklists;
 * its table view shows none, and the columns wait as they were until the board view is back.
 * While the board view is shown it hears the board's events, kept in order beside local moves, and
 * an audit copy of them when asked for.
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
    MoveCard: {
      card: Schema.String,
      from: Schema.String,
      to: Schema.String,
      title: Schema.String,
      position: Schema.Number,
    },
    RetryMove: { card: Schema.String },
    ToggleAudit: {},
  },
  internalEvents: {
    Moved: { card: Schema.String, column: Schema.String },
    MoveRefused: { column: Schema.String },
    MoveConflict: { card: Schema.String },
    MoveUnsure: Flow.uncertain({}),
    RemoteCardMoved: { seq: Schema.Number, cardId: Schema.String, column: Schema.String },
    BoardGap: { kind: Schema.String },
    BoardFeedFailed: { why: Schema.String },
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
    remoteLog: Flow.initial(Schema.Array(BoardEvent), []),
    auditActive: Flow.initial(Schema.Boolean, false),
    auditCount: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    Cards: KanbanCards.outcomes({
      moveCard: {
        success: E.Moved.from((card) => ({ card: card.id, column: card.column })),
        failure: {
          Locked: E.MoveRefused.from((e) => ({ column: e.column })),
          Conflict: E.MoveConflict.from((_, { input }) => ({ card: input.card })),
        },
        unknown: E.MoveUnsure,
      },
    }),
    boardEvents: boardEvents.outcomes({
      fills: "remoteLog",
      value: E.RemoteCardMoved.from((ev) => ev),
      missed: {
        Unproven: E.BoardGap.from(() => ({ kind: "Unproven" })),
        Lost: E.BoardGap.from(() => ({ kind: "Lost" })),
        Reset: E.BoardGap.from(() => ({ kind: "Reset" })),
      },
      failure: {
        BoardSocketLost: E.BoardFeedFailed.from((e) => ({ why: `ws:${String(e.code)}` })),
        Closed: E.BoardFeedFailed.from(() => ({ why: "Closed" })),
        Silent: E.BoardFeedFailed.from(() => ({ why: "Silent" })),
        Flapping: E.BoardFeedFailed.from(() => ({ why: "Flapping" })),
        Defect: E.BoardFeedFailed.from(() => ({ why: "Defect" })),
        Interrupted: E.BoardFeedFailed.from(() => ({ why: "Interrupted" })),
      },
    }),
    auditEvents: boardEvents.outcomes({
      fills: false,
      value: E.RemoteCardMoved.from((ev) => ev),
      missed: {
        Unproven: E.BoardGap.from(() => ({ kind: "audit-Unproven" })),
        Lost: E.BoardGap.from(() => ({ kind: "audit-Lost" })),
        Reset: E.BoardGap.from(() => ({ kind: "audit-Reset" })),
      },
      failure: {
        BoardSocketLost: E.BoardFeedFailed.from((e) => ({ why: `audit:${String(e.code)}` })),
        Closed: E.BoardFeedFailed.from(() => ({ why: "audit-Closed" })),
        Silent: E.BoardFeedFailed.from(() => ({ why: "audit-Silent" })),
        Flapping: E.BoardFeedFailed.from(() => ({ why: "audit-Flapping" })),
        Defect: E.BoardFeedFailed.from(() => ({ why: "audit-Defect" })),
        Interrupted: E.BoardFeedFailed.from(() => ({ why: "audit-Interrupted" })),
      },
    }),
  }),
  traits: { presence: Presence },
  context: { member: Flow.context(Workspace.M.member) },
});

/**
 * The board: columns are added and removed, and "check all" sent, in any view; cards and checklist
 * items reach the columns only in the board view. A move goes to the cards domain, which shows the
 * card in its new column at once; a refused move leaves it where it was, a conflict says it
 * changed meanwhile, and an unsure move can be tried again. The board's events are heard only in
 * the board view, the audit copy only while it is on.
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
    ToggleAudit: { updateMemory: ({ memory }) => ({ auditActive: !memory.auditActive }) },
    RemoteCardMoved: {
      updateMemory: ({ event, memory }) => ({
        remoteLog: [
          ...memory.remoteLog,
          { seq: event.seq, cardId: event.cardId, column: event.column },
        ],
        auditCount: memory.auditActive ? memory.auditCount + 1 : memory.auditCount,
      }),
    },
    BoardGap: { updateMemory: ({ event }) => ({ notice: event.kind }) },
    BoardFeedFailed: { updateMemory: ({ event }) => ({ notice: event.why }) },
    RetryMove: {
      actions: [
        O.Cards.moveCard.retry(({ memory, event }) => ({ board: memory.board, card: event.card })),
      ],
    },
  },
  states: {
    BOARD: {
      traits: { lanes: { input: ({ item }) => ({ id: item.id, title: item.title }) } },
      activities: [
        O.boardEvents.subscribe(({ memory }) => ({ board: memory.board })),
        O.auditEvents.subscribe(({ memory }) => ({ board: memory.board }), {
          when: ({ memory }) => memory.auditActive,
        }),
      ],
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
            O.Cards.moveCard.commit(({ memory, event }) => ({
              board: memory.board,
              card: event.card,
              to: event.to,
              position: event.position,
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
        MoveConflict: {
          updateMemory: ({ event }) => ({ moving: {}, notice: `${event.card} changed meanwhile` }),
        },
        MoveUnsure: { updateMemory: () => ({ moving: {}, notice: "not sure the card moved" }) },
      },
    },
    TABLE: { on: { ShowBoard: S.BOARD } },
  },
}));

import { Effect, Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import {
  actorRef,
  and,
  app,
  definition,
  deny,
  domain,
  eq,
  Flow,
  listen,
  machine,
  Outcome,
  read,
  resource,
  runtimeSetup,
  serverMatches,
  transaction,
  write,
} from "../../../src/index.ts";
import { kanbanApp, workspace } from "../app.ts";
import { BoardsLive } from "../adapters/boards.ts";
import { Column, Listed } from "../machines/column.ts";
import { FilterBar } from "../machines/filter-bar.ts";
import { Presence } from "../machines/presence.ts";
import { Workspace } from "../machines/workspace.ts";
import { BoardSocketLive, boardEvents } from "../streams/board-events.ts";
import { Card, cardOrder, CardPage, PageAt } from "./card.ts";
import { CardsLive } from "./cards-adapter.ts";
import { CardsApi } from "./cards-services.ts";

/**
 * One card, fresh for 30 seconds and kept five minutes once no view reads it.
 */
export const cardById = resource({
  id: "Kanban/cardById",
  input: { id: Schema.String },
  output: Card.Record,
  key: ["id"],
  services: [CardsApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => CardsApi.use((api) => api.get(input)),
});

/**
 * A column's cards, one page per cursor.
 */
export const columnCards = resource({
  id: "Kanban/cards",
  input: PageAt.fields,
  output: CardPage,
  key: ["board", "column", "cursor"],
  services: [CardsApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => CardsApi.use((api) => api.list(input)),
});

/**
 * How many cards a column holds, as the server counts them.
 */
export const columnCount = resource({
  id: "Kanban/columnCount",
  input: { board: Schema.String, column: Schema.String },
  output: Schema.Struct({ count: Schema.Number }),
  key: ["board", "column"],
  services: [CardsApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => CardsApi.use((api) => api.count(input)),
});

/**
 * A board's cards matching a search text, ranked by the server.
 */
export const searchCards = resource({
  id: "Kanban/searchCards",
  input: { board: Schema.String, text: Schema.String },
  output: Schema.Array(Card.Record),
  key: ["board", "text"],
  services: [CardsApi],
  staleTime: "10 seconds",
  gcTime: 0,
  lookup: (input) => CardsApi.use((api) => api.search(input)),
});

/**
 * Moves a card to a column and position; a newer move of the same card replaces one still queued.
 * The server refuses a move sent over a revision it has passed. A lost answer is unknown.
 */
export const moveCard = transaction({
  id: "Kanban/moveCard",
  input: {
    board: Schema.String,
    card: Schema.String,
    to: Schema.String,
    position: Schema.Number,
  },
  output: Card.Record,
  key: ["board", "card"],
  concurrency: "latest",
  guarded: true,
  services: [CardsApi],
  commit: (input, { attempt, basedOn }) =>
    CardsApi.use((api) => api.move(input, { idempotencyKey: attempt.id, ifMatch: basedOn })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

/**
 * Deletes a card; a second delete while the first is out is refused. A lost answer is unknown.
 */
export const deleteCard = transaction({
  id: "Kanban/deleteCard",
  input: { card: Schema.String },
  output: Schema.Struct({ revision: Schema.Number }),
  key: ["card"],
  concurrency: "reject",
  guarded: true,
  services: [CardsApi],
  commit: (input, { attempt, basedOn }) =>
    CardsApi.use((api) => api.remove(input, { idempotencyKey: attempt.id, ifMatch: basedOn })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

/**
 * What the board's operations mean for its cards: one card by id (gone once deleted), a column's
 * pages in board order, a column's count, a ranked search, a move and a delete predicted on the
 * card, and the board's events applied to the cards they name.
 */
export const KanbanCards = domain("Kanban", {
  card: read(cardById)
    .one(Card)
    .byKey(({ input }) => ({ id: input.id }))
    .gone("NotFound"),
  cards: read(columnCards)
    .list(Card, ({ output }) => output.cards)
    .where(({ record, input }) =>
      and(eq(record.board, input.board), eq(record.column, input.column)),
    )
    .orderBy(cardOrder)
    .pagedBy("cursor", ({ output }) => output.nextCursor),
  count: read(columnCount)
    .derivedFrom(Card, ["board", "column"])
    .where(({ record, input }) =>
      and(eq(record.board, input.board), eq(record.column, input.column)),
    ),
  search: read(searchCards)
    .list(Card, ({ output }) => output)
    .where(({ record, input }) => and(eq(record.board, input.board), serverMatches(input.text)))
    .unaffectedBy(["position"]),
  moveCard: write(moveCard)
    .one(Card)
    .predicts(({ input }) =>
      Card.patch({ id: input.card }, { column: input.to, position: input.position }),
    ),
  deleteCard: write(deleteCard)
    .predicts(({ input }) => Card.delete({ id: input.card }))
    .confirms(({ input, output }) => Card.delete({ id: input.card }, { version: output.revision })),
  boardEvents: listen(boardEvents)
    .as([Card], (event) =>
      Card.delta({ id: event.cardId }, { column: event.column, revision: event.seq }),
    )
    .covers(({ record, input }) => eq(record.board, input.board)),
});

/**
 * The board, as before, with its move going through the cards domain: the move is predicted on the
 * card at once and confirmed, refused or left unsure by the server.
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
  },
  internalEvents: {
    Moved: { card: Schema.String, column: Schema.String },
    MoveRefused: { column: Schema.String },
    MoveConflict: { card: Schema.String },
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
  }),
  traits: { presence: Presence },
  context: { member: Flow.context(Workspace.M.member) },
});

/**
 * The board as before; a move goes to the cards domain, which shows the card in its new column at
 * once, and an unsure move can be tried again.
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
    RetryMove: {
      actions: [
        O.Cards.moveCard.retry(({ memory, event }) => ({ board: memory.board, card: event.card })),
      ],
    },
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

/**
 * One column of one board as a list view: its cards page by page from the cards domain, its count,
 * the board's events kept in the cards, a card opened, and a card deleted.
 */
export const ColumnCards = definition({
  id: "Kanban/ColumnCards",
  states: ["SHOWN"],
  events: {
    LoadMore: {},
    Search: { text: Schema.String },
    Open: { card: Schema.String },
    Delete: { card: Schema.String },
    RetryDelete: { card: Schema.String },
    Leave: { card: Schema.String },
  },
  internalEvents: {
    Opened: { title: Schema.String },
    Missing: { card: Schema.String },
    Deleted: { card: Schema.String },
    DeleteRefused: { card: Schema.String },
    DeleteUnsure: Flow.uncertain({ card: Schema.String }),
  },
  memory: {
    board: Flow.input(Schema.String),
    column: Flow.input(Schema.String),
    text: Flow.initial(Schema.String, ""),
    opened: Flow.initial(Schema.String, ""),
    notice: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    Cards: KanbanCards.outcomes({
      card: {
        value: E.Opened.from((card) => ({ title: card.title })),
        failure: { NotFound: E.Missing.from((e) => ({ card: e.id })), NoResponse: Flow.ignore },
      },
      deleteCard: {
        success: E.Deleted.from((_, { input }) => ({ card: input.card })),
        failure: { Conflict: E.DeleteRefused.from((_, { input }) => ({ card: input.card })) },
        unknown: E.DeleteUnsure.from((_, { input }) => ({ card: input.card })),
      },
    }),
  }),
  context: { member: Flow.context(Workspace.M.member) },
});

/**
 * The column view: while shown it reads its first page, its count, a search when one is typed, and
 * the board's events; more pages load on demand; a card opened reads that card; a delete hides the
 * card at once; an unsure delete can be tried again or left.
 */
export const ColumnCardsMachine = machine(ColumnCards, ({ S, O }) => ({
  default: S.SHOWN,
  states: {
    SHOWN: {
      activities: [
        O.Cards.cards.subscribe(({ memory }) => ({
          board: memory.board,
          column: memory.column,
          cursor: null,
        })),
        O.Cards.count.subscribe(({ memory }) => ({ board: memory.board, column: memory.column })),
        O.Cards.search.subscribe(({ memory }) => ({ board: memory.board, text: memory.text }), {
          when: ({ memory }) => memory.text !== "",
        }),
        O.Cards.boardEvents.subscribe(({ memory }) => ({ board: memory.board })),
      ],
    },
  },
  on: {
    LoadMore: {
      actions: [
        O.Cards.cards.more(({ memory }) => ({ board: memory.board, column: memory.column })),
      ],
    },
    Search: { updateMemory: ({ event }) => ({ text: event.text }) },
    Open: { actions: [O.Cards.card.lookup(({ event }) => ({ id: event.card }))] },
    Delete: { actions: [O.Cards.deleteCard.commit(({ event }) => ({ card: event.card }))] },
    RetryDelete: { actions: [O.Cards.deleteCard.retry(({ event }) => ({ card: event.card }))] },
    Leave: { actions: [O.Cards.deleteCard.cancel(({ event }) => ({ card: event.card }))] },
    Opened: { updateMemory: ({ event }) => ({ opened: event.title }) },
    Missing: { updateMemory: ({ event }) => ({ notice: `${event.card} was deleted` }) },
    Deleted: { updateMemory: ({ event }) => ({ notice: `${event.card} deleted` }) },
    DeleteRefused: { updateMemory: ({ event }) => ({ notice: `${event.card} changed meanwhile` }) },
    DeleteUnsure: {
      updateMemory: ({ event }) => ({ notice: `not sure ${event.card} was deleted` }),
    },
  },
}));

/**
 * A board, named by its id.
 */
export const cardsBoard = (id: string) => actorRef(BoardMachine, { board: id });

/**
 * One column of a board as a list view.
 */
export const columnOf = (board: string, column: string) =>
  actorRef(ColumnCardsMachine, { board, column });

/**
 * The tracker with its cards as a domain: the board's move goes through it, and each column view
 * reads it.
 */
export const kanbanCardsApp = app({
  id: "kanban",
  machines: {
    ...kanbanApp.machines,
    boards: { machine: BoardMachine, context: { member: workspace } },
    columns: { machine: ColumnCardsMachine, context: { member: workspace } },
  },
});

/**
 * The tracker's real setup with the cards domain: the boards and cards services over HTTP, the
 * board events over the shared socket, persisted, each capture written at once.
 */
export const kanbanCardsSetup = runtimeSetup({
  app: kanbanCardsApp,
  services: Layer.mergeAll(
    BoardsLive("https://boards.example"),
    CardsLive("https://cards.example"),
    BoardSocketLive("wss://boards.example/ws"),
    layerIndexedDb(),
  ),
  scope: "kanban",
  persistence: { captureMs: 0 },
});

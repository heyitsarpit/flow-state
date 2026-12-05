import { Schema } from "effect";
import { actorRef, definition, Flow, machine } from "../../../src/index.ts";
import { KanbanCards } from "../domain/cards-domain.ts";
import { Workspace } from "./workspace.ts";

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
 * One column of a board as a list view.
 */
export const columnOf = (board: string, column: string) =>
  actorRef(ColumnCardsMachine, { board, column });

import { Effect, Schema } from "effect";
import {
  and,
  domain,
  eq,
  listen,
  Outcome,
  read,
  resource,
  serverMatches,
  transaction,
  write,
} from "../../../src/index.ts";
import { boardEvents } from "../streams/board-socket.ts";
import { Card, cardOrder, CardPage, PageAt } from "./card.ts";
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

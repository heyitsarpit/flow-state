import { Schema } from "effect";
import { entity } from "../../../src/index.ts";

/**
 * A card as the cards service keeps it: where it is, its title, and the revision the board's event
 * sequence gave its last change.
 */
export const Card = entity({
  id: "Kanban/Card",
  fields: {
    id: Schema.String,
    board: Schema.String,
    column: Schema.String,
    title: Schema.String,
    position: Schema.Number,
    revision: Schema.Number,
  },
  primaryKey: "id",
  version: "revision",
});

/**
 * A column's cards in the order the board shows them: by position, then by id.
 */
export const cardOrder = Card.order((card, { asc }) => [asc(card.position), asc(card.id)]);

/**
 * One page of a column's cards and the cursor of the next page, none after the last.
 */
export const CardPage = Schema.Struct({
  cards: Schema.Array(Card.Record),
  nextCursor: Schema.NullOr(Schema.String),
});

/**
 * Where a page starts: a board's column and the cursor the previous page gave, none for the first.
 */
export const PageAt = Schema.Struct({
  board: Schema.String,
  column: Schema.String,
  cursor: Schema.NullOr(Schema.String),
});

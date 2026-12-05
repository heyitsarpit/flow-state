import { Effect, Exit, Layer, Option, Schema } from "effect";
import { Fake } from "../../../src/host/testing/index.ts";
import { Locked, NoResponse } from "../services.ts";
import { Card, CardPage, PageAt } from "./card.ts";
import { CardGone, CardsApi, Conflict } from "./cards-services.ts";

const CardsTruth = Schema.Struct({
  cards: Schema.Record(Schema.String, Card.Record),
  seq: Schema.Number,
  locked: Schema.Array(Schema.String),
});

type CardsTruth = typeof CardsTruth.Type;

// A column's cards in board order: by position, then by id.
const inColumn = (truth: CardsTruth, board: string, column: string) =>
  Object.values(truth.cards)
    .filter((c) => c.board === board && c.column === column)
    .toSorted((a, b) => a.position - b.position || Number(a.id > b.id) - Number(a.id < b.id));

// The truth after one change to a card: the board's sequence moves on and the card takes it.
const changed = (truth: CardsTruth, card: typeof Card.Record.Type) => ({
  ...truth,
  seq: truth.seq + 1,
  cards: { ...truth.cards, [card.id]: { ...card, revision: truth.seq + 1 } },
});

const without = (truth: CardsTruth, id: string) => ({
  ...truth,
  seq: truth.seq + 1,
  cards: Object.fromEntries(Object.entries(truth.cards).filter(([k]) => k !== id)),
});

const PAGE = 50;

/**
 * The cards server: every card with its revision, the board's event sequence, and the locked
 * columns. Another member's move, rename or delete is a control.
 */
export const Cards = Fake.server("Cards", {
  truth: CardsTruth,
  // The roadmap's own cards, as the server holds them before any Story seeds more.
  initial: {
    cards: {
      c1: {
        id: "c1",
        board: "roadmap",
        column: "todo",
        title: "Write the spec",
        position: 0,
        revision: 1,
      },
      c2: {
        id: "c2",
        board: "roadmap",
        column: "todo",
        title: "Pick a name",
        position: 1,
        revision: 2,
      },
      c3: {
        id: "c3",
        board: "roadmap",
        column: "doing",
        title: "Fix the build",
        position: 0,
        revision: 3,
      },
    },
    seq: 0,
    locked: [],
  },
  endpoints: {
    list: Fake.call({
      request: PageAt.fields,
      success: CardPage,
      failure: Schema.Never,
      handle: (truth: CardsTruth, { board, column, cursor }) => {
        const all = inColumn(truth, board, column);
        const from = cursor === null ? 0 : Number(cursor);
        const next = from + PAGE < all.length ? String(from + PAGE) : null;

        return {
          truth,
          exit: Exit.succeed({ cards: all.slice(from, from + PAGE), nextCursor: next }),
        };
      },
    }),
    get: Fake.call({
      request: { id: Schema.String },
      success: Card.Record,
      failure: CardGone,
      handle: (truth: CardsTruth, { id }) => {
        const card = truth.cards[id];

        return {
          truth,
          exit: card === undefined ? Exit.fail(new CardGone({ id })) : Exit.succeed(card),
        };
      },
    }),
    count: Fake.call({
      request: { board: Schema.String, column: Schema.String },
      success: Schema.Struct({ count: Schema.Number }),
      failure: Schema.Never,
      handle: (truth: CardsTruth, { board, column }) => ({
        truth,
        exit: Exit.succeed({ count: inColumn(truth, board, column).length }),
      }),
    }),
    search: Fake.call({
      request: { board: Schema.String, text: Schema.String },
      success: Schema.Array(Card.Record),
      failure: Schema.Never,
      handle: (truth: CardsTruth, { board, text }) => ({
        truth,
        exit: Exit.succeed(
          Object.values(truth.cards)
            .filter((c) => c.board === board && c.title.includes(text))
            .toSorted((a, b) => b.revision - a.revision),
        ),
      }),
    }),
    move: Fake.call({
      idempotencyKey: "key",
      request: {
        board: Schema.String,
        card: Schema.String,
        to: Schema.String,
        position: Schema.Number,
        ifMatch: Schema.NullOr(Schema.Number),
        key: Schema.String,
      },
      success: Card.Record,
      failure: Schema.Union([Locked, Conflict]),
      handle: (truth: CardsTruth, { card, to, position, ifMatch }) => {
        const held = truth.cards[card];

        if (held === undefined)
          return { truth, exit: Exit.fail(new Conflict({ revision: truth.seq })) };

        if (truth.locked.includes(to))
          return { truth, exit: Exit.fail(new Locked({ column: to })) };

        if (ifMatch !== null && ifMatch !== held.revision)
          return { truth, exit: Exit.fail(new Conflict({ revision: held.revision })) };

        const next = changed(truth, { ...held, column: to, position });

        return { truth: next, exit: Exit.succeed(next.cards[card] ?? held) };
      },
    }),
    remove: Fake.call({
      idempotencyKey: "key",
      request: { card: Schema.String, ifMatch: Schema.NullOr(Schema.Number), key: Schema.String },
      success: Schema.Struct({ revision: Schema.Number }),
      failure: Conflict,
      handle: (truth: CardsTruth, { card, ifMatch }) => {
        const held = truth.cards[card];

        if (held === undefined || (ifMatch !== null && ifMatch !== held.revision))
          return {
            truth,
            exit: Exit.fail(new Conflict({ revision: held?.revision ?? truth.seq })),
          };

        const next = without(truth, card);

        return { truth: next, exit: Exit.succeed({ revision: next.seq }) };
      },
    }),
  },
  controls: {
    seed: Fake.control(
      { board: Schema.String, column: Schema.String, count: Schema.Number },
      (truth: CardsTruth, { board, column, count }) =>
        Array.from({ length: count }, (_, i) => i).reduce(
          (t, i) =>
            changed(t, {
              id: `${board}-${column}-${String(i)}`,
              board,
              column,
              title: `Card ${String(i)}`,
              position: i,
              revision: 0,
            }),
          truth,
        ),
    ),
    moveBy: Fake.control(
      { card: Schema.String, to: Schema.String, position: Schema.Number },
      (truth: CardsTruth, { card, to, position }) => {
        const held = truth.cards[card];

        return held === undefined ? truth : changed(truth, { ...held, column: to, position });
      },
    ),
    renameBy: Fake.control(
      { card: Schema.String, title: Schema.String },
      (truth: CardsTruth, { card, title }) => {
        const held = truth.cards[card];

        return held === undefined ? truth : changed(truth, { ...held, title });
      },
    ),
    removeBy: Fake.control({ card: Schema.String }, (truth: CardsTruth, { card }) =>
      without(truth, card),
    ),
    truncate: Fake.control(
      { board: Schema.String, column: Schema.String, keep: Schema.Number },
      (truth: CardsTruth, { board, column, keep }) =>
        inColumn(truth, board, column)
          .slice(keep)
          .reduce((t, card) => without(t, card.id), truth),
    ),
    lock: Fake.control({ column: Schema.String }, (truth: CardsTruth, { column }) => ({
      ...truth,
      locked: [...truth.locked, column],
    })),
  },
  lost: () => new NoResponse(),
});

/**
 * The cards port over its fake: a move and a delete carry the revision they expect, none for a card
 * the store has not seen.
 */
export const CardsFake = Layer.effect(
  CardsApi,
  Effect.map(Cards, (cards) =>
    CardsApi.of({
      list: (input) => cards.list(input),
      get: (input) => cards.get(input),
      count: (input) => cards.count(input),
      search: (input) => cards.search(input),
      move: (input, { idempotencyKey, ifMatch }) =>
        cards.move({ ...input, key: idempotencyKey, ifMatch: Option.getOrNull(ifMatch) }),
      remove: (input, { idempotencyKey, ifMatch }) =>
        cards.remove({ ...input, key: idempotencyKey, ifMatch: Option.getOrNull(ifMatch) }),
    }),
  ),
);

import { Schema } from "effect";
import { deny, Flow, trait } from "../../../src/index.ts";
import { Card } from "./card.ts";

/**
 * A column or a card as its host lists it: its id and title.
 */
export const Listed = Schema.Struct({ id: Schema.String, title: Schema.String });

/**
 * One column of a board: its title and its cards, each card placed once. A card added to or
 * removed from this column changes its list; checklist work is passed on to its cards.
 */
export const Column = trait(
  {
    id: "Kanban/Column",
    hostEvents: {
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
    },
    memory: {
      id: Flow.input(Schema.String),
      title: Flow.input(Schema.String),
      cards: Flow.initial(Schema.Array(Listed), []),
    },
    traits: { stack: Card.each({ of: "cards", by: "id", max: 500 }) },
  },
  ({ E }) => ({
    traits: { stack: { input: ({ item }) => ({ id: item.id, title: item.title }) } },
    on: {
      AddCard: [
        {
          guard: [({ event, memory }) => event.column === memory.id || deny("OtherColumn")],
          updateMemory: ({ event, memory }) => ({
            cards: [...memory.cards, { id: event.id, title: event.title }],
          }),
        },
        {},
      ],
      RemoveCard: [
        {
          guard: [({ event, memory }) => event.column === memory.id || deny("OtherColumn")],
          updateMemory: ({ event, memory }) => ({
            cards: memory.cards.filter((c) => c.id !== event.id),
          }),
        },
        {},
      ],
      AddItem: {
        raise: [
          E.stack.AddItem.from(({ event }) => ({
            card: event.card,
            id: event.id,
            text: event.text,
            signOff: event.signOff,
          })),
        ],
      },
      CheckAll: { raise: [E.stack.CheckAll.from(({ event }) => ({ card: event.card }))] },
      Comment: {
        raise: [E.stack.Comment.from(({ event }) => ({ card: event.card, text: event.text }))],
      },
    },
  }),
);

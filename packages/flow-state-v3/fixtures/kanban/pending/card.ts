import { Schema } from "effect";
import { deny, Flow, trait } from "../../../src/index.ts";
import { ChecklistItem } from "./checklist-item.ts";

const Item = Schema.Struct({ id: Schema.String, text: Schema.String, signOff: Schema.Boolean });

/**
 * One card of a column: its title and its checklist, each item placed once. An item added for this
 * card joins its list; "check all" for this card checks every item; anything for another card
 * passes it by.
 */
export const Card = trait(
  {
    id: "Kanban/Card",
    hostEvents: {
      AddItem: { card: Schema.String, ...Item.fields },
      CheckAll: { card: Schema.String },
    },
    memory: {
      id: Flow.input(Schema.String),
      title: Flow.input(Schema.String),
      items: Flow.initial(Schema.Array(Item), []),
    },
    traits: { checklist: ChecklistItem.each({ of: "items", by: "id", max: 50 }) },
  },
  ({ E }) => ({
    traits: {
      checklist: {
        input: ({ item }) => ({ id: item.id, text: item.text, signOff: item.signOff }),
      },
    },
    on: {
      AddItem: [
        {
          guard: [({ event, memory }) => event.card === memory.id || deny("OtherCard")],
          updateMemory: ({ event, memory }) => ({
            items: [...memory.items, { id: event.id, text: event.text, signOff: event.signOff }],
          }),
        },
        {},
      ],
      CheckAll: [
        {
          guard: [({ event, memory }) => event.card === memory.id || deny("OtherCard")],
          raise: [E.checklist.Check],
        },
        {},
      ],
    },
  }),
);

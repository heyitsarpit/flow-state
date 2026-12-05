import { Schema } from "effect";
import { deny, Flow, trait } from "../../../src/index.ts";
import { ChecklistItem } from "./checklist-item.ts";
import { addComment } from "../operations/writes.ts";

const Item = Schema.Struct({ id: Schema.String, text: Schema.String, signOff: Schema.Boolean });

/**
 * One card of a column: its title and its checklist, each item placed once. An item added for this
 * card joins its list; "check all" for this card checks every item; a comment for this card is
 * posted, and kept going whatever becomes of the card, since someone wrote it; anything for another
 * card passes it by.
 */
export const Card = trait(
  {
    id: "Kanban/Card",
    hostEvents: {
      AddItem: { card: Schema.String, ...Item.fields },
      CheckAll: { card: Schema.String },
      Comment: { card: Schema.String, text: Schema.String },
    },
    internalEvents: { Commented: {}, CommentUnsure: Flow.uncertain({}) },
    memory: {
      id: Flow.input(Schema.String),
      title: Flow.input(Schema.String),
      items: Flow.initial(Schema.Array(Item), []),
      comments: Flow.initial(Schema.Number, 0),
    },
    operations: ({ E }) => ({
      addComment: addComment.outcomes({
        success: E.Commented,
        failure: {},
        unknown: E.CommentUnsure,
      }),
    }),
    traits: { checklist: ChecklistItem.each({ of: "items", by: "id", max: 50 }) },
  },
  ({ E, O }) => ({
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
      Comment: [
        {
          guard: [({ event, memory }) => event.card === memory.id || deny("OtherCard")],
          actions: [
            O.addComment.commit(({ event, memory }) => ({ card: memory.id, text: event.text })),
          ],
        },
        {},
      ],
      Commented: { updateMemory: ({ memory }) => ({ comments: memory.comments + 1 }) },
      CommentUnsure: { actions: [O.addComment.cancel] },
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

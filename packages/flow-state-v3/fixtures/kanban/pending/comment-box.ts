import { Schema } from "effect";
import { deny, Flow, trait } from "../../../src/index.ts";
import { addComment } from "../operations/writes.ts";

/**
 * A card's comment box, open on the card's panel: the text typed and how many of its comments
 * were posted. Save posts the text and, unless asked to stay open, tells the panel to close it in
 * the same turn; the comment just posted still goes out. A box closed while earlier comments are
 * still out releases them, since the panel was closed on them: one still waiting its turn is
 * never sent.
 */
export const CommentBox = trait(
  {
    id: "Kanban/CommentBox",
    hostEvents: { Type: { text: Schema.String }, Save: { close: Schema.Boolean } },
    internalEvents: { Posted: {}, Unsure: Flow.uncertain({}) },
    callbacks: { onSaved: Flow.callback({}) },
    memory: {
      card: Flow.input(Schema.String),
      text: Flow.initial(Schema.String, ""),
      posted: Flow.initial(Schema.Number, 0),
    },
    operations: ({ E }) => ({
      addComment: addComment.outcomes({ success: E.Posted, failure: {}, unknown: E.Unsure }),
    }),
  },
  ({ O, callbacks }) => ({
    on: {
      Type: { updateMemory: ({ event }) => ({ text: event.text }) },
      Save: [
        {
          guard: [({ event }) => event.close || deny("StaysOpen")],
          actions: [
            O.addComment.commit(({ memory }) => ({ card: memory.card, text: memory.text })),
          ],
          notify: [callbacks.onSaved],
        },
        {
          actions: [
            O.addComment.commit(({ memory }) => ({ card: memory.card, text: memory.text })),
          ],
        },
      ],
      Posted: { updateMemory: ({ memory }) => ({ posted: memory.posted + 1 }) },
      Unsure: {},
    },
    whenAbandoned: [O.addComment.cancel],
  }),
);

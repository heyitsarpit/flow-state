import { Schema } from "effect";
import { deny, Flow, trait } from "../../../src/index.ts";
import { addComment } from "../operations/writes.ts";

/**
 * What a comment box shows about its last comment: nothing once posted, a doubt when the board may
 * not have it, and why when it was never sent.
 */
export const commentNotice = {
  posted: "",
  unsure: "not sure it posted",
  notSent: (why: string) => `not sent: ${why}`,
} as const;

/**
 * A card's comment box, open on the card's panel: the text typed, how many of its comments were
 * posted and what it shows about the last. Save posts the text and, unless asked to stay open,
 * tells the panel to close it in the same turn; the comment just posted still goes out. A box closed while earlier comments are
 * still out releases them, since the panel was closed on them: one still waiting its turn is
 * never sent.
 */
export const CommentBox = trait(
  {
    id: "Kanban/CommentBox",
    hostEvents: { Type: { text: Schema.String }, Save: { close: Schema.Boolean } },
    internalEvents: {
      Posted: {},
      Unsure: Flow.uncertain({}),
      NotSent: {
        why: Schema.Literals([
          "Rejected",
          "Cancelled",
          "StorageFailure",
          "Disposed",
          "NoPersistence",
          "Unencodable",
          "Restored",
        ]),
      },
    },
    callbacks: { onSaved: Flow.callback({}) },
    memory: {
      card: Flow.input(Schema.String),
      text: Flow.initial(Schema.String, ""),
      posted: Flow.initial(Schema.Number, 0),
      notice: Flow.initial(Schema.String, commentNotice.posted),
    },
    operations: ({ E }) => ({
      addComment: addComment.outcomes({
        success: E.Posted,
        failure: {},
        notSent: E.NotSent.from((n) => ({ why: n._tag })),
        unknown: E.Unsure,
      }),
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
      Posted: {
        updateMemory: ({ memory }) => ({ posted: memory.posted + 1, notice: commentNotice.posted }),
      },
      Unsure: { updateMemory: () => ({ notice: commentNotice.unsure }) },
      NotSent: { updateMemory: ({ event }) => ({ notice: commentNotice.notSent(event.why) }) },
    },
    whenAbandoned: [O.addComment.cancel],
  }),
);

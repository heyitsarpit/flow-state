import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";
import { Upload } from "./upload.ts";

const Attached = Schema.Struct({ ref: Schema.String, chunks: Schema.Number });

/**
 * The message being written in a thread, for the message it replies to (none for the thread
 * itself): its text and its attachments, each one an upload. Stopping all stops every upload;
 * discarding clears the text and drops every attachment; retrying all retries each attachment's
 * upload. A composer left any way hands its text back to the thread, so the next composer for the
 * same reply starts from it.
 */
export const Composer = trait(
  {
    id: "Chat/Composer",
    hostEvents: {
      Type: { text: Schema.String },
      Attach: Attached.fields,
      Detach: { ref: Schema.String },
      StopAll: {},
      RetryAll: {},
      Discard: {},
    },
    callbacks: { onDraft: Flow.callback({ replyTo: Schema.String, text: Schema.String }) },
    memory: {
      replyTo: Flow.input(Schema.String),
      text: Flow.input(Schema.String),
      attachments: Flow.initial(Schema.Array(Attached), []),
    },
    traits: { uploads: Upload.each({ of: "attachments", by: "ref", max: 10 }) },
  },
  ({ E, callbacks }) => ({
    traits: { uploads: { input: ({ item }) => ({ ref: item.ref, chunks: item.chunks }) } },
    on: {
      Type: { updateMemory: ({ event }) => ({ text: event.text }) },
      Attach: {
        updateMemory: ({ event, memory }) => ({
          attachments: [...memory.attachments, { ref: event.ref, chunks: event.chunks }],
        }),
      },
      Detach: {
        updateMemory: ({ event, memory }) => ({
          attachments: memory.attachments.filter((a) => a.ref !== event.ref),
        }),
      },
      StopAll: { raise: [E.uploads.Stop] },
      RetryAll: { raise: [E.uploads.Retry] },
      Discard: { updateMemory: () => ({ text: "", attachments: [] }) },
    },
    whenAbandoned: [
      callbacks.onDraft.from(({ memory }) => ({ replyTo: memory.replyTo, text: memory.text })),
    ],
  }),
);

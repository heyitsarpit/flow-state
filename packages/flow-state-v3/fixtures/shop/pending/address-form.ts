import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";

/**
 * The checkout's address form: the first line as the shopper types it, and how many times it was
 * typed. Leaving the address step any way hands the typed line back to the checkout, so the next
 * visit to the step starts from it.
 */
export const AddressForm = trait(
  {
    id: "Shop/AddressForm",
    hostEvents: { Typed: { text: Schema.String } },
    callbacks: { onDraft: Flow.callback({ line1: Schema.String }) },
    memory: {
      line1: Flow.input(Schema.String),
      edits: Flow.initial(Schema.Number, 0),
    },
  },
  ({ callbacks }) => ({
    on: {
      Typed: {
        updateMemory: ({ event, memory }) => ({ line1: event.text, edits: memory.edits + 1 }),
      },
    },
    whenAbandoned: [callbacks.onDraft.from(({ memory }) => ({ line1: memory.line1 }))],
  }),
);

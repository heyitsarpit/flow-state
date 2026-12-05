import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";

/**
 * The inbox's search box: what the reader typed, and the last query they submitted.
 */
export const MailSearch = definition({
  id: "Workspace/MailSearch",
  states: ["READY"],
  events: { QueryChanged: { query: Schema.String }, Submitted: { query: Schema.String } },
  memory: {
    query: Flow.initial(Schema.String, ""),
    submitted: Flow.initial(Schema.String, ""),
  },
});

/**
 * Typing keeps the query; a blank submit is refused with `EmptyQuery`.
 */
export const MailSearchMachine = machine(MailSearch, ({ S }) => ({
  default: S.READY,
  states: {
    READY: {
      on: {
        QueryChanged: { updateMemory: ({ event }) => ({ query: event.query }) },
        Submitted: {
          guard: [({ event }) => event.query.trim().length > 0 || deny("EmptyQuery")],
          updateMemory: ({ event }) => ({ submitted: event.query.trim() }),
        },
      },
    },
  },
}));

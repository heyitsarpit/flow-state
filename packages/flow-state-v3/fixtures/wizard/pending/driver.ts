import { Schema } from "effect";
import { Flow, subroutine } from "../../../src/index.ts";

/**
 * One driver on a quote, a step the quote goes into once per driver: the licence, then the claims
 * of the last five years. A driver step left any way but by its exits hands the licence typed so
 * far back to the quote, when the quote keeps one.
 */
export const Driver = subroutine(
  {
    id: "Wizard/Driver",
    states: ["LICENCE", "CLAIMS"],
    default: "LICENCE",
    hostEvents: {
      Licence: { number: Schema.String },
      Claims: { count: Schema.Number },
      Previous: {},
    },
    exits: {
      Done: Flow.Exit({ licence: Schema.String, claims: Schema.Number }),
      Skipped: Flow.Exit({}),
    },
    callbacks: { onDraft: Flow.optional(Flow.Callback({ licence: Schema.String })) },
    memory: { licence: Flow.input(Schema.String) },
  },
  ({ S, exits, callbacks }) => ({
    states: {
      LICENCE: {
        on: {
          Licence: { target: S.CLAIMS, updateMemory: ({ event }) => ({ licence: event.number }) },
          Previous: exits.Skipped,
        },
      },
      CLAIMS: {
        on: {
          Claims: exits.Done.from(({ event, memory }) => ({
            licence: memory.licence,
            claims: event.count,
          })),
          Previous: S.LICENCE,
        },
      },
    },
    whenAbandoned: [callbacks.onDraft.from(({ memory }) => ({ licence: memory.licence }))],
  }),
);

import { Schedule, Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";

/**
 * A repository's answer to its client's rate limit: while limited, it asks to sync again after one
 * second, then two, four and so on, and stops once the limit clears.
 */
export const RateLimit = trait(
  {
    id: "Git/RateLimit",
    hostEvents: { Limited: {}, Cleared: {} },
    internalEvents: { Retry: { attempt: Schema.Number } },
    callbacks: { onRetry: Flow.callback({ attempt: Schema.Number }) },
    memory: { retries: Flow.initial(Schema.Number, 0) },
    schedules: { backoff: {} },
  },
  ({ E, callbacks }) => ({
    schedules: {
      backoff: {
        schedule: Schedule.exponential("1 second", 2),
        send: E.Retry.from(({ attempt }) => ({ attempt })),
        armOn: [E.Limited],
        disarmOn: [E.Cleared],
      },
    },
    on: {
      Limited: {},
      Cleared: {},
      Retry: {
        updateMemory: ({ memory }) => ({ retries: memory.retries + 1 }),
        notify: [callbacks.onRetry.from(({ event }) => ({ attempt: event.attempt }))],
      },
    },
  }),
);

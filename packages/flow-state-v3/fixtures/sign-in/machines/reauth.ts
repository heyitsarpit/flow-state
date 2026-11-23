import { Schema } from "effect";
import { Flow, subroutine } from "../../../src/index.ts";

/**
 * Signing in again before a sensitive change: the identity provider's yes or no, or the user's
 * cancel; two minutes with no answer time it out. Left any other way, it tells the session.
 */
export const Reauth = subroutine(
  {
    id: "Auth/Reauth",
    states: ["PROMPT", "RETRY"],
    default: "PROMPT",
    hostEvents: { Accepted: {}, Refused: {}, Cancel: {} },
    internalEvents: { Expired: {} },
    exits: { Confirmed: Flow.exit({}), Cancelled: Flow.exit({}), TimedOut: Flow.exit({}) },
    callbacks: { onInterrupted: Flow.callback({ email: Schema.String }) },
    memory: { email: Flow.input(Schema.String) },
    schedules: { expire: {} },
  },
  ({ S, E, exits, callbacks }) => ({
    on: { Cancel: exits.Cancelled, Expired: exits.TimedOut },
    schedules: { expire: { schedule: "2 minutes", send: E.Expired, armOn: [Flow.entry] } },
    states: {
      PROMPT: { on: { Accepted: exits.Confirmed, Refused: S.RETRY } },
      RETRY: { on: { Accepted: exits.Confirmed, Refused: {} } },
    },
    whenAbandoned: [callbacks.onInterrupted.from(({ memory }) => ({ email: memory.email }))],
  }),
);

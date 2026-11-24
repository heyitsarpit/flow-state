import { Schema } from "effect";
import { Flow, subroutine } from "../../../src/index.ts";

/**
 * Signing in again before a sensitive change: the identity provider's yes or no, or the user's
 * cancel; two minutes with no answer time it out. Left any other way, it tells the session. A no
 * asks the page to put the cursor back in the password field; a yes tells it to go on with the
 * change it was asked for, in the turn the step exits.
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
    emits: { AskAgain: {}, Passed: { email: Schema.String } },
  },
  ({ S, E, exits, callbacks, emits }) => ({
    on: { Cancel: exits.Cancelled, Expired: exits.TimedOut },
    schedules: { expire: { schedule: "2 minutes", send: E.Expired, armOn: [Flow.entry] } },
    states: {
      PROMPT: {
        on: {
          Accepted: { target: exits.Confirmed, emit: [emits.Passed.from(({ memory }) => memory)] },
          Refused: { target: S.RETRY, emit: [emits.AskAgain()] },
        },
      },
      RETRY: {
        on: {
          Accepted: { target: exits.Confirmed, emit: [emits.Passed.from(({ memory }) => memory)] },
          Refused: { emit: [emits.AskAgain()] },
        },
      },
    },
    whenAbandoned: [callbacks.onInterrupted.from(({ memory }) => ({ email: memory.email }))],
  }),
);

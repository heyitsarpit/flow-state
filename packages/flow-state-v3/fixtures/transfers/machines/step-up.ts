import { Schema } from "effect";
import { deny, Flow, subroutine } from "../../../src/index.ts";

/**
 * The bank's extra check on a large transfer: the code it texted, checked by the bank. A code the
 * bank accepts verifies; three it refuses fail the check.
 */
export const StepUp = subroutine(
  {
    id: "Bank/StepUp",
    hostEvents: { Accepted: {}, Refused: {} },
    exits: { Verified: Flow.exit({}), Failed: Flow.exit({ tries: Schema.Number }) },
    memory: { cents: Flow.input(Schema.Number), tries: Flow.initial(Schema.Number, 0) },
  },
  ({ exits }) => ({
    on: {
      Accepted: exits.Verified,
      Refused: [
        {
          guard: [({ memory }) => memory.tries < 2 || deny("OutOfTries")],
          updateMemory: ({ memory }) => ({ tries: memory.tries + 1 }),
        },
        exits.Failed.from(({ memory }) => ({ tries: memory.tries + 1 })),
      ],
    },
  }),
);

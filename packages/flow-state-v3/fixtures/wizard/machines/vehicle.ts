import { Schema } from "effect";
import { Flow, subroutine } from "../../../src/index.ts";

/**
 * The car on a quote, a one-screen step: its make and year.
 */
export const Vehicle = subroutine(
  {
    id: "Wizard/Vehicle",
    hostEvents: { Car: { make: Schema.String, year: Schema.Number } },
    exits: { Chosen: Flow.exit({ make: Schema.String, year: Schema.Number }) },
    memory: { make: Flow.input(Schema.String) },
  },
  ({ exits }) => ({
    on: {
      Car: exits.Chosen.from(({ event }) => ({ make: event.make, year: event.year })),
    },
  }),
);

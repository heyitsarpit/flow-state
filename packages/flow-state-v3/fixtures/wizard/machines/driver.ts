import { Schema } from "effect";
import { Flow, subroutine } from "../../../src/index.ts";
import { Stepper } from "./stepper.ts";

// A licence number in its canonical form, upper case with no spaces; text that is no licence
// number throws, as a parser does.
const canonicalLicence = (text: string) => {
  const canonical = text.replaceAll(" ", "").toUpperCase();

  if (!/^[A-Z0-9-]*$/.test(canonical)) throw new Error(`unreadable licence "${text}"`);

  return canonical;
};

/**
 * One driver on a quote, a step the quote goes into once per driver: the licence, then the claims
 * of the last five years, counted on a stepper. A driver step left any way but by its exits hands the licence typed so
 * far back to the quote, in its canonical form, when the quote keeps one.
 */
export const Driver = subroutine(
  {
    id: "Wizard/Driver",
    states: ["LICENCE", { CLAIMS: Flow.state({}, { traits: { stepper: Stepper } }) }],
    default: "LICENCE",
    hostEvents: {
      Licence: { number: Schema.String },
      Claims: { count: Schema.Number },
      Previous: {},
      More: {},
      Fewer: {},
    },
    exits: {
      Done: Flow.exit({ licence: Schema.String, claims: Schema.Number }),
      Skipped: Flow.exit({}),
    },
    callbacks: { onDraft: Flow.optional(Flow.callback({ licence: Schema.String })) },
    memory: { licence: Flow.input(Schema.String) },
  },
  ({ S, E, exits, callbacks }) => ({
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
          More: { raise: [E.stepper.More] },
          Fewer: { raise: [E.stepper.Fewer] },
        },
      },
    },
    whenAbandoned: [
      callbacks.onDraft.from(({ memory }) => ({ licence: canonicalLicence(memory.licence) })),
    ],
  }),
);

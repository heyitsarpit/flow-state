import { Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";
import { Driver } from "./driver.ts";
import { Vehicle } from "./vehicle.ts";

const Named = Schema.Struct({ licence: Schema.String, claims: Schema.Number });

/**
 * A car insurance quote, named by its id: the policyholder, the main driver, the car, an optional
 * second driver and the cover, each step in turn; the licence of a main driver left half-entered.
 */
export const Quote = definition({
  id: "Wizard/Quote",
  persist: true,
  states: [
    { DETAILS: ["HOLDER", { MAIN_DRIVER: Driver }] },
    { CAR: Vehicle },
    { EXTRAS: [{ NAMED: [{ SECOND_DRIVER: Driver }, "COVER"] }] },
    "REVIEW",
  ],
  events: {
    Holder: { name: Schema.String },
    Licence: { number: Schema.String },
    Claims: { count: Schema.Number },
    Previous: {},
    Car: { make: Schema.String, year: Schema.Number },
    Cover: { level: Schema.Literals(["third party", "comprehensive"]) },
    Back: {},
    SkipDriver: {},
  },
  memory: {
    quote: Flow.input(Schema.String),
    holder: Flow.initial(Schema.String, ""),
    main: Flow.initial(Schema.NullOr(Named), null),
    second: Flow.initial(Schema.NullOr(Named), null),
    car: Flow.initial(
      Schema.NullOr(Schema.Struct({ make: Schema.String, year: Schema.Number })),
      null,
    ),
    cover: Flow.initial(Schema.String, ""),
    licenceDraft: Flow.initial(Schema.String, ""),
  },
});

/**
 * The quote's steps: the holder, then the main driver; the car; then a second driver, which may be
 * skipped, and the cover; then the review. Back from a driver's step returns to the step before
 * it, and a main driver left that way keeps the licence typed so far for the next visit; a driver
 * step entered again starts from that licence, or else from the main driver's. Back from
 * the review returns to the extras where they were left. Skipping the main driver moves to the car
 * and also asks the driver step to go back, two moves in one turn, which the quote refuses.
 */
export const QuoteMachine = machine(Quote, ({ S, E }) => ({
  default: S.DETAILS,
  states: {
    DETAILS: {
      default: S.DETAILS.HOLDER,
      states: {
        HOLDER: {
          on: {
            Holder: {
              target: S.DETAILS.MAIN_DRIVER,
              updateMemory: ({ event }) => ({ holder: event.name }),
            },
          },
        },
        MAIN_DRIVER: {
          input: ({ memory }) => ({
            licence:
              memory.licenceDraft === "" ? (memory.main?.licence ?? "") : memory.licenceDraft,
          }),
          callbacks: {
            onDraft: { updateMemory: ({ payload }) => ({ licenceDraft: payload.licence }) },
          },
          exits: {
            Done: {
              target: S.CAR,
              updateMemory: ({ payload }) => ({
                main: { licence: payload.licence, claims: payload.claims },
                licenceDraft: "",
              }),
            },
            Skipped: S.DETAILS.HOLDER,
          },
          on: {
            Licence: {
              raise: [E.MAIN_DRIVER.Licence.from(({ event }) => ({ number: event.number }))],
            },
            Claims: { raise: [E.MAIN_DRIVER.Claims.from(({ event }) => ({ count: event.count }))] },
            Previous: { raise: [E.MAIN_DRIVER.Previous] },
            Back: S.DETAILS.HOLDER,
            SkipDriver: { target: S.CAR, raise: [E.MAIN_DRIVER.Previous] },
          },
        },
      },
    },
    CAR: {
      input: ({ memory }) => ({ make: memory.car?.make ?? "" }),
      exits: {
        Chosen: {
          target: S.EXTRAS,
          updateMemory: ({ payload }) => ({ car: { make: payload.make, year: payload.year } }),
        },
      },
      on: {
        Car: { raise: [E.CAR.Car.from(({ event }) => ({ make: event.make, year: event.year }))] },
        Back: S.DETAILS.MAIN_DRIVER,
      },
    },
    EXTRAS: {
      default: S.EXTRAS.NAMED,
      on: { Back: S.CAR },
      states: {
        NAMED: {
          default: S.EXTRAS.NAMED.SECOND_DRIVER,
          states: {
            SECOND_DRIVER: {
              input: () => ({ licence: "" }),
              exits: {
                Done: {
                  target: S.EXTRAS.NAMED.COVER,
                  updateMemory: ({ payload }) => ({
                    second: { licence: payload.licence, claims: payload.claims },
                  }),
                },
                Skipped: S.EXTRAS.NAMED.COVER,
              },
              on: {
                Licence: {
                  raise: [E.SECOND_DRIVER.Licence.from(({ event }) => ({ number: event.number }))],
                },
                Claims: {
                  raise: [E.SECOND_DRIVER.Claims.from(({ event }) => ({ count: event.count }))],
                },
                Previous: { raise: [E.SECOND_DRIVER.Previous] },
              },
            },
            COVER: {
              on: {
                Cover: { target: S.REVIEW, updateMemory: ({ event }) => ({ cover: event.level }) },
              },
            },
          },
        },
      },
    },
    REVIEW: { on: { Back: S.EXTRAS.NAMED.history } },
  },
}));

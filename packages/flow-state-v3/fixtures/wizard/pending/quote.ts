import { Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";
import { Driver } from "../machines/driver.ts";
import { Vehicle } from "../machines/vehicle.ts";
import { Addon } from "./addon.ts";

const Named = Schema.Struct({ licence: Schema.String, claims: Schema.Number });

/**
 * A car insurance quote, named by its id: the policyholder, the main driver, the car, an optional
 * second driver and the cover with its add-ons, each step in turn; the licence of a main driver
 * left half-entered, and the level of each add-on left half-chosen.
 */
export const Quote = definition({
  id: "Wizard/Quote",
  persist: true,
  states: [
    { DETAILS: ["HOLDER", { MAIN_DRIVER: Driver }] },
    { CAR: Vehicle },
    {
      EXTRAS: [
        {
          NAMED: [
            { SECOND_DRIVER: Driver },
            {
              COVER: Flow.state(
                {},
                { traits: { addons: Addon.each({ of: "picked", by: "id", max: 5 }) } },
              ),
            },
          ],
        },
      ],
    },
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
    More: {},
    Fewer: {},
    AddAddon: { id: Schema.String },
    RemoveAddon: { id: Schema.String },
    AddonLevel: { addon: Schema.String, level: Schema.String },
    AddonNote: { addon: Schema.String, text: Schema.String },
    AddonChosen: { addon: Schema.String, level: Schema.String, text: Schema.String },
    ReverseAddons: {},
    ClearAddons: {},
    PreviewCover: { level: Schema.Literals(["third party", "comprehensive"]) },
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
    picked: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []),
    addonDrafts: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
  },
});

/**
 * The quote's steps: the holder, then the main driver; the car; then a second driver, which may be
 * skipped, and the cover; then the review. Back from a driver's step returns to the step before
 * it, and a main driver left that way keeps the licence typed so far for the next visit; a driver
 * step entered again starts from that licence, or else from the main driver's. Back from
 * the review returns to the extras where they were left. Skipping the main driver moves to its own step
 * and also asks the step to go back, two moves in one turn, which the quote refuses. On the
 * cover, add-ons are added, removed and put in reverse order; each starts from the level it was
 * left at. Clearing them forgets those levels while each removed add-on hands its level back, two
 * writes of the levels in one turn, which the quote refuses. Previewing a cover reprices every
 * add-on, in the order of the picked list.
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
            More: { raise: [E.MAIN_DRIVER.More] },
            Fewer: { raise: [E.MAIN_DRIVER.Fewer] },
            Back: S.DETAILS.HOLDER,
            SkipDriver: { target: S.DETAILS.MAIN_DRIVER, raise: [E.MAIN_DRIVER.Previous] },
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
                More: { raise: [E.SECOND_DRIVER.More] },
                Fewer: { raise: [E.SECOND_DRIVER.Fewer] },
              },
            },
            COVER: {
              traits: {
                addons: {
                  input: ({ item, memory }) => ({
                    id: item.id,
                    level: memory.addonDrafts[item.id] ?? "",
                  }),
                  callbacks: {
                    onDraft: {
                      updateMemory: ({ memory, payload }) => ({
                        addonDrafts: { ...memory.addonDrafts, [payload.addon]: payload.level },
                      }),
                    },
                  },
                },
              },
              on: {
                Cover: { target: S.REVIEW, updateMemory: ({ event }) => ({ cover: event.level }) },
                AddAddon: {
                  updateMemory: ({ event, memory }) => ({
                    picked: [...memory.picked, { id: event.id }],
                  }),
                },
                RemoveAddon: {
                  updateMemory: ({ event, memory }) => ({
                    picked: memory.picked.filter((a) => a.id !== event.id),
                  }),
                },
                AddonLevel: {
                  raise: [
                    E.addons.Level.from(({ event }) => ({
                      addon: event.addon,
                      level: event.level,
                    })),
                  ],
                },
                AddonChosen: {
                  raise: [
                    E.addons.Choose.from(({ event }) => ({
                      addon: event.addon,
                      level: event.level,
                      text: event.text,
                    })),
                  ],
                },
                AddonNote: {
                  raise: [
                    E.addons.Note.from(({ event }) => ({ addon: event.addon, text: event.text })),
                  ],
                },
                ReverseAddons: {
                  updateMemory: ({ memory }) => ({ picked: memory.picked.toReversed() }),
                },
                PreviewCover: {
                  raise: [E.addons.Price.from(({ event }) => ({ cover: event.level }))],
                },
                ClearAddons: { updateMemory: () => ({ picked: [], addonDrafts: {} }) },
              },
            },
          },
        },
      },
    },
    REVIEW: { on: { Back: S.EXTRAS.NAMED.history } },
  },
}));

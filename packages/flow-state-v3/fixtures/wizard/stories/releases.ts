import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  runtimeSetup,
  send,
} from "../../../src/index.ts";
import { BookingLive } from "../adapters/booking.ts";
import { booking, picker, wizardGrownSetup } from "../app.ts";
import { Booking, WARN_MS } from "../machines/booking.ts";
import { area, slots } from "../operations/reads.ts";
import { holdSlot } from "../operations/writes.ts";
import { normal, SlotPicker } from "../machines/slot-picker.ts";
import { Inspections } from "../server/booking.ts";
import { BookingFake } from "../server/layer.ts";

/**
 * The booking of the second release: a booked slot waits on the customer's confirmation of the
 * inspection terms, still held, before it is booked; whether the terms were accepted is kept.
 */
export const ConfirmingBooking = definition({
  id: "Wizard/Booking",
  persist: true,
  states: ["PICKING", "HELD", "CONFIRMING", "BOOKED", "EXPIRED"],
  events: {
    Held: { slotId: Schema.String, heldUntil: Schema.Number },
    Extended: { heldUntil: Schema.Number },
    DismissWarning: {},
    Book: {},
    AcceptTerms: {},
    PickAgain: {},
  },
  internalEvents: { Warned: {}, Expired: {} },
  memory: {
    slotId: Flow.initial(Schema.String, ""),
    heldUntil: Flow.initial(Schema.Number, 0),
    warning: Flow.initial(Schema.Boolean, false),
    acceptedTerms: Flow.initial(Schema.Boolean, false),
  },
  schedules: { expire: {}, warn: {} },
});

/**
 * The second release's booking: as the first, but booking a held slot asks for the terms first;
 * the hold still expires while they are read, and accepting them books the slot.
 */
export const ConfirmingBookingMachine = machine(ConfirmingBooking, ({ S, E }) => ({
  default: S.PICKING,
  states: {
    PICKING: {
      on: {
        Held: {
          target: S.HELD,
          updateMemory: ({ event }) => ({ slotId: event.slotId, heldUntil: event.heldUntil }),
        },
      },
    },
    HELD: {
      on: {
        Extended: {
          updateMemory: ({ event }) => ({ heldUntil: event.heldUntil, warning: false }),
        },
        Warned: { updateMemory: () => ({ warning: true }) },
        DismissWarning: { updateMemory: () => ({ warning: false }) },
        Expired: { target: S.EXPIRED, updateMemory: () => ({ slotId: "", warning: false }) },
        Book: { target: S.CONFIRMING, updateMemory: () => ({ warning: false }) },
      },
      schedules: {
        expire: {
          schedule: ({ memory, now }) => memory.heldUntil - now,
          send: E.Expired,
          armOn: [Flow.entry, E.Extended],
        },
        warn: {
          schedule: ({ memory, now }) => memory.heldUntil - WARN_MS - now,
          send: E.Warned,
          armOn: [Flow.entry, E.Extended],
          disarmOn: [E.DismissWarning],
        },
      },
    },
    CONFIRMING: {
      on: {
        AcceptTerms: { target: S.BOOKED, updateMemory: () => ({ acceptedTerms: true }) },
        Expired: { target: S.EXPIRED, updateMemory: () => ({ slotId: "" }) },
      },
      schedules: {
        expire: {
          schedule: ({ memory, now }) => memory.heldUntil - now,
          send: E.Expired,
          armOn: [Flow.entry],
        },
      },
    },
    EXPIRED: { on: { PickAgain: S.PICKING } },
  },
}));

/**
 * The slot picker of the second release, now kept across reloads, so a hold asked for before a
 * reload is still the picker's after it.
 */
export const SavedSlotPicker = definition({
  id: "Wizard/SlotPicker",
  persist: true,
  states: ["POSTCODE", "DAY", "HOLDING", "DONE"],
  events: {
    Postcode: { text: Schema.String },
    Day: { day: Schema.String },
    Pick: { slot: Schema.String },
  },
  internalEvents: {
    Located: { area: Schema.String },
    NotCovered: {},
    Listed: { slots: Schema.Array(Schema.String) },
    Held: { slot: Schema.String, heldUntil: Schema.Number },
    Taken: { slot: Schema.String },
    HoldRefused: { why: Schema.String },
    HoldUnsure: Flow.uncertain({}),
    Offline: {},
  },
  memory: {
    postcode: Flow.initial(Schema.String, ""),
    area: Flow.initial(Schema.String, ""),
    day: Flow.initial(Schema.String, ""),
    open: Flow.initial(Schema.Array(Schema.String), []),
    notice: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    area: area.outcomes({
      success: E.Located.from((v) => ({ area: v.area })),
      failure: {
        Uncovered: E.NotCovered,
        NoResponse: E.Offline,
        Defect: E.Offline,
        Interrupted: E.Offline,
      },
    }),
    slots: slots.outcomes({
      success: E.Listed.from((v) => ({ slots: v.slots })),
      failure: { NoResponse: E.Offline, Defect: E.Offline, Interrupted: E.Offline },
    }),
    holdSlot: holdSlot.outcomes({
      success: E.Held.from((v, { input }) => ({ slot: input.slot, heldUntil: v.heldUntil })),
      failure: { Taken: E.Taken.from((_, { input }) => ({ slot: input.slot })) },
      notSent: E.HoldRefused.from((n) => ({ why: n._tag })),
      unknown: E.HoldUnsure,
    }),
  }),
});

const toConfirmingBooking = () => actorRef(ConfirmingBookingMachine, "inspection");

/**
 * The second release's picker: as the first, its booking the second release's.
 */
export const SavedSlotPickerMachine = machine(SavedSlotPicker, ({ S, O }) => ({
  default: S.POSTCODE,
  on: {
    Postcode: {
      target: S.POSTCODE,
      guard: [({ state }) => (state !== "HOLDING" && state !== "DONE") || deny("Holding")],
      updateMemory: ({ event }) => ({ postcode: normal(event.text), notice: "" }),
      actions: [O.area.lookup(({ memory }) => ({ postcode: memory.postcode }))],
    },
    Located: { target: S.DAY, updateMemory: ({ event }) => ({ area: event.area }) },
    NotCovered: { target: S.POSTCODE, updateMemory: () => ({ notice: "not covered" }) },
    Offline: { updateMemory: () => ({ notice: "offline" }) },
  },
  states: {
    POSTCODE: {},
    DAY: {
      on: {
        Day: {
          updateMemory: ({ event }) => ({ day: event.day, open: [] }),
          actions: [O.slots.lookup(({ memory }) => ({ area: memory.area, day: memory.day }))],
        },
        Listed: { updateMemory: ({ event }) => ({ open: event.slots }) },
        Pick: {
          target: S.HOLDING,
          actions: [
            O.holdSlot.commit(({ memory, event }) => ({ area: memory.area, slot: event.slot })),
          ],
        },
      },
    },
    HOLDING: {
      on: {
        Pick: {
          actions: [
            O.holdSlot.commit(({ memory, event }) => ({ area: memory.area, slot: event.slot })),
          ],
        },
        Held: {
          target: S.DONE,
          updateMemory: ({ event }) => ({ notice: `held ${event.slot}` }),
          actions: [
            send(
              toConfirmingBooking,
              ConfirmingBooking.E.Held.from(({ event }) => ({
                slotId: event.slot,
                heldUntil: event.heldUntil,
              })),
            ),
          ],
        },
        Taken: {
          target: S.DAY,
          updateMemory: ({ event }) => ({ notice: `${event.slot} was taken` }),
          actions: [O.slots.lookup(({ memory }) => ({ area: memory.area, day: memory.day }))],
        },
        HoldRefused: { updateMemory: ({ event }) => ({ notice: `hold ${event.why}` }) },
        HoldUnsure: {
          target: S.DAY,
          updateMemory: () => ({ notice: "the hold may have gone through" }),
        },
      },
    },
    DONE: {},
  },
}));

/**
 * The second release's wizard: the confirming booking and the saved picker.
 */
export const wizardConfirming = app({
  id: "wizard",
  machines: { booking: ConfirmingBookingMachine, picker: SavedSlotPickerMachine },
});

/**
 * The second release's real setup: the booking service over HTTP, persisted, each capture written
 * at once.
 */
export const wizardConfirmingSetup = runtimeSetup({
  app: wizardConfirming,
  services: Layer.merge(BookingLive("https://booking.example"), layerIndexedDb()),
  scope: "wizard",
  persistence: { captureMs: 0 },
});

/**
 * The second release's booking.
 */
export const confirmingBooking = toConfirmingBooking();

/**
 * The second release's picker.
 */
export const savedPicker = actorRef(SavedSlotPickerMachine, "picker");

const DAY = "1970-01-02";

/**
 * The second release over the store a release left, as a Story with no steps yet: the store's
 * records are put back before the tab reloads into this release.
 */
export const confirmingOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(wizardConfirmingSetup, { id, fixtures: [BookingFake], runRules })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * The second release in use: the customer reads the terms of a booked slot while a second hold
 * the picker asked for is on the wire, its answer lost, when the tab reloads.
 */
export const confirmingInUse = Story.app(wizardConfirmingSetup, {
  id: "wizard/release-confirming",
  fixtures: [BookingFake],
  runRules,
})
  .ensure(confirmingBooking)
  .ensure(savedPicker)
  .send(confirmingBooking, ConfirmingBooking.E.Held({ slotId: `${DAY}T09:00`, heldUntil: 600_000 }))
  .send(confirmingBooking, ConfirmingBooking.E.Book())
  .checkpoint("confirming")
  .send(savedPicker, SavedSlotPicker.E.Postcode({ text: "SW1A 1AA" }))
  .send(savedPicker, SavedSlotPicker.E.Day({ day: DAY }))
  .world(Inspections.hold.hold({ at: "response" }))
  .send(savedPicker, SavedSlotPicker.E.Pick({ slot: `${DAY}T11:00` }))
  .checkpoint("holding");

/**
 * The records the second release writes while the terms are read and a hold is out, as the store
 * holds them.
 */
export const confirmingRecords: ReadonlyArray<readonly [string, string]> = [
  [
    "actor/Wizard/Booking/inspection",
    String.raw`{"body":{"graph":{},"instances":{},"memory":{"acceptedTerms":false,"heldUntil":600000,"slotId":"1970-01-02T09:00","warning":false},"schedules":{"CONFIRMING":{"expire":{"arming":{"_tag":"Due","armedAt":0,"attempt":0,"dueAt":600000}}}},"slots":{},"state":"CONFIRMING"},"format":9}`,
  ],
  [
    "actor/Wizard/SlotPicker/picker",
    String.raw`{"body":{"graph":{},"instances":{},"memory":{"area":"london","day":"1970-01-02","notice":"","open":["1970-01-02T09:00","1970-01-02T11:00"],"postcode":"SW1A 1AA"},"schedules":{},"slots":{},"state":"HOLDING"},"format":9}`,
  ],
  [
    "work/Wizard/SlotPicker/picker",
    String.raw`{"body":{"lanes":{"":{"Wizard/holdSlot":{"{}":{"displaced":[],"head":{"attempt":"att-000000000000000000006d61696e3a31-1","claims":[],"hold":"Out","rest":{"area":"london","slot":"1970-01-02T11:00"},"retryCount":0},"queue":[]}}}},"rows":[]},"format":9}`,
  ],
];

/**
 * What a customer and the booking service do around the first release's picker, for generated
 * runs, with the second release's records put in the store: a booking in a state the first lacks
 * and a picker it does not save.
 */
export const releaseSamples = samplesOf({
  id: "wizard-releases",
  story: Story.app(wizardGrownSetup, {
    id: "wizard-releases/samples",
    fixtures: [BookingFake],
    runRules,
  }),
  names: { setup: "wizardGrownSetup", fixtures: ["BookingFake"] },
  actors: { booking, picker },
  servers: { Inspections },
  failures: confirmingRecords.map(([key, text]) => Fake.storage.put(key, text)),
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(picker, SlotPicker.E.Postcode({ text: "SW1A 1AA" }))
      .send(picker, SlotPicker.E.Day({ day: DAY }))
      .send(picker, SlotPicker.E.Pick({ slot: `${DAY}T09:00` }))
      .send(booking, Booking.E.Book())
      .send(booking, Booking.E.PickAgain()),
});

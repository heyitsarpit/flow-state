import { Effect, Schema } from "effect";
import {
  app,
  definition,
  Flow,
  machine,
  subroutine,
  trait,
  transaction,
} from "../../../../src/index.ts";

// Machines that build and run, each with a warning `flow check` gives: a fan-out raise no copy
// handles, two transactions each committed by two machines, a subroutine exit no path reaches, and a
// listed cancel of a persisted write whose lane the actor owns.

const charge = transaction({
  id: "Warnings/charge",
  input: { cents: Schema.Number },
  key: [],
  concurrency: "reject",
  services: [],
  commit: () => Effect.void,
});

const refund = transaction({
  id: "Warnings/refund",
  input: { cents: Schema.Number },
  key: [],
  concurrency: "reject",
  services: [],
  commit: () => Effect.void,
});

const Lamp = trait(
  {
    id: "Warnings/Lamp",
    hostEvents: { On: {}, Off: {} },
    memory: { name: Flow.input(Schema.String), lit: Flow.initial(Schema.Boolean, false) },
  },
  () => ({ on: { On: { updateMemory: () => ({ lit: true }) } } }),
);

const Room = definition({
  id: "Warnings/Room",
  states: ["OPEN"],
  events: { AllOn: {}, AllOff: {} },
  memory: { bulbs: Flow.initial(Schema.Array(Schema.Struct({ name: Schema.String })), []) },
  traits: { lamps: Lamp.each({ of: "bulbs", by: "name", max: 8 }) },
});

export const RoomMachine = machine(Room, ({ S, E }) => ({
  default: S.OPEN,
  traits: { lamps: { input: ({ item }) => ({ name: item.name }) } },
  on: { AllOn: { raise: [E.lamps.On] }, AllOff: { raise: [E.lamps.Off] } },
}));

const Till = definition({
  id: "Warnings/Till",
  states: ["OPEN"],
  events: { Charge: { cents: Schema.Number }, Refund: { cents: Schema.Number } },
  internalEvents: { Charged: {}, Unsure: Flow.uncertain({}) },
  operations: ({ E }) => ({
    charge: charge.outcomes({ success: E.Charged, failure: {}, unknown: E.Unsure }),
    refund: refund.outcomes({ success: E.Charged, failure: {}, unknown: E.Unsure }),
  }),
});

export const TillMachine = machine(Till, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Charge: { actions: [O.charge.commit(({ event }) => ({ cents: event.cents }))] },
    Refund: { actions: [O.refund.commit(({ event }) => ({ cents: event.cents }))] },
    Charged: {},
    Unsure: {},
  },
}));

const Kiosk = definition({
  id: "Warnings/Kiosk",
  states: ["OPEN"],
  events: { Charge: { cents: Schema.Number }, Refund: { cents: Schema.Number } },
  internalEvents: { Charged: {}, Unsure: Flow.uncertain({}) },
  operations: ({ E }) => ({
    charge: charge.outcomes({ success: E.Charged, failure: {}, unknown: E.Unsure }),
    refund: refund.outcomes({ success: E.Charged, failure: {}, unknown: E.Unsure }),
  }),
});

export const KioskMachine = machine(Kiosk, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Charge: { actions: [O.charge.commit(({ event }) => ({ cents: event.cents }))] },
    Refund: { actions: [O.refund.commit(({ event }) => ({ cents: event.cents }))] },
    Charged: {},
    Unsure: {},
  },
}));

const Confirm = subroutine(
  {
    id: "Warnings/Confirm",
    states: ["ASKING", "LOST"],
    default: "ASKING",
    hostEvents: { Yes: {} },
    exits: { Confirmed: Flow.exit({}), Abandoned: Flow.exit({}) },
  },
  ({ exits }) => ({
    states: {
      ASKING: { on: { Yes: exits.Confirmed } },
      LOST: { on: { Yes: exits.Abandoned } },
    },
  }),
);

const Door = definition({
  id: "Warnings/Door",
  states: ["SHUT", { CONFIRMING: Confirm }, "OPEN"],
  events: { Open: {}, Yes: {} },
});

export const DoorMachine = machine(Door, ({ S, E }) => ({
  default: S.SHUT,
  on: { Open: { target: S.CONFIRMING } },
  states: {
    CONFIRMING: {
      exits: { Confirmed: S.OPEN, Abandoned: S.SHUT },
      on: { Yes: { raise: [E.CONFIRMING.Yes] } },
    },
  },
}));

const Saving = trait(
  {
    id: "Warnings/Saving",
    internalEvents: { Saved: {}, Unsure: Flow.uncertain({}) },
    operations: ({ E }) => ({
      charge: charge.outcomes({ success: E.Saved, failure: {}, unknown: E.Unsure }),
    }),
  },
  ({ O }) => ({ whenAbandoned: [O.charge.cancel] }),
);

const Ledger = definition({
  id: "Warnings/Ledger",
  persist: true,
  states: ["OPEN", { SAVING: Saving }],
  events: { Save: {} },
});

export const LedgerMachine = machine(Ledger, ({ S }) => ({
  default: S.OPEN,
  on: { Save: { target: S.SAVING } },
}));

export const warnings = app({
  id: "warnings",
  machines: {
    room: RoomMachine,
    till: TillMachine,
    kiosk: KioskMachine,
    door: DoorMachine,
    ledger: LedgerMachine,
  },
});

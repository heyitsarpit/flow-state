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
// listed cancel of a persisted write whose lane the actor owns; the same cancel on an actor that
// is not saved, and one kept at disposal, give none. A subroutine placed in a subroutine takes
// its host's exits only through the host's fillings, which give none. `charge` and `Confirm` are
// exported, so their findings are read where they are written; `refund` is not.

export const charge = transaction({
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
    Unsure: { actions: [O.charge.cancel, O.refund.cancel] },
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
    Unsure: { actions: [O.charge.cancel, O.refund.cancel] },
  },
}));

export const Confirm = subroutine(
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

const Gate = definition({
  id: "Warnings/Gate",
  states: [{ CONFIRMING: Confirm }, "OPEN"],
  events: { Yes: {} },
});

export const GateMachine = machine(Gate, ({ S, E }) => ({
  default: S.CONFIRMING,
  states: {
    CONFIRMING: {
      exits: { Confirmed: S.OPEN, Abandoned: S.OPEN },
      on: { Yes: { raise: [E.CONFIRMING.Yes] } },
    },
  },
}));

const Answer = subroutine(
  {
    id: "Warnings/Answer",
    states: ["WAITING"],
    default: "WAITING",
    hostEvents: { Yes: {}, No: {} },
    exits: { Said: Flow.exit({}), Later: Flow.exit({}) },
  },
  ({ exits }) => ({ on: { Yes: exits.Said, No: exits.Later } }),
);

const Ask = subroutine(
  {
    id: "Warnings/Ask",
    states: ["ASKING", { ANSWERING: Answer }, "LATE"],
    default: "ASKING",
    hostEvents: { Go: {}, Yes: {}, No: {} },
    exits: { Finished: Flow.exit({}), Late: Flow.exit({}) },
  },
  ({ S, E, exits }) => ({
    states: {
      ASKING: { on: { Go: { target: S.ANSWERING } } },
      ANSWERING: {
        exits: { Said: exits.Finished, Later: S.LATE },
        on: { Yes: { raise: [E.ANSWERING.Yes] }, No: { raise: [E.ANSWERING.No] } },
      },
      LATE: { on: { Yes: exits.Late } },
    },
  }),
);

const Porch = definition({
  id: "Warnings/Porch",
  states: [{ ASKING: Ask }, "DONE"],
  events: { Go: {}, Yes: {}, No: {} },
});

export const PorchMachine = machine(Porch, ({ S, E }) => ({
  default: S.ASKING,
  states: {
    ASKING: {
      exits: { Finished: S.DONE, Late: S.DONE },
      on: {
        Go: { raise: [E.ASKING.Go] },
        Yes: { raise: [E.ASKING.Yes] },
        No: { raise: [E.ASKING.No] },
      },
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
  ({ O }) => ({ on: { Saved: {}, Unsure: {} }, whenAbandoned: [O.charge.cancel] }),
);

const Keeping = trait(
  {
    id: "Warnings/Keeping",
    internalEvents: { Kept: {}, Unsure: Flow.uncertain({}) },
    operations: ({ E }) => ({
      refund: refund.outcomes({ success: E.Kept, failure: {}, unknown: E.Unsure }),
    }),
  },
  ({ O }) => ({
    on: { Kept: {}, Unsure: {} },
    whenAbandoned: [O.refund.cancel({ onDispose: false })],
  }),
);

const Drawer = definition({
  id: "Warnings/Drawer",
  states: ["OPEN", { SAVING: Saving }],
  events: { Save: {} },
});

export const DrawerMachine = machine(Drawer, ({ S }) => ({
  default: S.OPEN,
  on: { Save: { target: S.SAVING } },
}));

const Ledger = definition({
  id: "Warnings/Ledger",
  persist: true,
  states: ["OPEN", { SAVING: Saving }, { KEEPING: Keeping }],
  events: { Save: {}, Keep: {} },
});

export const LedgerMachine = machine(Ledger, ({ S }) => ({
  default: S.OPEN,
  on: { Save: { target: S.SAVING }, Keep: { target: S.KEEPING } },
}));

export const warnings = app({
  id: "warnings",
  machines: {
    room: RoomMachine,
    till: TillMachine,
    kiosk: KioskMachine,
    door: DoorMachine,
    gate: GateMachine,
    porch: PorchMachine,
    drawer: DrawerMachine,
    ledger: LedgerMachine,
  },
});

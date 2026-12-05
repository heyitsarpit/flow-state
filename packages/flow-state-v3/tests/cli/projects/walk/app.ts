import { Effect, Schema } from "effect";
import { app, definition, Flow, machine, transaction } from "../../../../src/index.ts";

// Machines that build and run, each holding one thing the reachability and producer walk finds,
// beside a near case it must not: a save's success no state handles (its unsure ending is
// handled), a schedule's send no state handles (another schedule's send is heard only by an
// `armOn`, which counts), a state nothing enters (its sibling is the default), an internal event
// handled but sent by nothing (another is sent by a schedule), an alternative behind an unguarded
// one (one behind a guarded one is not), two state paths that read alike once a dot becomes an
// underscore, and two states that share a last name.

const save = transaction({
  id: "Walk/save",
  input: { text: Schema.String },
  key: [],
  concurrency: "reject",
  services: [],
  commit: () => Effect.void,
});

const Note = definition({
  id: "Walk/Note",
  states: ["EDITING"],
  events: { Save: { text: Schema.String } },
  internalEvents: { Saved: {}, SaveUnsure: Flow.uncertain({}) },
  operations: ({ E }) => ({
    save: save.outcomes({ success: E.Saved, failure: {}, unknown: E.SaveUnsure }),
  }),
});

export const NoteMachine = machine(Note, ({ S, O }) => ({
  default: S.EDITING,
  on: {
    Save: { actions: [O.save.commit(({ event }) => ({ text: event.text }))] },
    SaveUnsure: { actions: [O.save.cancel] },
  },
}));

const Kettle = definition({
  id: "Walk/Kettle",
  states: ["COLD", "BOILING"],
  events: { Boil: {}, Quiet: {} },
  internalEvents: { Whistle: {}, Cooled: {} },
  schedules: { whistle: {}, remind: {}, cool: {} },
});

export const KettleMachine = machine(Kettle, ({ S, E }) => ({
  default: S.COLD,
  on: { Boil: S.BOILING },
  states: {
    COLD: { schedules: { cool: { schedule: "10 minutes", send: E.Cooled, armOn: [Flow.entry] } } },
    BOILING: {
      on: { Quiet: S.COLD },
      schedules: {
        whistle: { schedule: "3 minutes", send: E.Whistle, armOn: [Flow.entry] },
        remind: { schedule: "1 minute", send: E.Quiet, armOn: [E.Whistle] },
      },
    },
  },
}));

const Toaster = definition({
  id: "Walk/Toaster",
  states: ["IDLE", { TOASTING: ["LIGHT", "DARK"] }],
  events: { Toast: {}, Pop: {} },
});

export const ToasterMachine = machine(Toaster, ({ S }) => ({
  default: S.IDLE,
  on: { Toast: S.TOASTING, Pop: S.IDLE },
  states: { TOASTING: { default: S.TOASTING.LIGHT } },
}));

const Cart = definition({
  id: "Walk/Cart",
  states: ["OPEN"],
  events: { Add: {} },
  internalEvents: { Loaded: { total: Schema.Number }, Tick: {} },
  memory: { total: Flow.initial(Schema.Number, 0) },
  schedules: { tick: {} },
});

export const CartMachine = machine(Cart, ({ S, E }) => ({
  default: S.OPEN,
  on: {
    Add: {},
    Loaded: { updateMemory: ({ event }) => ({ total: event.total }) },
    Tick: {},
  },
  states: {
    OPEN: { schedules: { tick: { schedule: "1 minute", send: E.Tick, armOn: [Flow.entry] } } },
  },
}));

const Door = definition({
  id: "Walk/Door",
  states: ["SHUT", "OPEN", "LOCKED"],
  events: { Open: {}, Close: {}, Lock: {} },
});

export const DoorMachine = machine(Door, ({ S }) => ({
  default: S.SHUT,
  on: {
    Open: [{ target: S.OPEN }, { target: S.LOCKED }],
    Close: [{ guard: [S.OPEN], target: S.SHUT }, { target: S.LOCKED }],
    Lock: S.LOCKED,
  },
}));

const Collide = definition({
  id: "Walk/Collide",
  states: ["A_B", { A: ["B"] }, { C: ["B"] }],
  events: { Go: {}, Jump: {} },
});

export const CollideMachine = machine(Collide, ({ S }) => ({
  default: S.A_B,
  on: { Go: S.A, Jump: S.C },
  states: { A: { default: S.A.B }, C: { default: S.C.B } },
}));

/**
 * The walk project's app.
 */
export const walk = app({
  id: "walk",
  machines: {
    note: NoteMachine,
    kettle: KettleMachine,
    toaster: ToasterMachine,
    cart: CartMachine,
    door: DoorMachine,
    collide: CollideMachine,
  },
});

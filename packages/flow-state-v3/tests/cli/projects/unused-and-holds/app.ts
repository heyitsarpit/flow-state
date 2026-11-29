import { Effect, Schema } from "effect";
import {
  app,
  definition,
  Flow,
  machine,
  Outcome,
  resource,
  transaction,
} from "../../../../src/index.ts";

// Two notes forms over one save, under reject, whose unknown ending holds the lane: the careless
// form only shows a notice and never lets the lane go; the careful form cancels it. The careless
// form also declares a lookup it never asks and an emit it never emits; the careful form places its
// read and emits its emit. A third form saves under cancel, whose unknown holds nothing.

export const save = transaction({
  id: "Holds/save",
  input: { note: Schema.String, text: Schema.String },
  key: ["note"],
  concurrency: "reject",
  services: [],
  commit: () => Outcome.unknown("NoResponse"),
});

export const replace = transaction({
  id: "Holds/replace",
  input: { note: Schema.String, text: Schema.String },
  key: ["note"],
  concurrency: "cancel",
  services: [],
  commit: () => Outcome.unknown("NoResponse"),
});

export const note = resource({
  id: "Holds/note",
  input: { note: Schema.String },
  key: ["note"],
  services: [],
  staleTime: "1 minute",
  gcTime: "1 minute",
  lookup: () => Effect.succeed({ text: "" }),
});

const events = {
  internalEvents: {
    Saved: {},
    Refused: {},
    Unsure: Flow.uncertain({}),
    Read: { text: Schema.String },
    Unread: {},
  },
};

const Careless = definition({
  id: "Holds/Careless",
  states: ["READY"],
  events: { Save: { text: Schema.String } },
  ...events,
  memory: { notice: Flow.initial(Schema.String, "") },
  emits: { Changed: {} },
  operations: ({ E }) => ({
    save: save.outcomes({ success: E.Saved, failure: {}, notSent: E.Refused, unknown: E.Unsure }),
    note: note.outcomes({
      value: E.Read.from((v) => ({ text: v.text })),
      failure: { Defect: E.Unread, Interrupted: E.Unread },
    }),
  }),
});

const CarelessMachine = machine(Careless, ({ S, O }) => ({
  default: S.READY,
  states: {
    READY: {
      on: {
        Save: { actions: [O.save.commit(({ event }) => ({ note: "n-1", text: event.text }))] },
        Saved: {},
        Refused: {},
        Unsure: { updateMemory: () => ({ notice: "not sure it saved" }) },
        Read: {},
        Unread: {},
      },
    },
  },
}));

const Careful = definition({
  id: "Holds/Careful",
  states: ["READY"],
  events: { Save: { text: Schema.String } },
  ...events,
  memory: { text: Flow.initial(Schema.String, "") },
  emits: { Changed: {} },
  operations: ({ E }) => ({
    save: save.outcomes({ success: E.Saved, failure: {}, notSent: E.Refused, unknown: E.Unsure }),
    note: note.outcomes({
      value: E.Read.from((v) => ({ text: v.text })),
      failure: { Defect: E.Unread, Interrupted: E.Unread },
    }),
  }),
});

const CarefulMachine = machine(Careful, ({ S, O, emits }) => ({
  default: S.READY,
  states: {
    READY: {
      activities: [O.note.subscribe(() => ({ note: "n-1" }))],
      on: {
        Save: { actions: [O.save.commit(({ event }) => ({ note: "n-1", text: event.text }))] },
        Saved: { emit: [emits.Changed.from(() => ({}))] },
        Refused: {},
        Unsure: { actions: [O.save.cancel(() => ({ note: "n-1" }))] },
        Read: { updateMemory: ({ event }) => ({ text: event.text }) },
        Unread: {},
      },
    },
  },
}));

const Replacing = definition({
  id: "Holds/Replacing",
  states: ["READY"],
  events: { Save: { text: Schema.String } },
  internalEvents: { Saved: {}, Refused: {}, Unsure: Flow.uncertain({}) },
  memory: {},
  operations: ({ E }) => ({
    replace: replace.outcomes({
      success: E.Saved,
      failure: {},
      notSent: E.Refused,
      unknown: E.Unsure,
    }),
  }),
});

const ReplacingMachine = machine(Replacing, ({ S, O }) => ({
  default: S.READY,
  states: {
    READY: {
      on: {
        Save: { actions: [O.replace.commit(({ event }) => ({ note: "n-1", text: event.text }))] },
        Saved: {},
        Refused: {},
        Unsure: {},
      },
    },
  },
}));

export const unusedAndHolds = app({
  id: "unused-and-holds",
  machines: { careless: CarelessMachine, careful: CarefulMachine, replacing: ReplacingMachine },
});

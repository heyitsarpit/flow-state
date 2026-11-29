import { Effect, Schema } from "effect";
import { app, definition, Flow, machine, transaction } from "../../../../src/index.ts";
import { TransfersMachine } from "../../../../fixtures/transfers/machines/transfers.ts";
import {
  EagerTransfersMachine,
  PatientTransfersMachine,
} from "../../../../fixtures/transfers/stories/guards.ts";

// The bank's transfer forms beside its account, and a release whose own failure tag spells a Flow
// reason. `flow check` warns of the eager form's decline handler alone (AsksForever): the patient
// form gives up, and the account resends only on the user's word. No failure tag is reserved. A
// handler asking two writes forever warns once.

class Restored extends Schema.TaggedError<Restored>()("Restored", {}) {}

const release = transaction({
  id: "AsksForever/release",
  input: { orderId: Schema.String },
  key: ["orderId"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.fail(new Restored()),
});

const Releases = definition({
  id: "AsksForever/Releases",
  states: ["READY"],
  events: { Release: { orderId: Schema.String } },
  internalEvents: { Released: {}, AlreadyRestored: {}, Unsure: Flow.uncertain({}) },
  operations: ({ E }) => ({
    release: release.outcomes({
      success: E.Released,
      failure: { Restored: E.AlreadyRestored },
      unknown: E.Unsure,
    }),
  }),
});

const ReleasesMachine = machine(Releases, ({ S, O }) => ({
  default: S.READY,
  on: {
    Release: { actions: [O.release.commit(({ event }) => event)] },
    Unsure: { actions: [O.release.cancel] },
  },
}));

class Refused extends Schema.TaggedError<Refused>()("Refused", { id: Schema.String }) {}

// Two writes whose failures map one event, each committed again by its one unguarded handler.
const write = (id: string) =>
  transaction({
    id,
    input: { id: Schema.String },
    key: ["id"],
    concurrency: "reject",
    services: [],
    commit: ({ id: key }) => Effect.fail(new Refused({ id: key })),
  });

const Twice = definition({
  id: "AsksForever/Twice",
  states: ["READY"],
  events: {},
  internalEvents: {
    Done: {},
    SaveUnsure: Flow.uncertain({}),
    CopyUnsure: Flow.uncertain({}),
    Failed: { id: Schema.String },
  },
  operations: ({ E }) => ({
    save: write("AsksForever/save").outcomes({
      success: E.Done,
      failure: { Refused: E.Failed.from((e) => ({ id: e.id })) },
      unknown: E.SaveUnsure,
    }),
    copy: write("AsksForever/copy").outcomes({
      success: E.Done,
      failure: { Refused: E.Failed.from((e) => ({ id: e.id })) },
      unknown: E.CopyUnsure,
    }),
  }),
});

const TwiceMachine = machine(Twice, ({ S, O }) => ({
  default: S.READY,
  on: {
    Done: {},
    SaveUnsure: { actions: [O.save.cancel] },
    CopyUnsure: { actions: [O.copy.cancel] },
    Failed: { actions: [O.save.commit(({ event }) => event), O.copy.commit(({ event }) => event)] },
  },
}));

export const asksForever = app({
  id: "asks-forever",
  machines: {
    account: TransfersMachine,
    patient: PatientTransfersMachine,
    eager: EagerTransfersMachine,
    releases: ReleasesMachine,
    twice: TwiceMachine,
  },
});

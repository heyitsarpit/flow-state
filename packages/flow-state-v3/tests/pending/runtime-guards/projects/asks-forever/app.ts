import { Effect, Schema } from "effect";
import { app, definition, Flow, machine, transaction } from "../../../../../src/index.ts";
import { TransfersMachine } from "../../../../../fixtures/transfers/machines/transfers.ts";
import {
  EagerTransfersMachine,
  PatientTransfersMachine,
} from "../../../../../fixtures/transfers/pending/guards.ts";

// The bank's transfer forms beside its account, and a release whose own failure tag spells a Flow
// reason. `flow check` warns of the eager form's decline handler alone (AsksForever): the patient
// form gives up, and the account resends only on the user's word. No failure tag is reserved.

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
  on: { Release: { actions: [O.release.commit(({ event }) => event)] } },
}));

export const asksForever = app({
  id: "asks-forever",
  machines: {
    account: TransfersMachine,
    patient: PatientTransfersMachine,
    eager: EagerTransfersMachine,
    releases: ReleasesMachine,
  },
});

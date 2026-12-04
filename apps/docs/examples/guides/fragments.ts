// Fragments guide
// [!region full]
import { Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup, trait } from "flow-state";
import { Story, type Rule } from "flow-state/testing";
import { VerifyCode } from "../bank/parts/fragments.ts";

// [!region draft-sync]
export const DraftSync = trait(
  {
    id: "Guide/DraftSync",
    hostEvents: { Input: { value: Schema.String } }, // [!code hl]
    memory: { draft: Flow.initial(Schema.String, "") },
  },
  () => ({
    on: { Input: { updateMemory: ({ event }) => ({ draft: event.value }) } },
  }),
);
// [!endregion draft-sync]

// [!region host-def]
export const Deposit = definition({
  id: "Guide/FragmentDeposit",
  states: [
    { OPEN: Flow.state(["EDITING"], { traits: { draft: DraftSync } }) },
    { VERIFYING: VerifyCode },
    "DONE",
  ],
  events: {
    Input: { value: Schema.String },
    Verify: {},
    Sent: {},
    Submit: { code: Schema.String },
    Cancel: {},
  },
  memory: {},
});
// [!endregion host-def]

// [!region host-machine]
export const DepositMachine = machine(Deposit, ({ S, E }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      default: S.OPEN.EDITING,
      on: {
        Input: { raise: [E.draft.Input.from(({ event }) => event)] },
        Verify: S.VERIFYING,
      },
      states: { EDITING: {} },
    },
    VERIFYING: {
      exits: { Verified: S.DONE, Cancelled: S.OPEN.EDITING, Locked: S.OPEN.EDITING }, // [!code hl]
      on: {
        Sent: { raise: [E.VERIFYING.Sent] },
        Submit: { raise: [E.VERIFYING.Submit.from(({ event }) => event)] },
        Cancel: { raise: [E.VERIFYING.Cancel] },
      },
    },
    DONE: {},
  },
}));
// [!endregion host-machine]

// [!region no-unhandled]
export const noUnhandled: Rule = {
  rule: "Common/NoUnhandled",
  broken: (_run, index) =>
    (index.byKind.get("Unhandled") ?? []).map((record) => ({
      rule: "Common/NoUnhandled",
      step: 0,
      tab: { name: "main", open: 1 },
      at: "Common/VerifyCode",
      evidence: [],
      summary: `Unhandled ${record._tag}`,
    })),
};
// [!endregion no-unhandled]

// [!region verify-alone]
export const verifyAlone = Story.fragment(VerifyCode, {
  id: "guide-fragments/verify-alone",
  runRules: [noUnhandled],
})
  .enter({})
  .send(VerifyCode.E.Sent())
  .send(VerifyCode.E.Submit({ code: "1234" })) // [!code hl]
  .checkpoint("verified");
// [!endregion verify-alone]

export const depositActor = actorRef(DepositMachine, "main");

export const hostSetup = runtimeSetup({
  app: app({ id: "guide/fragments", machines: { deposit: DepositMachine } }),
});

export const hostCompletes = Story.app(hostSetup, {
  id: "guide-fragments/host-completes",
  fixtures: [],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .send(depositActor, Deposit.E.Input({ value: "500" }))
  .send(depositActor, Deposit.E.Verify())
  .send(depositActor, Deposit.E.Sent())
  .send(depositActor, Deposit.E.Submit({ code: "1234" }))
  .checkpoint("done");
// [!endregion full]

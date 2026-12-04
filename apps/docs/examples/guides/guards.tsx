// Guards guide
import assert from "node:assert/strict";
import { act } from "react";
// [!region full]
import { Schema } from "effect";
import {
  actorRef,
  app,
  check,
  definition,
  deny,
  GuardOutcome,
  machine,
  runtimeSetup,
} from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import { Story } from "flow-state/testing";
import { bankSetup, Deposit, depositActor } from "../bank/index.ts";
import { noUnhandled } from "../bank/parts/stories.ts";

// [!region guards-intro]
export const GuardedSend = definition({
  id: "Guide/GuardedSend",
  states: ["OPEN", "DONE"],
  events: { Send: { cents: Schema.Number }, Dismiss: {} },
  memory: {},
});

export const GuardedSendMachine = machine(GuardedSend, ({ S }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      on: {
        Send: {
          guard: [({ event }) => event.cents > 0 || deny("NonPositive")], // [!code hl]
          target: S.DONE,
        },
      },
    },
    DONE: { on: { Dismiss: S.OPEN } },
  },
}));
// [!endregion guards-intro]

// [!region send-button]
function SendButton({ cents }: { readonly cents: number }) {
  const actor = useActorByRef(depositActor, {});
  const outcome = useView(actor, (snap) => check(snap, Deposit.E.Send({ cents }))); // [!code hl]
  const blocked = !GuardOutcome.$is("Allowed")(outcome); // [!code hl]
  const reason = GuardOutcome.$is("Denied")(outcome) ? outcome.reasons[0]?.code : undefined;

  return (
    <button disabled={blocked} title={reason} onClick={() => actor.send(Deposit.E.Send({ cents }))}>
      Deposit ${cents / 100}
    </button>
  );
}

export const guardsView = (
  <FlowProvider setup={bankSetup}>
    <SendButton cents={500} />
  </FlowProvider>
);
// [!endregion send-button]
// [!endregion full]

const guardedActor = actorRef(GuardedSendMachine, "main");

const guardedSetup = runtimeSetup({
  app: app({ id: "guide/guarded-send", machines: { send: GuardedSendMachine } }),
});

export const zeroCentsDenied = Story.app(guardedSetup, {
  id: "guide-guards/zero-cents",
  fixtures: [],
  runRules: [noUnhandled],
})
  .ensure(guardedActor)
  .send(guardedActor, GuardedSend.E.Send({ cents: 0 }))
  .checkpoint("still-open")
  .send(guardedActor, GuardedSend.E.Send({ cents: 500 }))
  .checkpoint("done")
  .send(guardedActor, GuardedSend.E.Dismiss())
  .checkpoint("dismissed");

export const interactGuardsView = async (container: Element) => {
  const button = container.querySelector("button");
  assert.ok(button instanceof HTMLButtonElement);
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, "Deposit $5");
  const run = await zeroCentsDenied.run();
  await act(async () => {
    assert.equal(run.checkpoints["still-open"].read(guardedActor)?.state, "OPEN");
  });
};

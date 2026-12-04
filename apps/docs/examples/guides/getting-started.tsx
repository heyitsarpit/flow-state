// Getting started guide
import assert from "node:assert/strict";
import { act } from "react";
// [!region full]
import { Schema } from "effect";
import { actorRef, app, definition, machine, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import { defineConfig } from "flow-state/testing";
import { bankApp } from "../bank/index.ts";

// [!region step1-machine]
export const QuickDeposit = definition({
  id: "Guide/QuickDeposit",
  states: ["EDITING", "DONE"],
  events: { Send: { cents: Schema.Number }, Reset: {} },
  memory: {},
});

export const QuickDepositMachine = machine(QuickDeposit, ({ S }) => ({
  default: S.EDITING,
  states: {
    EDITING: { on: { Send: S.DONE } },
    DONE: { on: { Reset: S.EDITING } }, // [!code hl]
  },
}));
// [!endregion step1-machine]

// [!region step1-setup]
export const quickActor = actorRef(QuickDepositMachine, "main");

export const quickSetup = runtimeSetup({
  app: app({ id: "guide/quick", machines: { deposit: QuickDepositMachine } }),
});
// [!endregion step1-setup]

// [!region step1-button]
function QuickDepositButton() {
  const actor = useActorByRef(quickActor, {});
  const done = useView(actor, (snapshot) => snapshot.state === "DONE"); // [!code hl]

  return (
    <button
      onClick={() =>
        actor.send(done ? QuickDeposit.E.Reset() : QuickDeposit.E.Send({ cents: 500 }))
      }
    >
      {done ? "Deposited $5 - again" : "Deposit $5"}
    </button>
  );
}

export const quickPage = (
  <FlowProvider setup={quickSetup}>
    <QuickDepositButton />
  </FlowProvider>
);
// [!endregion step1-button]

// [!region flow-config]
export const gettingStartedConfig = defineConfig({
  apps: [{ app: bankApp, stories: ["src/**/*.stories.ts"] }], // [!code hl]
});
// [!endregion flow-config]
// [!endregion full]

export const interactQuickPage = async (container: Element) => {
  const button = container.querySelector("button");
  assert.ok(button instanceof HTMLButtonElement);
  assert.equal(button.textContent, "Deposit $5");
  await act(async () => {
    button.click();
  });
  assert.equal(button.textContent, "Deposited $5 - again");
  await act(async () => {
    button.click();
  });
  assert.equal(button.textContent, "Deposit $5");
};

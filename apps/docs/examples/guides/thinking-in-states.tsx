// Thinking in states guide
import assert from "node:assert/strict";
import { act } from "react";
// [!region full]
import { Effect, Layer, Stream } from "effect";
import { runtimeSetup } from "flow-state";
import { FlowProvider } from "flow-state/react";
import { BankApi, bankApp } from "../bank/index.ts";
import { DepositButton } from "../bank/parts/views.tsx";

const testApi = Layer.succeed(BankApi, {
  balance: () => Effect.succeed({ cents: 500 }),
  deposit: ({ cents }) => Effect.succeed({ cents }),
  feed: () => Stream.empty,
});

const testSetup = runtimeSetup({ app: bankApp, services: testApi });

export const depositView = (
  <FlowProvider setup={testSetup}>
    <DepositButton />
  </FlowProvider>
);
// [!endregion full]

export const interactDepositView = async (container: Element) => {
  const button = container.querySelector("button");
  assert.ok(button instanceof HTMLButtonElement);
  assert.equal(button.textContent, "Deposit $5");
  await act(async () => {
    button.click();
  });
  assert.ok(container.textContent.includes("Deposited."));
};

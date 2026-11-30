// Provider and views

// Prose: TBD

import assert from "node:assert/strict";
import { Schema } from "effect";
import { act } from "react";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";

// Prose: TBD

// Example: a machine for a component to show
export const Counter = definition({
  id: "Docs/ReactCounter",
  states: ["IDLE"],
  events: { Add: { by: Schema.Number } },
  memory: { total: Flow.initial(Schema.Number, 0) },
});

export const CounterMachine = machine(Counter, ({ S }) => ({
  default: S.IDLE,
  states: {
    IDLE: {
      on: {
        Add: { updateMemory: ({ memory, event }) => ({ total: memory.total + event.by }) },
      },
    },
  },
}));

export const counter = actorRef(CounterMachine, "counter");

export const counterSetup = runtimeSetup({
  app: app({ id: "react-counter", machines: { counter: CounterMachine } }),
});

// Prose: TBD

// Example: a component that reads a view and sends an event
export const Total = () => {
  const actor = useActorByRef(counter, {});
  const total = useView(actor, (snapshot) => snapshot.memory.total);

  return <button onClick={() => actor.send(Counter.E.Add({ by: 1 }))}>{total}</button>;
};

// Prose: TBD

// Example: mount it under a provider
export const screen = (
  <FlowProvider setup={counterSetup}>
    <Total />
  </FlowProvider>
);

// Prose: TBD

// Example: click it and read the text
export const interactScreen = async (container: HTMLElement) => {
  const button = container.querySelector("button");

  assert.ok(button);
  assert.equal(button.textContent, "0");

  await act(async () => {
    button.click();
  });

  assert.equal(button.textContent, "1");
};

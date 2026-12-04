// Dehydrate on the server, hydrate on the client

// [!region full]
import assert from "node:assert/strict";
import { Schema } from "effect";
import { act } from "react";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { FlowProvider, Hydrate, useActorByRef, useView } from "flow-state/react";
import { dehydrate } from "flow-state/server";

// Prose: TBD

// Example: a machine and a setup that saves nothing
export const Counter = definition({
  id: "Docs/ServerCounter",
  states: ["IDLE"],
  events: { Add: { by: Schema.Number } },
  memory: { total: Flow.initial(Schema.Number, 0) },
});

export const CounterMachine = machine(Counter, ({ S }) => ({
  default: S.IDLE,
  states: {
    IDLE: {
      on: { Add: { updateMemory: ({ memory, event }) => ({ total: memory.total + event.by }) } },
    },
  },
}));

export const counter = actorRef(CounterMachine, "counter");

export const counterSetup = runtimeSetup({
  app: app({ id: "server-counter", machines: { counter: CounterMachine } }),
  scope: "counter",
});

// Prose: TBD

// Example: capture one request's data
export const payload = await dehydrate(
  counterSetup,
  (runtime) => {
    runtime.ensureActor(counter).send(Counter.E.Add({ by: 2 }));
  },
  { within: "1 second" },
);

// Prose: TBD

// Example: show it on the client, then use it
const Total = () => {
  const actor = useActorByRef(counter, {});
  const total = useView(actor, (snapshot) => snapshot.memory.total);

  return <button onClick={() => actor.send(Counter.E.Add({ by: 1 }))}>{total}</button>;
};

export const page = (
  <FlowProvider setup={counterSetup}>
    <Hydrate payload={payload}>
      <Total />
    </Hydrate>
  </FlowProvider>
);

// Example: check the first render shows the server's data
export const interactPage = async (container: HTMLElement) => {
  const button = container.querySelector("button");

  assert.ok(button);
  assert.equal(button.textContent, "2");

  await act(async () => {
    button.click();
  });

  assert.equal(button.textContent, "3");
};
// [!endregion full]

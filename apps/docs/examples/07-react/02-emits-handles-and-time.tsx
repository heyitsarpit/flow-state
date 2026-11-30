// Emits, handles and time

// Prose: TBD

import assert from "node:assert/strict";
import { Schema } from "effect";
import { act, useState } from "react";
import { actorRef, app, definition, machine, runtimeSetup } from "flow-state";
import {
  FlowProvider,
  handle,
  useActor,
  useActorByRef,
  useNow,
  useOnEmit,
  useView,
} from "flow-state/react";

// Prose: TBD

// Example: a component that hears a machine's emit
export const Picker = definition({
  id: "Docs/Picker",
  states: ["IDLE"],
  events: { Press: {} },
  memory: {},
  emits: { Change: { by: Schema.Number } },
});

export const PickerMachine = machine(Picker, ({ S, emits }) => ({
  default: S.IDLE,
  states: {
    IDLE: { on: { Press: { emit: [emits.Change.from(() => ({ by: 1 }))] } } },
  },
}));

export const pickerSetup = runtimeSetup({
  app: app({ id: "picker", machines: { picker: PickerMachine } }),
});

export const Quantity = () => {
  const [quantity, setQuantity] = useState(1);
  const picker = useActor(PickerMachine);

  useOnEmit(picker, { Change: ({ by }) => setQuantity((current) => current + by) });

  return (
    <button onClick={() => picker.send(Picker.E.Press())}>
      <output>{quantity}</output>
    </button>
  );
};

export const quantityView = (
  <FlowProvider setup={pickerSetup}>
    <Quantity />
  </FlowProvider>
);

// Example: press it and read the quantity
export const interactQuantityView = async (container: HTMLElement) => {
  const button = container.querySelector("button");

  assert.ok(button);
  assert.equal(button.textContent, "1");

  await act(async () => {
    button.click();
  });

  assert.equal(button.textContent, "2");
};

// Prose: TBD

// Example: spread a handle on an element, so its events become sends
export const Lamp = definition({
  id: "Docs/Lamp",
  states: ["OFF", "ON"],
  events: { Flip: {} },
  memory: {},
});

export const LampMachine = machine(Lamp, ({ S }) => ({
  default: S.OFF,
  states: {
    OFF: { on: { Flip: S.ON } },
    ON: { on: { Flip: S.OFF } },
  },
}));

export const lamp = actorRef(LampMachine, "lamp");

export const lampSetup = runtimeSetup({
  app: app({ id: "lamp", machines: { lamp: LampMachine } }),
});

export const Switch = () => {
  const actor = useActorByRef(lamp, {});
  const state = useView(actor, (snapshot) => snapshot.state);

  return <button {...handle(actor, { onClick: Lamp.E.Flip() })}>{state}</button>;
};

export const switchView = (
  <FlowProvider setup={lampSetup}>
    <Switch />
  </FlowProvider>
);

// Example: click it and read the state
export const interactSwitchView = async (container: HTMLElement) => {
  const button = container.querySelector("button");

  assert.ok(button);
  assert.equal(button.textContent, "OFF");

  await act(async () => {
    button.click();
  });

  assert.equal(button.textContent, "ON");
};

// Prose: TBD

// Example: show the Runtime's time
export const Clock = () => {
  const now = useNow("1 second");

  return <time>{now === null ? "waiting" : "ticking"}</time>;
};

export const clockView = (
  <FlowProvider setup={lampSetup}>
    <Clock />
  </FlowProvider>
);

// Example: read the rendered time
export const interactClockView = async (container: HTMLElement) => {
  assert.equal(container.querySelector("time")?.textContent, "ticking");
};

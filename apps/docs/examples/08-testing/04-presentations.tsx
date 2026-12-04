// Presentations and the UI bridge

// [!region full]
import assert from "node:assert/strict";
import { act } from "react";
import { actorRef, app, definition, machine, runtimeSetup } from "flow-state";
import { FlowProvider, handle, useActorByRef, useView } from "flow-state/react";
import { definePresentation, Story } from "flow-state/testing";

export const Switch = definition({
  id: "Docs/PresentationSwitch",
  states: ["OFF", "ON"],
  events: { Flip: {}, Reset: {} },
  memory: {},
});

export const SwitchMachine = machine(Switch, ({ S }) => ({
  default: S.OFF,
  states: {
    OFF: { on: { Flip: S.ON } },
    ON: { on: { Flip: S.OFF, Reset: S.OFF } },
  },
}));

export const switchActor = actorRef(SwitchMachine, "main");

export const switchSetup = runtimeSetup({
  app: app({ id: "presentation-switch", machines: { switch: SwitchMachine } }),
});

export const flipsOn = Story.app(switchSetup, {
  id: "switch/flips-on",
  fixtures: [],
  runRules: [],
})
  .ensure(switchActor)
  .send(switchActor, Switch.E.Flip())
  .checkpoint("on")
  .send(switchActor, Switch.E.Reset())
  .checkpoint("reset");

export const switchTour = definePresentation(flipsOn, {
  scenes: [
    { at: "on", caption: "User flips the switch on" },
    { at: "reset", caption: "Reset returns the switch to OFF" },
  ],
});

const ran = await flipsOn.run();

assert.equal(ran.checkpoints.on.read(switchActor)?.state, "ON");

assert.equal(ran.checkpoints.reset.read(switchActor)?.state, "OFF");

assert.equal(switchTour.scenes.length, 2);

function SwitchPanel() {
  const actor = useActorByRef(switchActor, {});
  const state = useView(actor, (snapshot) => snapshot.state);
  const flipProps = handle(actor, { onClick: Switch.E.Flip() });
  const badgeProps = handle.declare(actor, Switch.E.Reset());

  return (
    <div>
      <button data-testid="flip" {...flipProps}>
        {state}
      </button>
      <span data-testid="badge" {...badgeProps}>
        Status: {state}
      </span>
    </div>
  );
}

export const tourView = (
  <FlowProvider setup={switchSetup}>
    <SwitchPanel />
  </FlowProvider>
);

export const interactTourView = async (container: HTMLElement) => {
  const button = container.querySelector('[data-testid="flip"]');

  assert.ok(button instanceof HTMLButtonElement);
  assert.equal(button.textContent, "OFF");

  await act(async () => {
    button.click();
  });

  assert.equal(button.textContent, "ON");
};
// [!endregion full]

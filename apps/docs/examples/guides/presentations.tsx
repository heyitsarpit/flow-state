// Presentations guide
// [!region full]
import assert from "node:assert/strict";
import { act } from "react";
import { actorRef, app, definition, machine, runtimeSetup } from "flow-state";
import { handle, useActorByRef, useView } from "flow-state/react";
import {
  definePresentation,
  observe,
  play,
  Story,
  StoryFrame,
  type StoryFrameProps,
  StoryPlayer,
  type Rule,
} from "flow-state/testing";

export const Switch = definition({
  id: "Guide/PresentationSwitch",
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
  app: app({ id: "guide/presentations", machines: { switch: SwitchMachine } }),
});

// [!region presentation-def]
const startsOff: Rule = {
  rule: "Guide/StartsOff",
  broken: () => [],
};

const flips = Story.app(switchSetup, {
  id: "guide-switch/flips",
  fixtures: [],
  runRules: [startsOff],
})
  .ensure(switchActor)
  .checkpoint("before")
  .send(switchActor, Switch.E.Flip())
  .checkpoint("after");

export const switchTour = definePresentation(flips, {
  scenes: [{ at: "before", caption: "Switch starts off before the user flips it" }],
}); // [!code hl]
// [!endregion presentation-def]

// [!region switch-panel]
function SwitchPanel() {
  const actor = useActorByRef(switchActor, {});
  const state = useView(actor, (snap) => snap.state);

  const props = handle(
    actor,
    {
      onClick: Switch.E.Flip(),
      onKeyDown: Switch.E.Flip.from((event) => (event.key === "Enter" ? {} : null)), // [!code hl]
    },
    {
      onClick: (event) => {
        if (handle.presenting(event)) return;

        if (state === "ON") handle.skip(event);
      },
    },
  );

  return <button {...props}>{state}</button>;
}
// [!endregion switch-panel]

// [!region handle-declare]
function SwitchStatus() {
  const actor = useActorByRef(switchActor, {});
  const state = useView(actor, (snap) => snap.state);
  const badgeProps = handle.declare(actor, Switch.E.Reset()); // [!code hl]

  return (
    <div {...badgeProps}>
      <span>{state}</span>
      <button onClick={() => actor.send(Switch.E.Reset())}>Reset</button>
    </div>
  );
}
// [!endregion handle-declare]

// [!region story-player]
function TourStage() {
  return (
    <StoryPlayer
      presentation={switchTour} // [!code hl]
      onReport={() => undefined}
    >
      <SwitchPanel />
    </StoryPlayer>
  );
}

function SingleSnapshot({ frame }: StoryFrameProps) {
  return (
    <StoryFrame frame={frame}>
      <SwitchStatus />
    </StoryFrame>
  );
}
// [!endregion story-player]

// [!region vanilla-observe]
const startPlayer = (root: HTMLElement) =>
  play(switchTour, {
    root,
    mode: "autoplay",
    mount: (surface, el) => {
      const tracker = observe(surface); // [!code hl]
      const kinds: Array<string> = [];

      const stop = tracker.subscribe((record) => {
        kinds.push("sends" in record ? "Connection" : "Fired"); // → "Connection" | "Fired"
      });

      el.textContent = "Mounted";

      return () => {
        stop();
        el.replaceChildren();
      };
    },
    onReport: () => undefined,
  });
// [!endregion vanilla-observe]

export const presentationView = <TourStage />;

export const interactPresentationView = async (container: HTMLElement) => {
  assert.ok(container.innerHTML.length > 0);
  await act(async () => {
    const controller = startPlayer(container);
    controller.stop();
  });
  assert.ok(SingleSnapshot.name.length > 0);
};
// [!endregion full]

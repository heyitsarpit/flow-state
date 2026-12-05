// React guide
import { act } from "react";
import { ProofFailed } from "./parts/proof.ts";

// [!region full]
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useNow, useOnEmit, useView } from "flow-state/react";

// [!region cooldown-machine]
export const Cooldown = definition({
  id: "Guide/Cooldown",
  states: ["COOLING", "READY"],
  events: { Fail: {} },
  internalEvents: { Cooled: {} },
  emits: { Ready: {} },
  schedules: { cooldown: {} },
  memory: {},
});

export const CooldownMachine = machine(Cooldown, ({ S, E, emits }) => ({
  default: S.COOLING,
  states: {
    COOLING: {
      schedules: { cooldown: { schedule: "5 seconds", armOn: [Flow.entry], send: E.Cooled } },
      on: { Cooled: { target: S.READY, emit: [emits.Ready()] } },
    },
    READY: { on: { Fail: S.COOLING } },
  },
}));

export const cooldownActor = actorRef(CooldownMachine, "main");

export const cooldownSetup = runtimeSetup({
  app: app({ id: "guide/react-cooldown", machines: { cooldown: CooldownMachine } }),
});
// [!endregion cooldown-machine]

// [!region retry-banner]
function RetryBanner({ onReady }: { readonly onReady: () => void }) {
  const actor = useActorByRef(cooldownActor, {});
  const state = useView(actor, (snapshot) => snapshot.state); // [!code hl]

  useOnEmit(actor, { Ready: onReady });

  return <span>{state === "COOLING" ? "Cooling down" : "Ready"}</span>;
}
// [!endregion retry-banner]

// [!region status-clock]
function StatusClock() {
  const now = useNow("1 second"); // number | null // [!code hl]

  return <time>{now === null ? "" : new Date(now).toLocaleTimeString()}</time>;
}
// [!endregion status-clock]

// [!region cooldown-view]
export const cooldownView = (
  <FlowProvider setup={cooldownSetup}>
    <RetryBanner onReady={() => undefined} />
    <StatusClock />
  </FlowProvider>
);
// [!endregion cooldown-view]
// [!endregion full]

export const interactCooldownView = async (container: Element) => {
  await act(async () => {
    await Promise.resolve();
  });

  if (container.textContent.includes("Cooling down") === false)
    throw new ProofFailed({
      message: `the banner did not start cooling: ${container.textContent}`,
    });
};

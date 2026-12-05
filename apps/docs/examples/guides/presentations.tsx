// Presentations guide
import assert from "node:assert/strict";
import { act } from "react";
import { handle, useActorByRef, useView } from "flow-state/react";
import { definePresentation, observe, play, StoryPlayer } from "flow-state/testing";
import { Deposit, depositActor } from "../bank/index.ts";
import { lostDeposit } from "../bank/parts/stories.ts";
import { DepositOutcome } from "../bank/parts/views.tsx";

// [!region full]
// [!region presentation-def]
export const checkingTour = definePresentation(lostDeposit, {
  scenes: [{ at: "checking", caption: "The reply was lost, so the deposit is unconfirmed" }], // [!code hl]
});
// [!endregion presentation-def]

// [!region send-button]
function SendButton() {
  const actor = useActorByRef(depositActor, {});
  const open = useView(actor, (snap) => snap.state.startsWith("OPEN"));

  const props = handle(
    actor,
    {
      onClick: Deposit.E.Send({ cents: 500 }),
      onKeyDown: Deposit.E.Send.from((event) => (event.key === "Enter" ? { cents: 500 } : null)), // [!code hl]
    },
    {
      onClick: (event) => {
        if (handle.presenting(event)) return;

        if (!open) handle.skip(event);
      },
    },
  );

  return <button {...props}>Deposit $5</button>;
}
// [!endregion send-button]

// [!region handle-declare]
function UnsureNotice() {
  const actor = useActorByRef(depositActor, {});
  const state = useView(actor, (snap) => snap.state);
  const noticeProps = handle.declare(actor, Deposit.E.Dismiss()); // [!code hl]

  return (
    <div {...noticeProps}>
      <span>{state === "CHECKING" ? "Not confirmed yet" : "Nothing to confirm"}</span>
      <button onClick={() => actor.send(Deposit.E.Dismiss())}>Dismiss</button>
    </div>
  );
}
// [!endregion handle-declare]

// [!region story-player]
function TourStage() {
  return (
    <StoryPlayer presentation={checkingTour}>
      <SendButton />
      <UnsureNotice />
      <DepositOutcome />
    </StoryPlayer>
  );
}
// [!endregion story-player]

// [!region vanilla-observe]
const startPlayer = (root: HTMLElement) =>
  play(checkingTour, {
    root,
    mode: "autoplay",
    mount: (surface, el) => {
      const tracker = observe(surface); // [!code hl]

      const stop = tracker.subscribe((record) => {
        el.textContent = "sends" in record ? "Connection" : "Fired"; // → "Connection" | "Fired"
      });

      return () => {
        stop();
        el.replaceChildren();
      };
    },
  });
// [!endregion vanilla-observe]
// [!endregion full]

export const presentationView = <TourStage />;

export const interactPresentationView = async (container: HTMLElement) => {
  assert.ok(container.innerHTML.length > 0);
  await act(async () => {
    const controller = startPlayer(container);
    controller.stop();
  });
};

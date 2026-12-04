import { Option } from "effect";
import { check, GuardOutcome } from "flow-state";
import { FlowProvider, useActor, useActorByRef, useOnEmit, useView } from "flow-state/react";
import { act } from "react";
import { bankSetup, depositActor } from "../runtime.ts";
import { Deposit, MAIN_ACCOUNT, QuickPreset, QuickPresetMachine } from "./deposit.ts";

// [!region row-status]
export const rowStatus = (
  row: Option.Option<{
    readonly pending: boolean;
    readonly uncertain: boolean;
    readonly waiting: boolean;
  }>,
) =>
  Option.match(row, {
    onNone: () => "Idle",
    onSome: (r) => {
      if (r.pending) return "Pending";

      if (r.uncertain) return "Uncertain";

      if (r.waiting) return "Waiting";

      return "Done";
    },
  });
// [!endregion row-status]

// [!region preset-button]
export type PresetProps = {
  readonly cents: number;
  readonly disabled: boolean;
  readonly onPick: (cents: number) => void;
};

export function PresetButton({ cents, disabled, onPick }: PresetProps) {
  const preset = useActor(QuickPresetMachine, { props: { cents, disabled } }); // [!code hl]
  const state = useView(preset, (snapshot) => snapshot.state);
  const label = state === "ARMED" ? `Confirm $${cents / 100}?` : `$${cents / 100}`;

  useOnEmit(preset, { Picked: ({ cents: chosen }) => onPick(chosen) });

  return (
    <button disabled={disabled} onClick={() => preset.send(QuickPreset.E.Click())}>
      {label}
    </button>
  );
}
// [!endregion preset-button]

// [!region deposit-outcome]
export function DepositOutcome() {
  const actor = useActorByRef(depositActor, {});
  const state = useView(actor, (s) => s.state);
  const refusal = useView(actor, (s) => s.memory.refusalCode);
  const lastError = useView(actor, (s) => s.memory.lastError);

  if (state === "DONE") return <p>Deposited.</p>;

  if (state === "REFUSED")
    return (
      <div>
        <p>The bank refused it: {refusal}</p>
        <button onClick={() => actor.send(Deposit.E.Dismiss())}>Dismiss</button>
      </div>
    );

  if (state === "CHECKING")
    return (
      <div>
        <p>No answer from the bank ({lastError}). Your deposit may or may not have gone through.</p>
        <button onClick={() => actor.send(Deposit.E.CheckBalance())}>Check balance</button>
        <button onClick={() => actor.send(Deposit.E.Retry())}>Try again</button>
        <button onClick={() => actor.send(Deposit.E.Dismiss())}>Dismiss</button>
      </div>
    );

  return lastError === "" ? null : <p>Balance unavailable: {lastError}</p>;
}
// [!endregion deposit-outcome]

// [!region deposit-button]
export function DepositButton() {
  const actor = useActorByRef(depositActor, {});

  const status = useView(actor, (s) =>
    rowStatus(Deposit.O.deposit.get(s.operations, MAIN_ACCOUNT)),
  );

  const blocked = useView(
    actor,
    (s) => !GuardOutcome.$is("Allowed")(check(s, Deposit.E.Send({ cents: 500 }))), // [!code hl]
  );

  return (
    <div>
      <button disabled={blocked} onClick={() => actor.send(Deposit.E.Send({ cents: 500 }))}>
        {status === "Pending" ? "Depositing..." : "Deposit $5"}
      </button>
      <DepositOutcome />
    </div>
  );
}
// [!endregion deposit-button]

// [!region deposit-panel]
export function DepositPanel() {
  const actor = useActorByRef(depositActor, {});
  const balance = useView(actor, (s) => s.memory.balanceCents);
  const open = useView(actor, (s) => s.state.startsWith("OPEN"));

  return (
    <section>
      <p>Balance: ${balance / 100}</p>
      {[500, 1000].map((cents) => (
        <PresetButton
          key={cents}
          cents={cents}
          disabled={!open}
          onPick={(chosen) => actor.send(Deposit.E.Send({ cents: chosen }))}
        />
      ))}
      <DepositOutcome />
    </section>
  );
}
// [!endregion deposit-panel]

// [!region bank-view]
export const bankView = (
  <FlowProvider setup={bankSetup}>
    <DepositPanel />
  </FlowProvider>
);
// [!endregion bank-view]

export async function interactBankView(container: Element) {
  const preset = [...container.querySelectorAll("button")].find(
    (button) => button.textContent === "$5",
  );

  if (!preset) throw new Error("Expected the $5 PresetButton");

  await act(async () => {
    preset.click();
  });

  if (preset.textContent !== "Confirm $5?")
    throw new Error(`Expected armed PresetButton, got "${preset.textContent}"`);
}

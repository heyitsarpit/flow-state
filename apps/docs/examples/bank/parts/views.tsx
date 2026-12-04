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
  const label = state === "ARMED" ? `Confirm $${cents / 100}?` : `$${cents / 100}`; // → "$5" → "Confirm $5?"

  useOnEmit(preset, { Picked: ({ cents: chosen }) => onPick(chosen) });

  return (
    <button disabled={disabled} onClick={() => preset.send(QuickPreset.E.Click())}>
      {label}
    </button>
  );
}
// [!endregion preset-button]

// [!region deposit-button]
export function DepositButton() {
  const actor = useActorByRef(depositActor, {});
  const state = useView(actor, (s) => s.state); // [!code hl]

  const status = useView(actor, (s) =>
    rowStatus(Deposit.O.deposit.get(s.operations, MAIN_ACCOUNT)),
  );

  const blocked = useView(
    actor,
    (s) => !GuardOutcome.$is("Allowed")(check(s, Deposit.E.Send({ cents: 500 }))),
  );

  if (state === "CHECKING") return <p>Check account balance</p>; // [!code hl]

  return (
    <button disabled={blocked} onClick={() => actor.send(Deposit.E.Send({ cents: 500 }))}>
      {status === "Pending" ? "Depositing..." : "Deposit $5"}
    </button>
  );
}
// [!endregion deposit-button]

// [!region deposit-panel]
export function DepositPanel() {
  const actor = useActorByRef(depositActor, {});
  const state = useView(actor, (s) => s.state);
  const balance = useView(actor, (s) => s.memory.balanceCents);

  const status = useView(actor, (s) =>
    rowStatus(Deposit.O.deposit.get(s.operations, MAIN_ACCOUNT)),
  );

  const blocked = useView(
    actor,
    (s) => !GuardOutcome.$is("Allowed")(check(s, Deposit.E.Send({ cents: 500 }))),
  );

  return (
    <section>
      <p data-testid="state">{state}</p>
      <p data-testid="status">{status}</p>
      <p data-testid="balance">{balance}</p>
      <PresetButton
        cents={500}
        disabled={blocked}
        onPick={(cents) => actor.send(Deposit.E.Send({ cents }))}
      />
      <button
        type="button"
        disabled={blocked}
        onClick={() => actor.send(Deposit.E.Send({ cents: 500 }))}
      >
        {status === "Pending" ? "Depositing..." : "Deposit $5"}
      </button>
      {state === "CHECKING" && (
        <div>
          <button type="button" onClick={() => actor.send(Deposit.E.CheckBalance())}>
            Check Balance
          </button>
          <button type="button" onClick={() => actor.send(Deposit.E.Retry())}>
            Retry
          </button>
          <button type="button" onClick={() => actor.send(Deposit.E.Dismiss())}>
            Dismiss
          </button>
        </div>
      )}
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

export async function interactBankView(container: Element) {
  const buttons = [...container.querySelectorAll("button")];
  const preset = buttons.find((button) => button.textContent.includes("$5"));

  if (!preset) throw new Error("Expected $5 PresetButton");

  await act(async () => {
    preset.click();
  });

  if (!preset.textContent.includes("Confirm $5?")) {
    throw new Error(`Expected armed PresetButton, got "${preset.textContent}"`);
  }
}
// [!endregion bank-view]

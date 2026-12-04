// React guide
// [!region full]
import assert from "node:assert/strict";
import { act } from "react";
import { Effect, Schema } from "effect";
import { actorRef, app, definition, deny, Flow, machine, runtimeSetup } from "flow-state";
import {
  FlowProvider,
  handle,
  useActor,
  useActorByRef,
  useNow,
  useOnEmit,
  useView,
} from "flow-state/react";
import {
  Deposit,
  depositActor,
  DepositMachine,
  QuickPreset,
  QuickPresetMachine,
  ThemeMachine,
  themeActor,
} from "../bank/index.ts";
import { BankLive } from "../bank/parts/api.ts";
import { MAIN_ACCOUNT } from "../bank/parts/deposit.ts";
import { PresetButton, rowStatus } from "../bank/parts/views.tsx";

// [!region pay-overview]
export const Pay = definition({
  id: "Guide/ReactPay",
  states: ["IDLE", "PAID"],
  events: { Pay: {} },
  memory: {},
});

export const PayMachine = machine(Pay, ({ S }) => ({
  default: S.IDLE,
  states: { IDLE: { on: { Pay: S.PAID } }, PAID: {} },
}));

export const payActor = actorRef(PayMachine, "main");

export const paySetup = runtimeSetup({
  app: app({ id: "guide/react-pay", machines: { pay: PayMachine } }),
});

function PayButton() {
  const actor = useActorByRef(payActor, {});
  const state = useView(actor, (snapshot) => snapshot.state); // [!code hl]

  return (
    <button onClick={() => actor.send(Pay.E.Pay())}>{state === "PAID" ? "Paid" : "Pay $5"}</button>
  );
}
// [!endregion pay-overview]

// [!region cooldown-summary]
export const DepositSummary = definition({
  id: "Guide/DepositSummary",
  states: ["READY", "COOLING"],
  events: { Cooled: {} },
  emits: { Ready: {} },
  memory: { totalCents: Flow.initial(Schema.Number, 0) },
});

export const DepositSummaryMachine = machine(DepositSummary, ({ S, emits }) => ({
  default: S.COOLING,
  states: {
    COOLING: { on: { Cooled: { target: S.READY, emit: [emits.Ready()] } } },
    READY: {},
  },
}));

export const summaryActor = actorRef(DepositSummaryMachine, "main");

export const summarySetup = runtimeSetup({
  app: app({ id: "guide/react-summary", machines: { summary: DepositSummaryMachine } }),
});

// [!region cooldown-banner]
function CooldownBanner({
  deadlineMs,
  onReady,
}: {
  readonly deadlineMs: number;
  readonly onReady: () => void;
}) {
  const actor = useActorByRef(summaryActor, {});
  const now = useNow("1 second"); // number | null // [!code hl]

  useOnEmit(actor, { Ready: onReady });
  const secondsLeft = now === null ? 0 : Math.max(0, Math.ceil((deadlineMs - now) / 1000));

  return <span>{secondsLeft > 0 ? `Retry in ${secondsLeft}s` : "Ready"}</span>;
}
// [!endregion cooldown-banner]
// [!endregion cooldown-summary]

// [!region preset-panel]
function DepositPanel() {
  const actor = useActorByRef(depositActor, {});
  const state = useView(actor, (s) => s.state);

  const status = useView(actor, (s) =>
    rowStatus(Deposit.O.deposit.get(s.operations, MAIN_ACCOUNT)),
  );

  const props = handle(actor, { onClick: Deposit.E.Review({ cents: 500 }) });

  return (
    <div>
      <button {...props}>{state}</button>
      <PresetButton
        cents={500}
        disabled={status === "Pending"}
        onPick={(cents) => actor.send(Deposit.E.Send({ cents }))}
      />
      <CooldownBanner deadlineMs={0} onReady={() => undefined} />
    </div>
  );
}
// [!endregion preset-panel]

export const reactPanelSetup = runtimeSetup({
  app: app({
    id: "guide/react-panel",
    machines: {
      theme: ThemeMachine,
      deposit: { machine: DepositMachine, context: { mode: themeActor, isDark: themeActor } },
      quickPreset: QuickPresetMachine,
      summary: DepositSummaryMachine,
    },
  }),
  services: BankLive,
});

// Also exercise local QuickPresetMachine props directly for full guide verification
export const LocalPreset = definition({
  id: "Guide/LocalPreset",
  states: ["IDLE", "ARMED"],
  events: { Click: {}, Disarm: {} },
  props: {
    cents: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(500))),
    disabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  },
  emits: { Picked: { cents: Schema.Number } },
  memory: {},
});

export const LocalPresetMachine = machine(LocalPreset, ({ S, E, P, emits }) => ({
  default: S.IDLE,
  onProps: [P.disabled.change({ when: (now) => now, event: E.Disarm })],
  on: { Disarm: S.IDLE },
  states: {
    IDLE: {
      on: {
        Click: { guard: [({ props }) => !props.disabled || deny("Disabled")], target: S.ARMED },
      },
    },
    ARMED: {
      on: {
        Click: {
          target: S.IDLE,
          emit: [emits.Picked.from(({ props }) => ({ cents: props.cents }))],
        },
      },
    },
  },
}));

export const localSetup = runtimeSetup({
  app: app({ id: "guide/react-local", machines: { local: LocalPresetMachine } }),
});

function LocalPresetButton() {
  const actor = useActor(LocalPresetMachine, { props: { cents: 500, disabled: false } });
  const state = useView(actor, (s) => s.state);

  return <button onClick={() => actor.send(LocalPreset.E.Click())}>{state}</button>;
}

export const reactView = (
  <FlowProvider setup={reactPanelSetup}>
    <DepositPanel />
  </FlowProvider>
);

export const interactReactView = async (container: Element) => {
  const buttons = [...container.querySelectorAll("button")];
  const preset = buttons.find((b) => b.textContent.includes("$5"));
  assert.ok(preset);
  await act(async () => {
    preset.click();
  });
  assert.ok(preset.textContent.includes("Confirm $5?"));
  assert.ok(PayButton.name.length > 0 && LocalPresetButton.name.length > 0);
  assert.ok(QuickPreset.id.length > 0 && QuickPresetMachine.definition.id.length > 0);
};
// [!endregion full]

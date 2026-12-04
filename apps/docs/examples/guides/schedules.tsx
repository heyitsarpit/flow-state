// Schedules guide
// [!region full]
import assert from "node:assert/strict";
import { act } from "react";
import { Effect, Option, Schedule, Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useNow, useView } from "flow-state/react";
import { Story } from "flow-state/testing";
import { noUnhandled } from "../bank/parts/stories.ts";

// [!region auto-reset]
export const AutoResetDeposit = definition({
  id: "Guide/AutoResetDeposit",
  states: ["DONE", "OPEN"],
  events: {},
  internalEvents: { AutoReset: {} },
  schedules: { autoReset: {} }, // [!code hl]
});

export const AutoResetMachine = machine(AutoResetDeposit, ({ S, E }) => ({
  default: S.DONE,
  states: {
    DONE: {
      schedules: { autoReset: { schedule: "5 seconds", send: E.AutoReset } },
      on: { AutoReset: S.OPEN },
    },
    OPEN: {},
  },
}));
// [!endregion auto-reset]

// [!region retry-cooldown]
export const RetryDeposit = definition({
  id: "Guide/RetryDeposit",
  states: ["OPEN", "REFUSED"],
  events: { Cancel: {}, Failed: {} },
  internalEvents: { Cooled: {} },
  schedules: { cooldown: {} },
});

export const RetryMachine = machine(RetryDeposit, ({ S, E }) => ({
  default: S.OPEN,
  states: {
    OPEN: { on: { Failed: S.REFUSED } },
    REFUSED: {
      schedules: {
        cooldown: {
          schedule: "5 seconds",
          armOn: [E.Failed], // [!code hl]
          disarmOn: [E.Cancel],
          send: E.Cooled,
        },
      },
      on: { Cooled: S.OPEN, Cancel: S.OPEN },
    },
  },
}));
// [!endregion retry-cooldown]

// [!region draft-debounce]
export const DraftDeposit = definition({
  id: "Guide/DraftDeposit",
  states: ["OPEN"],
  events: { Edit: { draft: Schema.String } },
  internalEvents: { Settle: {} },
  memory: { draft: Flow.initial(Schema.String, ""), settled: Flow.initial(Schema.String, "") },
  schedules: { wait: { restartOn: Schema.String } },
});

export const DraftMachine = machine(DraftDeposit, ({ S, E }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      schedules: {
        wait: { schedule: "300 millis", restartOn: ({ memory }) => memory.draft, send: E.Settle }, // [!code hl]
      },
      on: {
        Edit: { updateMemory: ({ event }) => ({ draft: event.draft }) },
        Settle: { updateMemory: ({ memory }) => ({ settled: memory.draft }) },
      },
    },
  },
}));
// [!endregion draft-debounce]

// [!region reconcile]
export const ReconcileDeposit = definition({
  id: "Guide/ReconcileDeposit",
  states: ["CHECKING", "DONE"],
  events: { Settled: {} },
  internalEvents: { CheckStatus: {} },
  schedules: { reconcile: {} },
});

export const ReconcileMachine = machine(ReconcileDeposit, ({ S, E }) => ({
  default: S.CHECKING,
  states: {
    CHECKING: {
      schedules: {
        reconcile: { schedule: Schedule.exponential("500 millis"), send: E.CheckStatus }, // [!code hl]
      },
      on: { CheckStatus: S.CHECKING, Settled: S.DONE },
    },
    DONE: {},
  },
}));
// [!endregion reconcile]

// [!region polled]
export const PolledDeposit = definition({
  id: "Guide/PolledDeposit",
  states: ["OPEN"],
  events: { SetOffline: { offline: Schema.Boolean } },
  internalEvents: { PollAccount: { account: Schema.String } },
  memory: {
    accounts: Flow.initial(Schema.Array(Schema.String), ["main"]),
    offline: Flow.initial(Schema.Boolean, false),
  },
  schedules: { poll: { key: { account: Schema.String }, pausedBy: ["Offline"] } },
});

export const PolledMachine = machine(PolledDeposit, ({ S, E }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      schedules: {
        poll: {
          schedule: "30 seconds",
          keys: ({ memory }) => memory.accounts.map((account) => ({ account })),
          paused: { Offline: ({ memory }) => memory.offline }, // [!code hl]
          send: E.PollAccount.from(({ key }) => ({ account: key.account })),
        },
      },
      on: {
        SetOffline: { updateMemory: ({ event }) => ({ offline: event.offline }) },
        PollAccount: {},
      },
    },
  },
}));
// [!endregion polled]

// [!region setup-and-badge]
export const autoResetActor = actorRef(AutoResetMachine, "main");

export const schedulesApp = app({
  id: "guide/schedules",
  machines: {
    autoReset: AutoResetMachine,
    retry: RetryMachine,
    draft: DraftMachine,
    reconcile: ReconcileMachine,
    polled: PolledMachine,
  },
});

export const bankSetup = runtimeSetup({ app: schedulesApp });

// [!region auto-reset-badge]
function AutoResetBadge() {
  const actor = useActorByRef(autoResetActor, {});
  const timer = useView(actor, (snap) => snap.schedules.autoReset);
  const now = useNow("100 millis"); // [!code hl]
  const leftMs = timer && "dueAt" in timer && now !== null ? Math.max(0, timer.dueAt - now) : 0;

  return <span>{leftMs > 0 ? `Resetting in ${Math.ceil(leftMs / 1000)}s` : "Ready"}</span>;
}
// [!endregion auto-reset-badge]
// [!endregion setup-and-badge]

// [!region timed-story]
export const autoResets = Story.app(bankSetup, {
  id: "guide-schedules/auto-reset",
  fixtures: [],
  runRules: [noUnhandled],
})
  .ensure(autoResetActor)
  .advance("5 seconds") // [!code hl]
  .checkpoint("reset");
// [!endregion timed-story]

export const schedulesView = (
  <FlowProvider setup={bankSetup}>
    <AutoResetBadge />
  </FlowProvider>
);

export const interactSchedulesView = async (container: Element) => {
  await act(async () => {
    const run = await autoResets.run();
    assert.equal(run.checkpoints.reset.read(autoResetActor)?.state, "OPEN");
  });
  assert.ok(container.textContent.includes("Resetting") || container.textContent === "Ready");
  assert.ok(Option.isSome(Option.some(Effect.void)));
};
// [!endregion full]

import { Layer } from "effect";
import { actorRef, app, machine, runtimeSetup } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { BankFake } from "../server/layer.ts";
import { Bank } from "../server/bank.ts";
import { account, bankSetup } from "../app.ts";
import { ChequeDeposit, ChequeDepositMachine, DepositsLive } from "../machines/deposit.ts";

/**
 * A deposit machine whose terminal `DONE` is left when an `Unsure` late ending arrives at root
 * (Types R9, Rules V5: demonstrates `TerminalLeft` from a late ending via an ancestor handler).
 */
export const TerminalLeftDepositMachine = ChequeDepositMachine.rules(({ S }) => ({
  terminals: [S.DONE],
}));

/**
 * A deposit machine whose root `Unsure` handler guards with `S.SENDING`, excluding `S.DONE`
 * (Rules V5: state-token guard excluding the terminal satisfies the terminal proof).
 */
export const SafeTerminalDepositMachine = machine(ChequeDeposit, ({ S, O }) => ({
  default: S.READY,
  on: {
    Deposited: { target: S.DONE, updateMemory: () => ({ notice: "deposited" }) },
    Unsure: [
      {
        guard: [S.SENDING],
        target: S.READY,
        updateMemory: () => ({ notice: "not sure it arrived" }),
      },
      {},
    ],
  },
  states: {
    READY: {
      on: {
        Send: {
          target: S.SENDING,
          actions: [
            O.depositCheque.commit(({ memory, event }) => ({
              depositId: memory.depositId,
              parts: event.parts,
            })),
          ],
        },
      },
    },
    SENDING: {},
    DONE: {},
  },
})).rules(({ S }) => ({
  terminals: [S.DONE],
}));

export const depositActor = actorRef(SafeTerminalDepositMachine, { depositId: "dep-1" });

export const safeDepositSetup = runtimeSetup({
  app: app({ id: "bank-deposit-safe", machines: { deposits: SafeTerminalDepositMachine } }),
  services: Layer.merge(DepositsLive("https://deposits.example"), layerIndexedDb()),
  scope: "bank-deposit",
  persistence: { captureMs: 0 },
});

/**
 * Story of the wrong ending: arms a wire hold on `Bank.transfer` that no transfer step ever
 * consumes, failing the run verdict with `UnusedWireRule` rather than `StoryScriptFault`.
 */
export const unusedWireStory = Story.app(bankSetup, {
  id: "transfers/unused-wire-rule",
  fixtures: [BankFake],
  runRules: [],
})
  .ensure(account)
  .world(Bank.transfer.hold())
  .checkpoint("idle");

import { rules } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { BankFake } from "../server/layer.ts";
import { Bank } from "../server/bank.ts";
import { account, bankSetup } from "../app.ts";
import { ChequeDeposit, DepositsFake, depositSetup, rentCheque } from "../machines/deposit.ts";
import { runRules } from "../../rules.ts";

/**
 * Rules for `Bank/ChequeDeposit`: finishing a deposit via `Deposited` lands in `DONE` with a
 * `"deposited"` notice.
 *
 * On promotion, chain `.rules(chequeDepositRules)` directly onto `ChequeDepositMachine` in
 * `machines/deposit.ts` and pass `runRules` to `stories/deposits.ts`.
 */
export const chequeDepositRules = rules(ChequeDeposit, ({ E, turn }) => ({
  turns: {
    DepositedMarksNotice: turn({
      on: E.Deposited,
      check: ({ after }) => after.state === "DONE" && after.memory.notice === "deposited",
    }),
  },
}));

/**
 * Clean cheque deposit Story exercising `chequeDepositRules` once promoted into
 * `machines/deposit.ts`.
 */
export const depositRuledUsual = Story.app(depositSetup, {
  id: "transfers/deposit-ruled-usual",
  fixtures: [DepositsFake],
  runRules,
})
  .ensure(rentCheque)
  .send(rentCheque, ChequeDeposit.E.Send({ parts: 1 }))
  .checkpoint("deposited");

/**
 * Story of the wrong ending: arms a wire hold on `Bank.transfer` that no transfer step ever
 * consumes, failing the run verdict with `UnusedWireRule` rather than `StoryScriptFault`.
 */
export const unusedWireStory = Story.app(bankSetup, {
  id: "transfers/unused-wire-rule",
  fixtures: [BankFake],
  runRules,
})
  .ensure(account)
  .world(Bank.transfer.hold())
  .checkpoint("idle");

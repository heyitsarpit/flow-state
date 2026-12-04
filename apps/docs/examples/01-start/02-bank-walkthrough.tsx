// Bank walkthrough

import assert from "node:assert/strict";
import { definePresentation, ruleCoverage } from "flow-state/testing";
import { BankServer, depositActor } from "../bank/index.ts";
import { autoResets, lostDeposit } from "../bank/parts/stories.ts";

export {
  accountBalance,
  Balance,
  balanceFeed,
  BankApi,
  bankApp,
  bankSetup,
  BankFake,
  BankServer,
  Debounce,
  Declined,
  Deposit,
  deposit,
  depositActor,
  DepositMachine,
  NoResponse,
  QuickPreset,
  QuickPresetMachine,
  Theme,
  themeActor,
  ThemeMachine,
  VerifyCode,
} from "../bank/index.ts";

export { autoResets, lostDeposit } from "../bank/parts/stories.ts";

export { bankView, interactBankView } from "../bank/parts/views.tsx";

const timedRun = await autoResets.run();

assert.equal(timedRun.checkpoints.done.read(depositActor)?.state, "DONE");

assert.equal(timedRun.checkpoints.reset.read(depositActor)?.state, "OPEN.EDITING");

const lostRun = await lostDeposit.run();

assert.equal(lostRun.checkpoints.checking.read(BankServer).balance, 500);

assert.equal(lostRun.checkpoints.checking.read(depositActor)?.state, "CHECKING");

assert.ok(ruleCoverage([timedRun, lostRun]).total > 0);

export const depositTour = definePresentation(lostDeposit, {
  scenes: [{ at: "checking", caption: "Connection drops after the bank accepts the deposit" }],
});

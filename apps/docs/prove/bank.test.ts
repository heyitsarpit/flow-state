import { check, GuardOutcome } from "flow-state";
import { describe, expect, it } from "vite-plus/test";
import { depositActor } from "../examples/bank/index.ts";
import { Deposit, MAIN_ACCOUNT } from "../examples/bank/parts/deposit.ts";
import { BankServer } from "../examples/bank/parts/fake.ts";
import {
  autoResets,
  dismissesUnsure,
  doubleClickAbsorbed,
  idempotentRetry,
  lostDeposit,
  rechecksAfterThreeSeconds,
  reconcilesOnCheck,
  refusedAndDismissed,
  verifiesAndDeposits,
} from "../examples/bank/parts/stories.ts";
import { bankView, interactBankView, rowStatus } from "../examples/bank/parts/views.tsx";
import { prove } from "./prove.ts";

const BAD_EVIDENCE = [
  "SendTargetAbsent",
  "Unhandled",
  "InvalidInput",
  "InvalidUpdate",
  "InvalidKey",
  "Issue",
];

const assertCleanRun = (run: {
  readonly reports: ReadonlyArray<unknown>;
  readonly evidence: ReadonlyArray<{ readonly _tag: string }>;
}) => {
  expect(run.reports).toEqual([]);
  const bad = run.evidence.filter((item) => BAD_EVIDENCE.includes(item._tag));
  expect(bad).toEqual([]);
};

describe("canonical Bank module proof", () => {
  it("reaches CHECKING with Uncertain row when deposit response drops", async () => {
    const run = await lostDeposit.run();
    assertCleanRun(run);

    const checking = run.checkpoints.checking.read(depositActor);
    expect(checking?.state).toBe("CHECKING");
    expect(checking?.memory.lastCents).toBe(500);
    expect(
      checking ? rowStatus(Deposit.O.deposit.get(checking.operations, MAIN_ACCOUNT)) : "",
    ).toBe("Uncertain");
    expect(run.checkpoints.checking.read(BankServer).balance).toBe(500);
  });

  it("reconciles CHECKING -> DONE on CheckBalance when server settled", async () => {
    const run = await reconcilesOnCheck.run();
    assertCleanRun(run);

    expect(run.checkpoints.checking.read(depositActor)?.state).toBe("CHECKING");
    const done = run.checkpoints.done.read(depositActor);
    expect(done?.state).toBe("DONE");
    expect(done?.memory.balanceCents).toBe(500);
    expect(done ? rowStatus(Deposit.O.deposit.get(done.operations, MAIN_ACCOUNT)) : "").toBe(
      "Idle",
    );
  });

  it("reconciles CHECKING -> DONE on 3-second recheck schedule", async () => {
    const run = await rechecksAfterThreeSeconds.run();
    assertCleanRun(run);

    expect(run.checkpoints.checking.read(depositActor)?.state).toBe("CHECKING");
    const done = run.checkpoints.done.read(depositActor);
    expect(done?.state).toBe("DONE");
    expect(done?.memory.balanceCents).toBe(500);
  });

  it("retries CHECKING idempotently with attempt.id without double-crediting server", async () => {
    const run = await idempotentRetry.run();
    assertCleanRun(run);

    expect(run.checkpoints.checking.read(depositActor)?.state).toBe("CHECKING");
    const done = run.checkpoints.done.read(depositActor);
    expect(done?.state).toBe("DONE");
    expect(done?.memory.balanceCents).toBe(500);
    expect(run.checkpoints.done.read(BankServer).balance).toBe(500);

    const calls = run.checkpoints.done.read(BankServer.deposit);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.input.key).toBeDefined();
    expect(calls[1]?.input.key).toBe(calls[0]?.input.key);
    expect(Object.keys(run.checkpoints.done.read(BankServer).receipts)).toHaveLength(1);
  });

  it("auto-resets from DONE to OPEN.EDITING after 5 seconds", async () => {
    const run = await autoResets.run();
    assertCleanRun(run);

    expect(run.checkpoints.done.read(depositActor)?.state).toBe("DONE");
    expect(run.checkpoints.reset.read(depositActor)?.state).toBe("OPEN.EDITING");
  });

  it("absorbs a second Send while deposit is in flight via O.deposit.idle", async () => {
    const run = await doubleClickAbsorbed.run();
    assertCleanRun(run);

    const pending = run.checkpoints.pending.read(depositActor);
    expect(pending?.state).toBe("OPEN.EDITING");
    expect(pending ? rowStatus(Deposit.O.deposit.get(pending.operations, MAIN_ACCOUNT)) : "").toBe(
      "Pending",
    );
    expect(
      pending ? GuardOutcome.$is("Allowed")(check(pending, Deposit.E.Send({ cents: 500 }))) : true,
    ).toBe(false);

    const done = run.checkpoints.done.read(depositActor);
    expect(done?.state).toBe("DONE");
    expect(done?.memory.balanceCents).toBe(500);
    expect(run.checkpoints.done.read(BankServer).balance).toBe(500);
    expect(run.checkpoints.done.read(BankServer.deposit)).toHaveLength(1);
  });

  it("completes VerifyCode subroutine from VERIFYING to DONE and allows Dismiss from CHECKING", async () => {
    const verifiedRun = await verifiesAndDeposits.run();
    assertCleanRun(verifiedRun);
    expect(verifiedRun.checkpoints.retriedCode.read(depositActor)?.state).toBe(
      "VERIFYING.AWAITING",
    );
    expect(verifiedRun.checkpoints.done.read(depositActor)?.state).toBe("DONE");
    expect(verifiedRun.checkpoints.done.read(BankServer).balance).toBe(500);

    const dismissedRun = await dismissesUnsure.run();
    assertCleanRun(dismissedRun);
    const dismissed = dismissedRun.checkpoints.dismissed.read(depositActor);
    expect(dismissed?.state).toBe("OPEN.EDITING");
    expect(
      dismissed ? rowStatus(Deposit.O.deposit.get(dismissed.operations, MAIN_ACCOUNT)) : "",
    ).toBe("Idle");
  });

  it("refuses a deposit over the limit, then Dismiss reopens editing", async () => {
    const run = await refusedAndDismissed.run();
    assertCleanRun(run);

    const refused = run.checkpoints.refused.read(depositActor);
    expect(refused?.state).toBe("REFUSED");
    expect(refused?.memory.refusalCode).toBe("limit");
    expect(run.checkpoints.dismissed.read(depositActor)?.state).toBe("OPEN.EDITING");
    expect(run.checkpoints.dismissed.read(BankServer).balance).toBe(0);
  });

  it("mounts and interacts with bankView React panel cleanly", async () => {
    const ran = await prove("bank/parts/views.tsx", { bankView, interactBankView });
    expect(ran).toEqual(["bankView: element mounted"]);
  });
});

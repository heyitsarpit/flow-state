import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { checked } from "../rules/rules.ts";
import { FlowError, ReadRow, definition, Flow } from "../../src/index.ts";
import { BalanceCard } from "../../fixtures/transfers/machines/balance-card.ts";
import { depositTracked } from "../../fixtures/transfers/pending/deposit-contracts.ts";
import { card } from "../../fixtures/transfers/app.ts";
import { readAfterWrite } from "../../fixtures/transfers/stories/balance.ts";

describe("Operations O3: unknown: record form routes each Unknown reason tag and requires otherwise", () => {
  it("Operations O3: routes Outcome with progress, Restored after reload, Cancelled -> ignore, Interrupted, StillUnknown, Defect, and StorageFailure", async () => {
    const { reasonsActor, unknownReasonsStory, storageFailureUnknownStory } =
      await import("../../fixtures/transfers/pending/deposit-reasons.ts");

    const run = checked(await unknownReasonsStory.run());

    const afterOutcome = run.checkpoints.afterOutcomeUnknown.read(reasonsActor);

    expect(afterOutcome?.memory.lastLog).toBe("unknown:Outcome");
    expect(afterOutcome?.memory.lastProgress).toBe(0.5);

    const afterCancel = run.checkpoints.afterCancelledIgnore.read(reasonsActor);

    expect(afterCancel?.memory.lastLog).toBe("unknown:Outcome");
    expect(run.evidence.filter((e) => e._tag === "Unhandled")).toEqual([]);
    expect(run.evidence.filter((e) => e._tag === "Delivered" && e.event === "Cancelled")).toEqual(
      [],
    );

    const afterReload = run.checkpoints.afterReload.read(reasonsActor);

    expect(afterReload?.memory.lastLog).toBe("restored:dep-restore");
    expect(afterReload?.memory.restoredDepositId).toBe("dep-restore");

    const afterDefect = run.checkpoints.afterDefect.read(reasonsActor);

    expect(afterDefect?.memory.lastLog).toBe("defect:Defect");

    const afterInterrupted = run.checkpoints.afterInterrupted.read(reasonsActor);

    expect(afterInterrupted?.memory.lastLog).toBe("other:Interrupted");

    const afterStill = run.checkpoints.afterStillUnknown.read(reasonsActor);

    expect(afterStill?.memory.sendLog).toBe("still:StillUnknown");

    const afterAckRefused = run.checkpoints.afterAckRefused.read(reasonsActor);

    expect(afterAckRefused?.memory.storageNotSentWhy).toBe("StorageFailure");
    expect(afterAckRefused?.memory.storageAttemptPresent).toBe(true);

    const afterRestored = run.checkpoints.afterQueueRestored.read(reasonsActor);

    expect(afterRestored?.memory.restoredWhy).toBe("Restored");
    expect(afterRestored?.memory.restoredAttemptPresent).toBe(false);

    const storeRun = checked(await storageFailureUnknownStory.run());

    expect(storeRun.checkpoints.afterStorageFailure.read(reasonsActor)?.memory.lastLog).toBe(
      "storage:StorageFailure",
    );
  });

  it("Operations O3: Story of the wrong ending — missing otherwise and non-uncertain targets throw FlowError with exact diagnostics", () => {
    const BadDef = definition({
      id: "Bank/WrongEndingTargets",
      states: ["READY"],
      events: {},
      internalEvents: {
        Done: {},
        Declined: {},
        Bad: {},
        Unsure: Flow.uncertain({}),
        Still: Flow.uncertain({}),
      },
    });

    const validConfig = {
      id: "Bank/ValidUnknownRecord",
      states: ["READY"] as const,
      events: {},
      internalEvents: {
        Done: {},
        Declined: {},
        Unsure: Flow.uncertain({}),
        Still: Flow.uncertain({}),
      },
      operations: ({ E }: typeof BadDef) => ({
        dep: depositTracked.outcomes({
          success: E.Done,
          failure: { Declined: Flow.ignore },
          unknown: { Restored: E.Unsure, otherwise: E.Still },
        }),
      }),
    };

    expect(() => definition(validConfig)).not.toThrow();

    const readFlowError = (fn: () => unknown) => {
      try {
        fn();
        return undefined;
      } catch (err) {
        return err;
      }
    };

    const missingErr = readFlowError(() =>
      definition({
        id: "Bank/MissingOtherwise",
        states: ["READY"],
        events: {},
        internalEvents: { Done: {}, Declined: {}, Unsure: Flow.uncertain({}) },
        operations: ({ E }) => ({
          dep: depositTracked.outcomes({
            success: E.Done,
            failure: { Declined: E.Declined },
            unknown: { Cancelled: E.Unsure },
          }),
        }),
      }),
    );

    expect(missingErr).toBeInstanceOf(FlowError);
    if (missingErr instanceof FlowError) {
      expect(missingErr.code).toBe("InvalidConfiguration");
      expect(missingErr.diagnostics[0]?.code).toBe("InvalidConfiguration");
      expect(missingErr.diagnostics[0]?.path).toEqual(["operations", "dep", "unknown"]);
      expect(missingErr.diagnostics[0]?.summary.toLowerCase()).toContain("otherwise");
    }

    const badTargetErr = readFlowError(() =>
      definition({
        id: "Bank/NonUncertainTarget",
        states: ["READY"],
        events: {},
        internalEvents: { Done: {}, Declined: {}, Bad: {}, Still: Flow.uncertain({}) },
        operations: ({ E }) => ({
          dep: depositTracked.outcomes({
            success: E.Done,
            failure: { Declined: E.Declined },
            unknown: { Cancelled: E.Bad, otherwise: E.Still },
          }),
        }),
      }),
    );

    expect(badTargetErr).toBeInstanceOf(FlowError);
    if (badTargetErr instanceof FlowError) {
      expect(badTargetErr.code).toBe("UnknownNotUncertain");
      expect(badTargetErr.diagnostics[0]?.code).toBe("UnknownNotUncertain");
      expect(badTargetErr.diagnostics[0]?.path).toEqual(["operations", "dep", "unknown"]);
    }

    const badOtherwiseErr = readFlowError(() =>
      definition({
        id: "Bank/NonUncertainOtherwise",
        states: ["READY"],
        events: {},
        internalEvents: { Done: {}, Declined: {}, Bad: {} },
        operations: ({ E }) => ({
          dep: depositTracked.outcomes({
            success: E.Done,
            failure: { Declined: E.Declined },
            unknown: { otherwise: E.Bad },
          }),
        }),
      }),
    );

    expect(badOtherwiseErr).toBeInstanceOf(FlowError);
    if (badOtherwiseErr instanceof FlowError) {
      expect(badOtherwiseErr.code).toBe("UnknownNotUncertain");
      expect(badOtherwiseErr.diagnostics[0]?.code).toBe("UnknownNotUncertain");
      expect(badOtherwiseErr.diagnostics[0]?.path).toEqual(["operations", "dep", "unknown"]);
    }
  });

  it("Operations O3: reject attempt arrives, Disposed unknown lands, and Flow.ignore settles failure/notSent without Delivered or Turn", async () => {
    const { ignoredAndLifecycleReasonsStory, reasonsActor } =
      await import("../../fixtures/transfers/pending/deposit-reasons.ts");

    const run = checked(await ignoredAndLifecycleReasonsStory.run());

    const doneSnap = run.checkpoints.afterDone.read(reasonsActor);

    expect(doneSnap?.memory.lastLog).toBe("done:dep-done");
    expect(doneSnap?.memory.lastAttemptId.length).toBeGreaterThan(0);

    const totalTurns = run.evidence.filter((e) => e._tag === "Turn").length;

    // 4 Deposit command turns + 1 DepositDone + 2 RejectSend command turns + 1 RejectNotSent + 1 SendDone = 9 turns;
    // Declined, StorageFailure notSent, and Disposed take 0 turns.
    expect(totalTurns).toBe(9);

    const rejectSnap = run.checkpoints.afterRejectNotSent.read(reasonsActor);

    expect(rejectSnap?.memory.rejectNotSentWhy).toBe("Rejected");
    expect(rejectSnap?.memory.rejectAttemptPresent).toBe(false);
    expect(run.checkpoints.afterDisposed.unsettled).toEqual([
      expect.objectContaining({
        lanes: [
          expect.objectContaining({
            operation: "depositTracked",
            state: "Held",
          }),
        ],
      }),
    ]);

    expect(run.evidence.filter((e) => e._tag === "Unhandled")).toEqual([]);
    expect(
      run.evidence.some(
        (e) => e._tag === "Ended" && e.operation === "depositTracked" && e.channel === "failure",
      ),
    ).toBe(true);
    expect(
      run.evidence.some(
        (e) => e._tag === "Ended" && e.operation === "depositTracked" && e.channel === "notSent",
      ),
    ).toBe(true);
    expect(
      run.evidence.some(
        (e) =>
          e._tag === "Ended" &&
          e.operation === "depositTracked" &&
          e.channel === "unknown" &&
          e.reason === "Disposed",
      ),
    ).toBe(true);
    expect(
      run.evidence.filter(
        (e) =>
          e._tag === "Delivered" && e.operation === "depositTracked" && e.event !== "DepositDone",
      ),
    ).toEqual([]);
  });

  it("Operations O6: O.x.get reads ReadRow from BalanceCard snapshot", async () => {
    const run = checked(await readAfterWrite.run());
    const snap = run.checkpoints.settled.read(card);

    expect(snap).toBeDefined();
    if (snap === undefined) return;

    const rowOpt = BalanceCard.O.available.get(snap.operations, { account: "acct-1" });

    expect(Option.isSome(rowOpt)).toBe(true);
    if (Option.isSome(rowOpt)) {
      expect(ReadRow.$is("Ready")(rowOpt.value)).toBe(true);
    }
  });
});

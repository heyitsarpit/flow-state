import { describe, expect, it } from "vite-plus/test";
import { checked } from "../rules/rules.ts";
import { findingsOf } from "../../src/host/testing/index.ts";
import { definition, Flow, machine } from "../../src/index.ts";
import {
  depositTracked,
  makeDepositReasonsApp,
  makeReadLookupApp,
} from "../../fixtures/transfers/pending/deposit-reasons.ts";

describe("Operations O3: unknown: record form routes each Unknown reason tag and requires otherwise", () => {
  it("Operations O3: routes Outcome with progress, Restored, Cancelled -> ignore, and otherwise", async () => {
    const { reasonsActor, unknownReasonsStory } = makeDepositReasonsApp();
    const run = checked(await unknownReasonsStory.run());

    const afterOutcome = run.checkpoints.afterOutcomeUnknown.read(reasonsActor);

    expect(afterOutcome?.memory.lastLog).toBe("unknown:Outcome");
    expect(afterOutcome?.memory.lastProgress).toBe(1);

    const afterCancel = run.checkpoints.afterCancelledIgnore.read(reasonsActor);

    expect(afterCancel?.memory.lastLog).toBe("unknown:Outcome");
    expect(run.evidence.filter((e) => e._tag === "Unhandled")).toEqual([]);

    const afterOtherwise = run.checkpoints.afterOtherwise.read(reasonsActor);

    expect(afterOtherwise?.memory.lastLog).toBe("other:Interrupted");

    const afterRestored = run.checkpoints.afterQueueRestored.read(reasonsActor);

    expect(afterRestored?.memory.restoredWhy).toBe("Restored");
  });

  it("Operations O3: Story of the wrong ending — refuses missing otherwise and non-uncertain record target", () => {
    const ValidDef = definition({
      id: "Transfers/ValidUnknownRecord",
      states: ["READY"],
      events: {},
      internalEvents: {
        Done: {},
        Declined: {},
        Unsure: Flow.uncertain({}),
        Still: Flow.uncertain({}),
      },
      operations: ({ E }) => ({
        dep: depositTracked.outcomes({
          success: E.Done,
          failure: { Declined: E.Declined },
          unknown: {
            Restored: E.Unsure,
            otherwise: E.Still,
          },
        }),
      }),
    });

    const validMachine = machine(ValidDef, ({ S }) => ({ default: S.READY }));

    const MissingOtherwise = definition({
      id: "Transfers/MissingOtherwise",
      states: ["READY"],
      events: {},
      internalEvents: { Done: {}, Declined: {}, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        // @ts-expect-error Operations O3: unknown record requires otherwise
        dep: depositTracked.outcomes({
          success: E.Done,
          failure: { Declined: E.Declined },
          // runtime test intentionally omits `otherwise` on `unknown:` record
          unknown: { Cancelled: E.Unsure },
        }),
      }),
    });

    const missingOtherwiseMachine = machine(MissingOtherwise, ({ S }) => ({ default: S.READY }));

    const NonUncertainTarget = definition({
      id: "Transfers/NonUncertainTarget",
      states: ["READY"],
      events: {},
      internalEvents: { Done: {}, Declined: {}, Bad: {}, Still: Flow.uncertain({}) },
      operations: ({ E }) => ({
        dep: depositTracked.outcomes({
          success: E.Done,
          failure: { Declined: E.Declined },
          unknown: {
            // @ts-expect-error Operations O3: target must be Flow.uncertain or Flow.ignore
            Cancelled: E.Bad,
            otherwise: E.Still,
          },
        }),
      }),
    });

    const nonUncertainMachine = machine(NonUncertainTarget, ({ S }) => ({ default: S.READY }));

    const NonUncertainOtherwise = definition({
      id: "Transfers/NonUncertainOtherwise",
      states: ["READY"],
      events: {},
      internalEvents: { Done: {}, Declined: {}, Bad: {} },
      operations: ({ E }) => ({
        dep: depositTracked.outcomes({
          success: E.Done,
          failure: { Declined: E.Declined },
          unknown: {
            // @ts-expect-error Operations O3: otherwise must be Flow.uncertain or Flow.ignore
            otherwise: E.Bad,
          },
        }),
      }),
    });

    const badOtherwiseMachine = machine(NonUncertainOtherwise, ({ S }) => ({ default: S.READY }));

    const missingRefusals = findingsOf(missingOtherwiseMachine);
    const badTargetRefusals = findingsOf(nonUncertainMachine);
    const badOtherwiseRefusals = findingsOf(badOtherwiseMachine);

    expect(findingsOf(validMachine)).toEqual([]);
    expect(missingRefusals.some((r) => r.summary.toLowerCase().includes("otherwise"))).toBe(true);
    expect(badTargetRefusals.some((r) => r.code === "UnknownNotUncertain")).toBe(true);
    expect(badOtherwiseRefusals.some((r) => r.code === "UnknownNotUncertain")).toBe(true);
  });

  it("Operations O3: Flow.ignore on failure, read failure, and notSent settles without machine turn or Unhandled", async () => {
    const { ignoredFailureAndNotSentStory, reasonsActor } = makeDepositReasonsApp();
    const run = checked(await ignoredFailureAndNotSentStory.run());

    expect(run.evidence.filter((e) => e._tag === "Unhandled")).toEqual([]);
    expect(run.checkpoints.afterDone.read(reasonsActor)?.memory.lastLog).toBe("done:dep-done");
    expect(
      run.evidence.some(
        (e) => e._tag === "Ended" && e.operation === "depositTracked" && e.channel === "failure",
      ),
    ).toBe(true);
  });

  it("Operations O6: O.x.get reads ReadRow for keyed read outcome", async () => {
    const { BalanceView, story, viewer } = makeReadLookupApp();
    const run = checked(await story.run());
    const snap = run.checkpoints.afterLookup.read(viewer);

    expect(snap).toBeDefined();
    if (snap === undefined) return;

    const readRow = (
      BalanceView.O.available as unknown as {
        readonly get: (ops: typeof snap.operations, key: { readonly account: string }) => unknown;
      }
    ).get(snap.operations, { account: "checking" });

    expect(readRow).toBeDefined();
  });
});

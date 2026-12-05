import { Data, Effect, Layer, Option, Predicate, Result, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Store } from "../../src/host/persistence.ts";
import { Story, turnsOf } from "../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  FlowError,
  machine,
  Outcome,
  ReadRow,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";
import { loose } from "../../src/test/loose.ts";
import { BalanceCard } from "../../fixtures/transfers/machines/balance-card.ts";
import { depositTracked } from "../../fixtures/transfers/operations/deposit-contracts.ts";
import { card } from "../../fixtures/transfers/app.ts";
import { readAfterWrite } from "../../fixtures/transfers/stories/balance.ts";
import { Evidence } from "../../src/host/internals.ts";

describe("Operations O3: unknown: record form routes each Unknown reason tag and requires otherwise", () => {
  it("Operations O3: routes Outcome with progress, Restored after reload, Cancelled -> ignore, Interrupted, StillUnknown, Defect, and StorageFailure", async () => {
    const { reasonsActor, unknownReasonsStory, storageFailureUnknownStory } =
      await import("../../fixtures/transfers/stories/deposit-reasons.ts");

    const run = await unknownReasonsStory.run();

    const afterOutcome = run.checkpoints.afterOutcomeUnknown.read(reasonsActor);

    expect(afterOutcome?.memory.lastLog).toBe("unknown:Outcome");
    expect(afterOutcome?.memory.lastProgress).toBe(0.5);

    const afterCancel = run.checkpoints.afterCancelledIgnore.read(reasonsActor);

    expect(afterCancel?.memory.lastLog).toBe("unknown:Outcome");
    expect(run.evidence.filter(Evidence.$is("Unhandled"))).toEqual([]);
    expect(
      run.evidence.some(
        (e) =>
          Evidence.$is("Ended")(e) &&
          e.operation === "depositTracked" &&
          e.channel === "unknown" &&
          e.reason === "Cancelled",
      ),
    ).toBe(true);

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

    const storeRun = await storageFailureUnknownStory.run();

    expect(storeRun.checkpoints.afterStorageFailure.read(reasonsActor)?.memory.lastLog).toBe(
      "storage:StorageFailure",
    );
  });

  it("Operations O3: Story of the wrong ending — missing otherwise and non-uncertain targets throw FlowError with exact diagnostics", () => {
    expect(() =>
      definition({
        id: "Bank/ValidUnknownRecord",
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
            failure: { Declined: Flow.ignore },
            unknown: { Restored: E.Unsure, otherwise: E.Still },
          }),
        }),
      }),
    ).not.toThrow();

    const readFlowError = (fn: () => unknown) => {
      const outcome = Result.try({ try: fn, catch: (err) => err });

      return Result.isFailure(outcome) ? outcome.failure : undefined;
    };

    const missingErr = readFlowError(() =>
      definition({
        id: "Bank/MissingOtherwise",
        states: ["READY"],
        events: {},
        internalEvents: { Done: {}, Declined: {}, Unsure: Flow.uncertain({}) },
        operations: ({ E }) => ({
          dep: depositTracked.outcomes(
            loose({
              success: E.Done,
              failure: { Declined: E.Declined },
              unknown: { Cancelled: E.Unsure },
            }),
          ),
        }),
      }),
    );

    expect(missingErr instanceof FlowError).toBe(true);

    if (missingErr instanceof FlowError) {
      expect(missingErr.code).toBe("InvalidConfiguration");
      expect(missingErr.diagnostics[0].code).toBe("InvalidConfiguration");
      expect(missingErr.diagnostics[0].path).toEqual(["operations", "dep", "unknown"]);
      expect(missingErr.diagnostics[0].summary.toLowerCase()).toContain("otherwise");
    }

    const badTargetErr = readFlowError(() =>
      definition({
        id: "Bank/NonUncertainTarget",
        states: ["READY"],
        events: {},
        internalEvents: { Done: {}, Declined: {}, Bad: {}, Still: Flow.uncertain({}) },
        operations: ({ E }) => ({
          dep: depositTracked.outcomes(
            loose({
              success: E.Done,
              failure: { Declined: E.Declined },
              unknown: { Cancelled: E.Bad, otherwise: E.Still },
            }),
          ),
        }),
      }),
    );

    expect(badTargetErr instanceof FlowError).toBe(true);

    if (badTargetErr instanceof FlowError) {
      expect(badTargetErr.code).toBe("UnknownNotUncertain");
      expect(badTargetErr.diagnostics[0].code).toBe("UnknownNotUncertain");
      expect(badTargetErr.diagnostics[0].path).toEqual(["operations", "dep", "unknown"]);
    }

    const badOtherwiseErr = readFlowError(() =>
      definition({
        id: "Bank/NonUncertainOtherwise",
        states: ["READY"],
        events: {},
        internalEvents: { Done: {}, Declined: {}, Bad: {} },
        operations: ({ E }) => ({
          dep: depositTracked.outcomes(
            loose({
              success: E.Done,
              failure: { Declined: E.Declined },
              unknown: { otherwise: E.Bad },
            }),
          ),
        }),
      }),
    );

    expect(badOtherwiseErr instanceof FlowError).toBe(true);

    if (badOtherwiseErr instanceof FlowError) {
      expect(badOtherwiseErr.code).toBe("UnknownNotUncertain");
      expect(badOtherwiseErr.diagnostics[0].code).toBe("UnknownNotUncertain");
      expect(badOtherwiseErr.diagnostics[0].path).toEqual(["operations", "dep", "unknown"]);
    }
  });

  it("Operations O3: reject attempt arrives, Disposed unknown lands, and Flow.ignore settles failure/notSent without Delivered or Turn", async () => {
    const { DepositReasons, ignoredAndLifecycleReasonsStory, reasonsActor } =
      await import("../../fixtures/transfers/stories/deposit-reasons.ts");

    const run = await ignoredAndLifecycleReasonsStory.run();

    const doneSnap = run.checkpoints.afterDone.read(reasonsActor);

    expect(doneSnap?.memory.lastLog).toBe("done:dep-done");
    expect(doneSnap?.memory.lastAttemptId.length).toBeGreaterThan(0);

    const totalTurns = run.evidence.filter(Evidence.$is("Turn")).length;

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

    expect(run.evidence.filter(Evidence.$is("Unhandled"))).toEqual([]);
    expect(
      run.evidence.some(
        (e) =>
          Evidence.$is("Ended")(e) && e.operation === "depositTracked" && e.channel === "failure",
      ),
    ).toBe(true);
    expect(
      run.evidence.some(
        (e) =>
          Evidence.$is("Ended")(e) && e.operation === "depositTracked" && e.channel === "notSent",
      ),
    ).toBe(true);
    expect(
      run.evidence.some(
        (e) =>
          Evidence.$is("Ended")(e) &&
          e.operation === "depositTracked" &&
          e.channel === "unknown" &&
          e.reason === "Disposed",
      ),
    ).toBe(true);
    expect(
      run.evidence.filter((e) => Evidence.$is("Delivered")(e) && e.operation === "depositTracked"),
    ).toHaveLength(1);
    expect(turnsOf(run, DepositReasons.E.DepositDone)).toHaveLength(1);
  });

  it("Operations O3: Outcome.unknown with a colliding tag like Cancelled routes to Outcome and preserves payload, never Flow.Unknown.Cancelled", async () => {
    class CollidingCancelled extends Data.TaggedError("Cancelled")<{
      readonly detail: string;
    }> {}

    const collidingOp = transaction({
      id: "ops-endings/colliding",
      input: {},
      key: [],
      concurrency: "reject",
      services: [],
      commit: () => Outcome.unknown(new CollidingCancelled({ detail: "bank-aborted" })),
    });

    const Collide = definition({
      id: "ops-endings/Collide",
      states: ["READY"],
      events: { Go: {} },
      internalEvents: {
        GotOutcome: Flow.uncertain({ tag: Schema.String, detail: Schema.String }),
        GotCancelled: Flow.uncertain({}),
      },
      memory: {
        channel: Flow.initial(Schema.String, "none"),
        tag: Flow.initial(Schema.String, ""),
        detail: Flow.initial(Schema.String, ""),
      },
      operations: ({ E }) => ({
        op: collidingOp.outcomes({
          success: E.GotOutcome.from(() => ({ tag: "success", detail: "" })),
          failure: {},
          unknown: {
            Outcome: E.GotOutcome.from((u) => {
              const detail = u.error instanceof CollidingCancelled ? u.error.detail : "";
              const tag = Predicate.hasProperty(u.error, "_tag") ? String(u.error._tag) : "";

              return { tag, detail };
            }),
            Cancelled: E.GotCancelled,
            otherwise: E.GotOutcome.from(() => ({ tag: "other", detail: "" })),
          },
        }),
      }),
    });

    const CollideMachine = machine(Collide, ({ S, O }) => ({
      default: S.READY,
      on: {
        Go: { actions: [O.op.commit(() => ({}))] },
        GotOutcome: {
          updateMemory: ({ event }) => ({
            channel: "Outcome",
            tag: event.tag,
            detail: event.detail,
          }),
        },
        GotCancelled: {
          updateMemory: () => ({ channel: "Cancelled", tag: "Cancelled", detail: "" }),
        },
      },
    }));

    const actor = actorRef(CollideMachine, "c1");

    const setup = runtimeSetup({
      app: app({ id: "ops-endings/collide", machines: { collide: CollideMachine } }),
    });

    const run = await Story.app(setup, {
      id: "ops-endings/collide-story",
      fixtures: [],
      runRules: [],
    })
      .ensure(actor)
      .send(actor, Collide.E.Go())
      .checkpoint("after")
      .run();

    const after = run.checkpoints.after.read(actor);

    expect(after?.memory.channel).toBe("Outcome");
    expect(after?.memory.tag).toBe("Cancelled");
    expect(after?.memory.detail).toBe("bank-aborted");
  });

  it("Operations O3: reloaded Outcome.unknown with StillUnknown or StorageFailure+why preserves Outcome origin", async () => {
    const Colliding = Data.taggedEnum<
      Data.TaggedEnum<{
        StillUnknown: { failure: string };
        StorageFailure: { why: string; detail: string };
      }>
    >();

    const store = new Map<string, string>();
    let writesCount = Promise.withResolvers<void>();

    const storeLayer = Layer.succeed(
      Store,
      Store.of({
        load: Effect.sync(() => new Map(store)),
        write: (writes) =>
          Effect.sync(() => {
            for (const w of writes)
              Option.match(w.value, {
                onNone: () => store.delete(w.key),
                onSome: (text) => store.set(w.key, text),
              });

            if ([...store.values()].some((text) => text.includes("wire-"))) writesCount.resolve();
          }),
        clear: Effect.sync(() => store.clear()),
      }),
    );

    const makePersistMachine = (throwOnOutcome: boolean, mode: "still" | "storage") => {
      const unknownValue =
        mode === "still"
          ? Colliding.StillUnknown({ failure: "wire-still-payload" })
          : Colliding.StorageFailure({ why: "StorageFailure", detail: "wire-storage-payload" });

      const op = transaction({
        id: "ops-endings/collide-reload-op",
        input: {},
        key: [],
        concurrency: "reject",
        services: [],
        commit: () => Outcome.unknown(unknownValue),
      });

      const Def = definition({
        id: "ops-endings/CollideReload",
        persist: true,
        states: ["READY"],
        events: { Go: {} },
        internalEvents: {
          GotOutcome: Flow.uncertain({ tag: Schema.String, detail: Schema.String }),
          GotStillUnknown: Flow.uncertain({}),
          GotStorageFailure: Flow.uncertain({}),
          GotOther: Flow.uncertain({}),
        },
        memory: {
          channel: Flow.initial(Schema.String, "none"),
          tag: Flow.initial(Schema.String, ""),
          detail: Flow.initial(Schema.String, ""),
        },
        operations: ({ E }) => ({
          op: op.outcomes({
            success: E.GotOther,
            failure: {},
            unknown: {
              Outcome: E.GotOutcome.from((u) => {
                if (throwOnOutcome) throw new Error("save-kept-row");

                const err = u.error;
                const tag = Predicate.hasProperty(err, "_tag") ? String(err._tag) : "";
                let detail = "";

                if (Predicate.hasProperty(err, "failure")) detail = String(err.failure);
                else if (Predicate.hasProperty(err, "detail")) detail = String(err.detail);

                return { tag, detail };
              }),
              StillUnknown: E.GotStillUnknown,
              StorageFailure: E.GotStorageFailure,
              otherwise: E.GotOther,
            },
          }),
        }),
      });

      const M = machine(Def, ({ S, O }) => ({
        default: S.READY,
        on: {
          Go: { actions: [O.op.commit(() => ({}))] },
          GotOutcome: {
            updateMemory: ({ event }) => ({
              channel: "Outcome",
              tag: event.tag,
              detail: event.detail,
            }),
          },
          GotStillUnknown: {
            updateMemory: () => ({ channel: "StillUnknown", tag: "StillUnknown", detail: "" }),
          },
          GotStorageFailure: {
            updateMemory: () => ({ channel: "StorageFailure", tag: "StorageFailure", detail: "" }),
          },
          GotOther: { updateMemory: () => ({ channel: "other", tag: "", detail: "" }) },
        },
      }));

      return { Def, M };
    };

    for (const [mode, actorName, expectedTag, expectedDetail] of [
      ["still", "a-still", "StillUnknown", "wire-still-payload"],
      ["storage", "a-storage", "StorageFailure", "wire-storage-payload"],
    ] as const) {
      store.clear();
      writesCount = Promise.withResolvers<void>();
      const first = makePersistMachine(true, mode);
      const ref = actorRef(first.M, actorName);

      const rt1 = runtimeSetup({
        app: app({ id: "ops-endings/collide-reload", machines: { c: first.M } }),
        scope: "collide-reload",
        persistence: { captureMs: 0 },
        services: storeLayer,
      }).construct();

      await Effect.runPromise(rt1.ready());
      rt1.ensureActor(ref).send(first.Def.E.Go());
      await writesCount.promise;
      await Effect.runPromise(rt1.dispose());

      const second = makePersistMachine(false, mode);
      const ref2 = actorRef(second.M, actorName);

      const rt2 = runtimeSetup({
        app: app({ id: "ops-endings/collide-reload", machines: { c: second.M } }),
        scope: "collide-reload",
        persistence: { captureMs: 0 },
        services: storeLayer,
      }).construct();

      await Effect.runPromise(rt2.ready());
      const handle2 = rt2.ensureActor(ref2);
      const delivered = Promise.withResolvers<void>();
      const snap0 = Option.getOrThrow(handle2.getSnapshot());

      if (snap0.memory.channel !== "none") {
        delivered.resolve();
      } else {
        const stopSub = handle2.subscribe(() => {
          const snap = handle2.getSnapshot();

          if (Option.isSome(snap) && snap.value.memory.channel !== "none") {
            stopSub();
            delivered.resolve();
          }
        });
      }

      await delivered.promise;
      const afterReload = Option.getOrThrow(handle2.getSnapshot());

      expect(afterReload.memory.channel).toBe("Outcome");
      expect(afterReload.memory.tag).toBe(expectedTag);
      expect(afterReload.memory.detail).toBe(expectedDetail);
      await Effect.runPromise(rt2.dispose());
    }
  });

  it("Operations O6: O.x.get reads ReadRow from BalanceCard snapshot", async () => {
    const run = await readAfterWrite.run();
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

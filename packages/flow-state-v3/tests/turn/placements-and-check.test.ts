import { Deferred, Effect, Option, Predicate, Result, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { Fake, Story } from "../../src/host/testing/index.ts";
import { Evidence } from "../../src/host/internals.ts";
import { loose } from "../../src/test/loose.ts";
import * as Public from "../../src/index.ts";
import { Menu } from "../../fixtures/command-palette/machines/menu.ts";
import { menuCheckStory } from "../../fixtures/command-palette/stories/menu-check.ts";
import { Accounts } from "../../fixtures/transfers/server/accounts.ts";
import { card } from "../../fixtures/transfers/app.ts";
import { noAccountYet } from "../../fixtures/transfers/stories/balance.ts";
import {
  CachedSearch,
  cachedSearchActor,
  droppedRefetchStory,
  setEmptyEntryStory,
} from "../../fixtures/search/stories/cached-search.ts";

describe("Machines O4, Changes R22, Operations R3, R5, O6: check(s, e), dropped refetch evidence, empty set(), and Unkeyed", () => {
  it("Machines O4, Changes R22: check(snapshot, event) reads props from snapshot via readsOf and never mutates or runs a turn", async () => {
    const run = await menuCheckStory.run();
    const turnsBefore = run.evidence.filter(Evidence.$is("Turn")).length;

    const highlightedSnap = run.checkpoints.afterMoveSecond;
    const shrunkSnap = run.checkpoints.afterPropsShrinkOutOfRange;

    expect(highlightedSnap.memory.highlighted).toBe("copy");
    expect(Public.check(highlightedSnap, Menu.E.Enter())._tag).toBe("Allowed");

    const denied = Public.check(shrunkSnap, Menu.E.Enter());

    expect(denied._tag).toBe("Denied");

    if (Public.GuardOutcome.$is("Denied")(denied)) {
      expect(denied.reasons.some((r) => r.code === "NothingHighlighted")).toBe(true);
    }

    expect(shrunkSnap.memory.highlighted).toBeNull();
    expect(run.evidence.filter(Evidence.$is("Turn")).length).toBe(turnsBefore);

    const foreignOutcome = Result.try({
      try: () => Public.check(highlightedSnap, loose(CachedSearch.E.Leave())),
      catch: (e) => e,
    });

    expect(Result.isFailure(foreignOutcome)).toBe(true);

    if (Result.isFailure(foreignOutcome)) {
      expect(foreignOutcome.failure instanceof Public.FlowError).toBe(true);

      if (foreignOutcome.failure instanceof Public.FlowError) {
        expect(foreignOutcome.failure.diagnostics[0].code).toBe("InvalidEvent");
        expect(foreignOutcome.failure.diagnostics[0].details.reason).toBe("NotPublic");
      }
    }

    const internalOutcome = Result.try({
      // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- test constructs raw untyped internal tag to verify check refusal
      try: () => Public.check(highlightedSnap, loose({ _tag: "Listed" })),
      catch: (e) => e,
    });

    expect(Result.isFailure(internalOutcome)).toBe(true);

    if (Result.isFailure(internalOutcome)) {
      expect(internalOutcome.failure instanceof Public.FlowError).toBe(true);

      if (internalOutcome.failure instanceof Public.FlowError) {
        expect(internalOutcome.failure.diagnostics[0].code).toBe("InvalidEvent");
        expect(internalOutcome.failure.diagnostics[0].details.reason).toBe("NotPublic");
      }
    }
  });

  it("Machines O4: check(snapshot, event) evaluates state handlers on resting and quarantined snapshots instead of Unhandled", async () => {
    const Gate = Public.definition({
      id: "Check/Gate",
      persist: true,
      states: [{ ARMED: ["READY"] }, "DONE"],
      events: { Fire: {} },
    });

    const GateMachine = Public.machine(Gate, ({ S }) => ({
      default: S.ARMED,
      states: {
        ARMED: {
          default: S.ARMED.READY,
          states: { READY: { on: { Fire: S.DONE } } },
        },
        DONE: {},
      },
    }));

    const gate = Public.actorRef(GateMachine, "g1");

    const setup = Public.runtimeSetup({
      app: Public.app({ id: "check/gate", machines: { gate: GateMachine } }),
      scope: "check",
      persistence: { captureMs: 0 },
      services: layerIndexedDb(),
    });

    const restRun = await Story.app(setup, { id: "check/resting", fixtures: [], runRules: [] })
      .ensure(gate)
      .reload({ reattach: false })
      .checkpoint("resting")
      .run();

    const restingSnap = restRun.checkpoints.resting.read(gate);

    expect(restingSnap?.lifecycle).toBe("active");
    expect(restingSnap?.state).toBe("ARMED.READY");

    if (restingSnap !== undefined) {
      expect(Public.check(restingSnap, Gate.E.Fire())._tag).toBe("Allowed");
    }

    const brokenRun = await Story.app(setup, {
      id: "check/quarantined",
      fixtures: [],
      runRules: [],
    })
      .ensure(gate)
      .world(Fake.storage.put("actor/Check/Gate/g1", '{"format":1}'))
      .reload({ reattach: false })
      .checkpoint("quarantined")
      .run();

    const quarantinedSnap = brokenRun.checkpoints.quarantined.read(gate);

    expect(quarantinedSnap?.lifecycle).toBe("quarantined");
    expect(quarantinedSnap?.state).toBe("ARMED.READY");

    if (quarantinedSnap !== undefined) {
      expect(Public.check(quarantinedSnap, Gate.E.Fire())._tag).toBe("Allowed");
    }
  });

  it("Machines O4: live check(oldSnap, event) stays immutable after write lane settles", async () => {
    const started = Deferred.makeUnsafe<void>();
    const gate = Deferred.makeUnsafe<void>();

    const payOp = Public.transaction({
      id: "Check/Pay",
      input: {},
      key: [],
      concurrency: "reject",
      services: [],
      commit: () =>
        Effect.gen(function* () {
          Deferred.doneUnsafe(started, Effect.succeed(undefined));
          yield* Deferred.await(gate);

          return { ok: true };
        }),
    });

    const StaleDef = Public.definition({
      id: "Check/Stale",
      states: ["READY"],
      events: { StartPay: {}, Go: {} },
      internalEvents: { Paid: {}, Failed: {}, Unsure: Public.Flow.uncertain({}) },
      operations: ({ E }) => ({
        pay: payOp.outcomes({
          success: E.Paid,
          failure: {},
          unknown: E.Unsure,
        }),
      }),
    });

    const StaleMachine = Public.machine(StaleDef, ({ S, O }) => ({
      default: S.READY,
      on: {
        StartPay: { actions: [O.pay.commit(() => ({}))] },
        Go: [{ guard: [O.pay.idle(() => ({}))], target: S.READY }],
      },
    }));

    const ref = Public.actorRef(StaleMachine, "s1");

    const rt = Public.runtimeSetup({
      app: Public.app({ id: "check/stale", machines: { stale: StaleMachine } }),
    }).construct();

    await Effect.runPromise(rt.ready());
    const handle = rt.ensureActor(ref);
    handle.send(StaleDef.E.StartPay());
    await Effect.runPromise(Deferred.await(started));

    const snapPending = Option.getOrThrow(handle.getSnapshot());
    const beforeSettle = Public.check(snapPending, StaleDef.E.Go());

    expect(beforeSettle._tag).toBe("Denied");

    const settled = Promise.withResolvers<void>();

    const stopSub = handle.subscribe(() => {
      const snap = handle.getSnapshot();

      if (Option.isSome(snap) && !snap.value.operations.pay.pending) settled.resolve();
    });

    Deferred.doneUnsafe(gate, Effect.succeed(undefined));
    await settled.promise;
    stopSub();

    const snapAfter = Option.getOrThrow(handle.getSnapshot());

    expect(Public.check(snapAfter, StaleDef.E.Go())._tag).toBe("Allowed");
    expect(Public.check(snapPending, StaleDef.E.Go())._tag).toBe("Denied");
    await Effect.runPromise(rt.dispose());
  });

  it("Machines O4: quarantined snapshot aligns state and memory with fresh instances", async () => {
    const Sub = Public.trait(
      {
        id: "Check/Sub",
        memory: { x: Public.Flow.initial(Schema.String, "sub-init") },
      },
      () => ({}),
    );

    const Host = Public.definition({
      id: "Check/HostQuarantine",
      persist: true,
      states: [{ ACTIVE: Public.Flow.state({}, { traits: { sub: Sub } }) }],
      events: { Ping: {} },
    });

    const HostMachine = Public.machine(Host, ({ S }) => ({
      default: S.ACTIVE,
      states: {
        ACTIVE: {
          on: { Ping: S.ACTIVE },
        },
      },
    }));

    const hostRef = Public.actorRef(HostMachine, "h1");

    const hostSetup = Public.runtimeSetup({
      app: Public.app({ id: "check/host-quarantine", machines: { host: HostMachine } }),
      scope: "check-host",
      persistence: { captureMs: 0 },
      services: layerIndexedDb(),
    });

    const run = await Story.app(hostSetup, {
      id: "check/quarantine-sub",
      fixtures: [],
      runRules: [],
    })
      .ensure(hostRef)
      .checkpoint("live")
      .world(Fake.storage.put("actor/Check/HostQuarantine/h1", '{"format":1}'))
      .reload({ reattach: false })
      .checkpoint("quarantined")
      .run();

    const liveSnap = run.checkpoints.live.read(hostRef);
    const quarantinedSnap = run.checkpoints.quarantined.read(hostRef);

    expect(quarantinedSnap?.lifecycle).toBe("quarantined");
    expect(quarantinedSnap?.state).toBe(liveSnap?.state);
    expect(quarantinedSnap?.memory).toEqual(liveSnap?.memory);
  });

  it("Operations R11, I23: initial unkeyed select enters Placement.Unkeyed Defect without calling service and recovers once keyed", async () => {
    const run = await noAccountYet.run();
    const unchosenSnap = run.checkpoints.unchosen.read(card);
    const chosenSnap = run.checkpoints.chosen.read(card);

    expect(unchosenSnap?.memory.cents).toBe(0);
    expect(unchosenSnap?.issues.map((i) => i.code)).toContain("Defect");
    expect(run.checkpoints.unchosen.read(Accounts.balance)).toEqual([]);
    expect(chosenSnap?.memory.cents).toBe(10_000);
    expect(chosenSnap?.issues).toEqual([]);
  });

  it("Operations R3: dropped refetch without slot or active placement leaves an evidence record and asks nothing", async () => {
    const run = await droppedRefetchStory.run();

    const nonTurnEvidence = run.evidence.filter(
      (e) =>
        !Evidence.$is("Incarnated")(e) && !Evidence.$is("Published")(e) && !Evidence.$is("Turn")(e),
    );

    expect(run.checkpoints.afterDroppedRefetch.calls).toEqual([]);
    expect(
      nonTurnEvidence.some(
        (e) => Predicate.hasProperty(e, "operation") && e.operation === "results",
      ),
    ).toBe(true);
  });

  it("Operations R5, O6: set() on an uncached empty entry sets predicted Ready data immediately", async () => {
    const run = await setEmptyEntryStory.run();
    const snap = run.checkpoints.optimisticEmptySet.read(cachedSearchActor);

    expect(snap).toBeDefined();

    if (snap === undefined) return;

    const rowOpt = CachedSearch.O.results.get(snap.operations, { q: "boots", page: 0 });

    expect(Option.isSome(rowOpt)).toBe(true);

    if (Option.isSome(rowOpt)) {
      expect(Public.ReadRow.$is("Ready")(rowOpt.value)).toBe(true);

      if (Public.ReadRow.$is("Ready")(rowOpt.value)) {
        expect(rowOpt.value.predicted).toBe(true);
        expect(rowOpt.value.data).toEqual({
          rows: ["boots"],
          total: 1,
        });
      }
    }
  });
});

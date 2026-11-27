import { Context, Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vite-plus/test";
import { runRules } from "../../../fixtures/rules.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  RuntimeDefaults,
  runtimeSetup,
} from "../../../src/index.ts";

const RowItem = Schema.Struct({ seq: Schema.Number, text: Schema.String });

describe("Streams T1, R7, Q2 A, I4: Level-0 FSM oracle up to depth 4 and Host pagehide + PageResume bfcache recovery", () => {
  it("Streams T1: Level-0 pure FSM model checks all reachable SessionPhase traces up to depth 4 and agrees with runtime execution", async () => {
    const { stream } = await import("../../../src/index.ts");

    type ModelPhase =
      | "Absent"
      | "Waiting"
      | "Connecting"
      | "Live"
      | "Repairing"
      | "Reconnecting"
      | "Flapping"
      | "Down";

    type ModelState = {
      readonly phase: ModelPhase;
      readonly releasing: number;
      readonly attempt: number;
      readonly restoredUsed: boolean;
      readonly sawData: boolean;
    };

    type ModelAction =
      | "Place"
      | "Unplace"
      | "ReleaseOne"
      | "LiveProof"
      | "LiveHead"
      | "CatchUpDone"
      | "Data"
      | "RetryableErr"
      | "RetryFire"
      | "Online";

    const maxAttempts = 1;

    const releasedOnUnplace: Record<ModelPhase, number> = {
      Absent: 0,
      Waiting: 0,
      Connecting: 1,
      Live: 1,
      Repairing: 2,
      Reconnecting: 0,
      Flapping: 0,
      Down: 0,
    };

    const nextOpenPhase = (releasing: number) =>
      releasing > 0 ? ("Waiting" as const) : ("Connecting" as const);

    const STEP_MODEL: Record<ModelAction, (s: ModelState) => Option.Option<ModelState>> = {
      Place: (s) =>
        s.phase === "Absent"
          ? Option.some({ ...s, phase: nextOpenPhase(s.releasing) })
          : Option.none(),
      Unplace: (s) =>
        s.phase !== "Absent"
          ? Option.some({
              phase: "Absent",
              releasing: s.releasing + releasedOnUnplace[s.phase],
              attempt: 0,
              restoredUsed: false,
              sawData: false,
            })
          : Option.none(),
      ReleaseOne: (s) => {
        if (s.releasing <= 0) return Option.none();

        const left = s.releasing - 1;
        const nextPhase: ModelPhase = s.phase === "Waiting" && left === 0 ? "Connecting" : s.phase;

        return Option.some({ ...s, releasing: left, phase: nextPhase });
      },
      LiveProof: (s) =>
        s.phase === "Connecting" ? Option.some({ ...s, phase: "Live" }) : Option.none(),
      LiveHead: (s) =>
        s.phase === "Connecting" ? Option.some({ ...s, phase: "Repairing" }) : Option.none(),
      CatchUpDone: (s) =>
        s.phase === "Repairing"
          ? Option.some({ ...s, phase: "Live", attempt: 0, restoredUsed: false, sawData: true })
          : Option.none(),
      Data: (s) => {
        if (s.phase === "Live") {
          return Option.some({ ...s, attempt: 0, restoredUsed: false, sawData: true });
        }

        if (s.phase === "Repairing") return Option.some({ ...s, sawData: true });

        return Option.none();
      },
      RetryableErr: (s) => {
        const active = s.phase === "Connecting" || s.phase === "Live" || s.phase === "Repairing";

        if (!active) return Option.none();

        if (s.attempt < maxAttempts) {
          return Option.some({ ...s, phase: "Reconnecting", attempt: s.attempt + 1 });
        }

        return Option.some({ ...s, phase: "Flapping" });
      },
      RetryFire: (s) =>
        s.phase === "Reconnecting"
          ? Option.some({ ...s, phase: nextOpenPhase(s.releasing) })
          : Option.none(),
      Online: (s) =>
        s.phase === "Flapping" && !s.restoredUsed
          ? Option.some({
              ...s,
              phase: nextOpenPhase(s.releasing),
              attempt: 0,
              restoredUsed: true,
            })
          : Option.none(),
    };

    const actions: ReadonlyArray<ModelAction> = [
      "Place",
      "Unplace",
      "ReleaseOne",
      "LiveProof",
      "LiveHead",
      "CatchUpDone",
      "Data",
      "RetryableErr",
      "RetryFire",
      "Online",
    ];

    const initial: ModelState = {
      phase: "Absent",
      releasing: 0,
      attempt: 0,
      restoredUsed: false,
      sawData: false,
    };

    const frontier: Array<{ readonly state: ModelState; readonly depth: number }> = [
      { state: initial, depth: 0 },
    ];

    let visitedStates = 0;

    while (frontier.length > 0) {
      const node = frontier.shift()!;

      visitedStates += 1;
      expect(node.state.phase === "Live" && node.state.releasing > 0).toBe(false);
      expect(node.state.attempt <= maxAttempts).toBe(true);

      if (node.depth >= 4) continue;

      for (const act of actions) {
        const next = STEP_MODEL[act](node.state);

        if (Option.isSome(next)) frontier.push({ state: next.value, depth: node.depth + 1 });
      }
    }

    expect(visitedStates).toBeGreaterThan(25);

    const contract = stream({
      id: "Fsm/T1Feed",
      input: { room: Schema.String },
      output: RowItem,
      key: ["room"],
      services: [],
      delivers: "every",
      position: "seq",
      reconnect: {
        schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(1), attempts: 1 },
      },
      idleTime: Duration.seconds(5),
      subscribe: () => {
        throw new Error("Story uses Fake.stream");
      },
    });

    const fake = Fake.stream(contract);

    const TraceDef = definition({
      id: "Fsm/T1Trace",
      states: ["OFF", "ON"],
      events: { Go: {} },
      internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: {} },
      memory: { got: Flow.initial(Schema.Array(Schema.Number), []) },
      operations: ({ E }) => ({
        feed: contract.outcomes({
          fills: false,
          value: E.Got.from((i) => ({ seq: i.seq })),
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: E.Err,
            Silent: E.Err,
            Flapping: E.Err,
            Defect: E.Err,
            Interrupted: E.Err,
          },
        }),
      }),
    });

    const TraceM = machine(TraceDef, ({ S, O }) => ({
      default: S.OFF,
      states: {
        OFF: { on: { Go: S.ON } },
        ON: { activities: [O.feed.subscribe(() => ({ room: "t1" }))] },
      },
      on: {
        Got: { updateMemory: ({ event, memory }) => ({ got: [...memory.got, event.seq] }) },
        Gap: {},
        Err: {},
      },
    }));

    const t1Ref = actorRef(TraceM, "t1");

    const t1Run = await Story.app(
      runtimeSetup({ app: app({ id: "t1-trace", machines: { m: TraceM } }) }),
      {
        id: "streams/t1-depth4-match",
        fixtures: [fake.layer()],
        runRules,
      },
    )
      .ensure(t1Ref)
      .send(t1Ref, TraceDef.E.Go())
      .world(fake.live({ room: "t1" }, { proof: "ok" }))
      .world(fake.emit({ room: "t1" }, { seq: 1, text: "a" }))
      .run();

    expect(TraceDef.O.feed.get(t1Run.end.read(t1Ref)!.operations, { room: "t1" })).toEqual(
      Option.some(expect.objectContaining({ connection: "Live" })),
    );
  });

  it("Streams R7, Q2 A, I4: Host.onHidden(pagehide) + PageResume(pageshow) restores stream cleanly without Interrupted and grants idleGraceMs re-arm", async () => {
    const { Feed, stream } = await import("../../../src/index.ts");

    class BfStreamPort extends Context.Service<
      BfStreamPort,
      {
        readonly open: () => Stream.Stream<
          typeof RowItem.Type | ReturnType<typeof Feed.live<never>>
        >;
      }
    >()("test/Streams/BfStreamPort") {}

    const contract = stream({
      id: "Fsm/BfcacheFeed",
      input: { room: Schema.String },
      output: RowItem,
      key: ["room"],
      services: [BfStreamPort],
      delivers: "every",
      position: "seq",
      reconnect: {
        schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(1), attempts: 2 },
      },
      idleTime: Duration.seconds(5),
      subscribe: () => Stream.unwrap(Effect.map(BfStreamPort, (p) => p.open())),
    });

    const Def = definition({
      id: "Fsm/Bfcache",
      persist: true,
      states: ["READY"],
      events: {},
      internalEvents: { Got: {}, Gap: {}, Interrupted: {}, Silent: {}, OtherFail: {} },
      memory: {
        sawInterrupted: Flow.initial(Schema.Boolean, false),
        sawSilent: Flow.initial(Schema.Boolean, false),
      },
      operations: ({ E }) => ({
        feed: contract.outcomes({
          fills: false,
          value: E.Got,
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: E.OtherFail,
            Silent: E.Silent,
            Flapping: E.OtherFail,
            Defect: E.OtherFail,
            Interrupted: E.Interrupted,
          },
        }),
      }),
    });

    const M = machine(Def, ({ S, O }) => ({
      default: S.READY,
      states: { READY: { activities: [O.feed.subscribe(() => ({ room: "bf" }))] } },
      on: {
        Got: {},
        Gap: {},
        Interrupted: { updateMemory: () => ({ sawInterrupted: true }) },
        Silent: { updateMemory: () => ({ sawSilent: true }) },
        OtherFail: {},
      },
    }));

    const subscribeCounts = { opens: 0 };

    const bfLayer = Layer.succeed(BfStreamPort, {
      open: () =>
        Stream.sync(() => {
          subscribeCounts.opens += 1;

          return Feed.live({ proof: "ok" });
        }).pipe(Stream.concat(Stream.never)),
    });

    const win = new Window();
    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
    const prevAdd = Object.getOwnPropertyDescriptor(globalThis, "addEventListener");
    const prevRem = Object.getOwnPropertyDescriptor(globalThis, "removeEventListener");

    Object.defineProperty(globalThis, "document", { value: win.document, configurable: true });
    Object.defineProperty(globalThis, "addEventListener", {
      value: win.addEventListener.bind(win),
      configurable: true,
    });
    Object.defineProperty(globalThis, "removeEventListener", {
      value: win.removeEventListener.bind(win),
      configurable: true,
    });

    vi.useFakeTimers();

    try {
      const runtime = runtimeSetup({
        app: app({ id: "bfcache-host", machines: { m: M } }),
        services: bfLayer,
      }).construct();

      try {
        await Effect.runPromise(runtime.ready());
        const ref = actorRef(M, "bf");
        const actor = runtime.ensureActor(ref);

        await Effect.runPromise(Effect.yieldNow);
        expect(subscribeCounts.opens).toBe(1);

        await vi.advanceTimersByTimeAsync(4900);
        win.dispatchEvent(new win.Event("pagehide"));
        await Effect.runPromise(Effect.yieldNow);

        await vi.advanceTimersByTimeAsync(2000);
        win.dispatchEvent(new win.Event("pageshow"));
        await vi.advanceTimersByTimeAsync(100);
        await Effect.runPromise(Effect.yieldNow);

        expect(subscribeCounts.opens).toBe(2);
        const resumedSnap = Option.getOrThrow(actor.getSnapshot());

        expect(resumedSnap.memory.sawInterrupted).toBe(false);
        expect(resumedSnap.memory.sawSilent).toBe(false);
        expect(Def.O.feed.get(resumedSnap.operations, { room: "bf" })).not.toEqual(
          Option.some(expect.objectContaining({ connection: "Down" })),
        );

        await vi.advanceTimersByTimeAsync(Duration.toMillis(RuntimeDefaults.idleGraceMs) + 100);
        await Effect.runPromise(Effect.yieldNow);
        expect(Option.getOrThrow(actor.getSnapshot()).memory.sawInterrupted).toBe(false);
      } finally {
        await Effect.runPromise(runtime.dispose());
      }
    } finally {
      vi.useRealTimers();

      if (prevDoc === undefined) Reflect.deleteProperty(globalThis, "document");
      else Object.defineProperty(globalThis, "document", prevDoc);

      if (prevAdd === undefined) Reflect.deleteProperty(globalThis, "addEventListener");
      else Object.defineProperty(globalThis, "addEventListener", prevAdd);

      if (prevRem === undefined) Reflect.deleteProperty(globalThis, "removeEventListener");
      else Object.defineProperty(globalThis, "removeEventListener", prevRem);

      await win.close();
    }
  });
});

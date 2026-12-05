import { Context, Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../fixtures/rules.ts";
import { Fake, Story, type WorldWord } from "../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  RuntimeDefaults,
  runtimeSetup,
} from "../../src/index.ts";

const RowItem = Schema.Struct({ seq: Schema.Number, text: Schema.String });

const ORACLE_MAX_ATTEMPTS = 1;

type ModelPhase =
  | "Absent"
  | "Waiting"
  | "Connecting"
  | "Live"
  | "Repairing"
  | "Reconnecting"
  | "Flapping"
  | "Down";

type ModelCause = "None" | "Down" | "Silent";

type ModelState = {
  readonly phase: ModelPhase;
  readonly releasing: number;
  readonly attempt: number;
  readonly restoredUsed: boolean;
  readonly sawData: boolean;
  readonly cause: ModelCause;
  readonly holdOnClose: boolean;
};

type ModelAction =
  | "Place"
  | "HoldAbort"
  | "Unplace"
  | "CloseReleased"
  | "LiveProof"
  | "LiveHead"
  | "CatchUpDone"
  | "Data"
  | "DownErr"
  | "IdleTimeout"
  | "ReconnectDue"
  | "Online";

type TraceStep = {
  readonly action: ModelAction;
  readonly expected: ModelState;
};

type TraceNode = {
  readonly state: ModelState;
  readonly steps: ReadonlyArray<TraceStep>;
};

const nextOpenPhase = (releasing: number) =>
  releasing > 0 ? ("Waiting" as const) : ("Connecting" as const);

const transitionUnplace = (s: ModelState) => {
  if (s.phase === "Absent" || s.phase === "Repairing") return Option.none<ModelState>();

  const releasing = s.holdOnClose ? s.releasing + 1 : s.releasing;

  const next: ModelState = {
    phase: "Absent",
    releasing,
    attempt: 0,
    restoredUsed: false,
    sawData: false,
    cause: "None",
    holdOnClose: false,
  };

  return Option.some(next);
};

const transitionCloseReleased = (s: ModelState) => {
  if (s.releasing <= 0) return Option.none<ModelState>();

  const left = s.releasing - 1;
  const nextPhase: ModelPhase = s.phase === "Waiting" && left === 0 ? "Connecting" : s.phase;

  return Option.some({ ...s, releasing: left, phase: nextPhase });
};

const transitionData = (s: ModelState) => {
  if (s.phase === "Live") {
    return Option.some({
      ...s,
      attempt: 0,
      restoredUsed: false,
      sawData: true,
      cause: "None" as const,
    });
  }

  if (s.phase === "Repairing") return Option.some({ ...s, sawData: true });

  return Option.none<ModelState>();
};

const transitionFailure = (s: ModelState, cause: "Down" | "Silent") => {
  const nextAttempt = s.attempt + 1;

  if (nextAttempt <= ORACLE_MAX_ATTEMPTS) {
    return Option.some({ ...s, phase: "Reconnecting" as const, attempt: nextAttempt, cause });
  }

  return Option.some({ ...s, phase: "Flapping" as const, cause });
};

const STEP_MODEL: Record<ModelAction, (s: ModelState) => Option.Option<ModelState>> = {
  Place: (s) =>
    s.phase === "Absent" ? Option.some({ ...s, phase: nextOpenPhase(s.releasing) }) : Option.none(),
  HoldAbort: (s) =>
    !s.holdOnClose && (s.phase === "Connecting" || s.phase === "Live")
      ? Option.some({ ...s, holdOnClose: true })
      : Option.none(),
  Unplace: transitionUnplace,
  CloseReleased: transitionCloseReleased,
  LiveProof: (s) =>
    s.phase === "Connecting" ? Option.some({ ...s, phase: "Live" }) : Option.none(),
  LiveHead: (s) =>
    s.phase === "Connecting" && !s.holdOnClose
      ? Option.some({ ...s, phase: "Repairing" })
      : Option.none(),
  CatchUpDone: (s) =>
    s.phase === "Repairing"
      ? Option.some({
          ...s,
          phase: "Live",
          attempt: 0,
          restoredUsed: false,
          sawData: true,
          cause: "None",
        })
      : Option.none(),
  Data: transitionData,
  DownErr: (s) => {
    const active = s.phase === "Connecting" || s.phase === "Live" || s.phase === "Repairing";

    if (!active || s.holdOnClose) return Option.none();

    return transitionFailure(s, "Down");
  },
  IdleTimeout: (s) => {
    if (s.phase !== "Live" || s.holdOnClose) return Option.none();

    return transitionFailure(s, "Silent");
  },
  ReconnectDue: (s) =>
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
          cause: "None",
        })
      : Option.none(),
};

const ORACLE_ACTIONS: ReadonlyArray<ModelAction> = [
  "Place",
  "HoldAbort",
  "Unplace",
  "CloseReleased",
  "LiveProof",
  "LiveHead",
  "CatchUpDone",
  "Data",
  "DownErr",
  "IdleTimeout",
  "ReconnectDue",
  "Online",
];

const stateKey = (s: ModelState) =>
  `${s.phase}|r=${String(s.releasing)}|a=${String(s.attempt)}|u=${String(s.restoredUsed)}|d=${String(s.sawData)}|c=${s.cause}|h=${String(s.holdOnClose)}`;

const INITIAL_MODEL_STATE: ModelState = {
  phase: "Connecting",
  releasing: 0,
  attempt: 0,
  restoredUsed: false,
  sawData: false,
  cause: "None",
  holdOnClose: false,
};

const exploreDepth4Traces = () => {
  const queue: Array<TraceNode> = [{ state: INITIAL_MODEL_STATE, steps: [] }];
  const seenStates = new Set<string>([stateKey(INITIAL_MODEL_STATE)]);
  const seenEdges = new Set<string>();
  const tracesToExecute: Array<TraceNode> = [];

  while (queue.length > 0) {
    const node = queue.shift()!;

    expect(node.state.phase === "Live" && node.state.releasing > 0).toBe(false);
    expect(node.state.attempt <= ORACLE_MAX_ATTEMPTS).toBe(true);

    if (node.steps.length >= 4) continue;

    const transitions = ORACLE_ACTIONS.flatMap((action) =>
      Option.toArray(Option.map(STEP_MODEL[action](node.state), (value) => ({ action, value }))),
    );

    for (const { action, value } of transitions) {
      const child: TraceNode = {
        state: value,
        steps: [...node.steps, { action, expected: value }],
      };

      const edgeKey = `${stateKey(node.state)}->${action}`;

      if (!seenEdges.has(edgeKey)) {
        seenEdges.add(edgeKey);
        tracesToExecute.push(child);
      }

      const childKey = stateKey(value);

      if (!seenStates.has(childKey)) {
        seenStates.add(childKey);
        queue.push(child);
      }
    }
  }

  return { visitedStates: seenStates.size, tracesToExecute };
};

const runOracleTraces = async (tracesToExecute: ReadonlyArray<TraceNode>) => {
  const { Feed, stream } = await import("../../src/index.ts");

  const contract = stream({
    id: "Fsm/T1OracleFeed",
    input: { room: Schema.String },
    output: RowItem,
    key: ["room"],
    services: [],
    delivers: "every",
    position: "seq",
    reconnect: {
      schedule: { base: Duration.seconds(5), factor: 1, max: Duration.seconds(5), attempts: 1 },
    },
    idleTime: Duration.seconds(10),
    subscribe: () => {
      throw new Error("Story uses Fake.stream");
    },
    catchUp: () => {
      throw new Error("Story uses Fake.stream");
    },
  });

  const fake = Fake.stream(contract);

  const TraceDef = definition({
    id: "Fsm/T1OracleTrace",
    states: ["OFF", "ON"],
    events: { Go: {}, Stop: {} },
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
      ON: {
        activities: [O.feed.subscribe(() => ({ room: "t1" }))],
        on: { Stop: S.OFF },
      },
    },
    on: {
      Got: { updateMemory: ({ event, memory }) => ({ got: [...memory.got, event.seq] }) },
      Gap: {},
      Err: {},
    },
  }));

  const setup = runtimeSetup({ app: app({ id: "t1-oracle", machines: { m: TraceM } }) });
  const t1Ref = actorRef(TraceM, "t1");

  type OracleWord = ReturnType<typeof fake.ignoreAbort>;

  type StepOp =
    | {
        readonly kind: "send";
        readonly event: ReturnType<typeof TraceDef.E.Go> | ReturnType<typeof TraceDef.E.Stop>;
      }
    | { readonly kind: "world"; readonly word: OracleWord | WorldWord }
    | { readonly kind: "advance"; readonly duration: Duration.Input };

  const stepOps: Record<ModelAction, (seqNo: number) => StepOp> = {
    Place: () => ({ kind: "send", event: TraceDef.E.Go() }),
    HoldAbort: () => ({ kind: "world", word: fake.ignoreAbort({ room: "t1" }) }),
    Unplace: () => ({ kind: "send", event: TraceDef.E.Stop() }),
    CloseReleased: () => ({ kind: "world", word: fake.close({ room: "t1" }) }),
    LiveProof: () => ({ kind: "world", word: fake.live({ room: "t1" }, { proof: "ok" }) }),
    LiveHead: (seqNo) => ({ kind: "world", word: fake.live({ room: "t1" }, { head: seqNo + 1 }) }),
    CatchUpDone: (seqNo) => ({
      kind: "world",
      word: fake.catchUpPage({ room: "t1" }, Feed.done({ items: [], proof: "ok", through: seqNo })),
    }),
    Data: (seqNo) => ({
      kind: "world",
      word: fake.emit({ room: "t1" }, { seq: seqNo, text: "d" }),
    }),
    DownErr: () => ({ kind: "world", word: fake.down({ room: "t1" }, "drop") }),
    IdleTimeout: () => ({ kind: "advance", duration: "11 seconds" }),
    ReconnectDue: () => ({ kind: "advance", duration: "6 seconds" }),
    Online: () => ({ kind: "world", word: Fake.network.online() }),
  };

  const applyOp = <Names extends string, RuleIds extends string>(
    chain: Story<Names, typeof TraceDef, RuleIds>,
    op: StepOp,
  ) => {
    if (op.kind === "send") return chain.send(t1Ref, op.event);

    if (op.kind === "world") return chain.world(op.word);

    return chain.advance(op.duration);
  };

  const executeTrace = async (trace: TraceNode, idx: number) => {
    const base = Story.app(setup, {
      id: `streams/t1-depth4/${String(idx)}`,
      fixtures: [fake.layer()],
      runRules,
    })
      .ensure(t1Ref)
      .send(t1Ref, TraceDef.E.Go());

    let seqNo = 1;

    const ops = trace.steps.map(({ action }) => {
      const built = stepOps[action](seqNo);

      if (action === "Data") seqNo += 1;

      return built;
    });

    const runBuilt = async <Names extends string, RuleIds extends string>(
      chain: Story<Names, typeof TraceDef, RuleIds>,
    ) => {
      const closed =
        trace.state.releasing > 0 || trace.state.holdOnClose
          ? chain.world(fake.close({ room: "t1" }))
          : chain;

      return await closed.run();
    };

    const c0 = applyOp(base, ops[0]!).checkpoint("s0");

    if (ops.length === 1) {
      const r = await runBuilt(c0);

      return [r.checkpoints.s0.read(t1Ref)!];
    }

    const c1 = applyOp(c0, ops[1]!).checkpoint("s1");

    if (ops.length === 2) {
      const r = await runBuilt(c1);

      return [r.checkpoints.s0.read(t1Ref)!, r.checkpoints.s1.read(t1Ref)!];
    }

    const c2 = applyOp(c1, ops[2]!).checkpoint("s2");

    if (ops.length === 3) {
      const r = await runBuilt(c2);

      return [
        r.checkpoints.s0.read(t1Ref)!,
        r.checkpoints.s1.read(t1Ref)!,
        r.checkpoints.s2.read(t1Ref)!,
      ];
    }

    const c3 = applyOp(c2, ops[3]!).checkpoint("s3");
    const r = await runBuilt(c3);

    return [
      r.checkpoints.s0.read(t1Ref)!,
      r.checkpoints.s1.read(t1Ref)!,
      r.checkpoints.s2.read(t1Ref)!,
      r.checkpoints.s3.read(t1Ref)!,
    ];
  };

  for (let idx = 0; idx < tracesToExecute.length; idx += 1) {
    const trace = tracesToExecute[idx]!;
    const snaps = await executeTrace(trace, idx);

    for (let s = 0; s < trace.steps.length; s += 1) {
      const { expected } = trace.steps[s]!;
      const row = TraceDef.O.feed.get(snaps[s]!.operations, { room: "t1" });

      const expectedRow =
        expected.phase === "Absent"
          ? Option.none()
          : Option.some(expect.objectContaining({ connection: expected.phase }));

      expect(row).toEqual(expectedRow);
    }
  }
};

describe("Streams T1, R7, R8, I4: Level-0 FSM oracle depth-4 runtime equivalence and PageResume bfcache recovery", () => {
  it("Streams T1: Level-0 pure FSM model explores all reachable states up to depth 4 including Flapping and Online and matches real runtime execution", async () => {
    const { visitedStates, tracesToExecute } = exploreDepth4Traces();
    const coveredActions = new Set(tracesToExecute.map((t) => t.steps.at(-1)!.action));
    const coveredPhases = new Set(tracesToExecute.map((t) => t.state.phase));

    expect(visitedStates).toBeGreaterThanOrEqual(12);
    expect(coveredActions).toEqual(new Set(ORACLE_ACTIONS));
    expect(coveredPhases).toEqual(
      new Set(["Absent", "Waiting", "Connecting", "Live", "Repairing", "Reconnecting", "Flapping"]),
    );

    await runOracleTraces(tracesToExecute);
  });

  it("Streams R7, R8, I4: Host.onHidden(pagehide) + PageResume(pageshow) restores stream cleanly without Interrupted and re-arms Alarm.StreamIdle by RuntimeDefaults.streamIdleGrace", async () => {
    const { Feed, stream } = await import("../../src/index.ts");

    const { buildRuntime, Host, PageResume, tabClock } =
      await import("../../src/host/internals.ts");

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
        schedule: { base: Duration.millis(50), factor: 1, max: Duration.millis(50), attempts: 2 },
      },
      idleTime: Duration.seconds(2),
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

    const hideListeners = new Set<(why: "hidden" | "pagehide") => void>();
    const resumeListeners = new Set<() => void>();

    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: (listener) => {
          hideListeners.add(listener);

          return () => void hideListeners.delete(listener);
        },
        sessionSeed: "3".padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- fails test cleanly if TestClock drain loops
        throw new Error("bfcache test loop did not settle");
      },
    );

    const platform = Context.add(tab.platform, PageResume, (listener) => {
      resumeListeners.add(listener);

      return () => void resumeListeners.delete(listener);
    });

    const fireHide = (why: "hidden" | "pagehide") => {
      for (const listener of Array.from(hideListeners)) listener(why);
      tab.settle();
    };

    const fireShow = () => {
      for (const listener of Array.from(resumeListeners)) listener();
      tab.settle();
    };

    const { runtime } = buildRuntime(
      { app: app({ id: "bfcache-host", machines: { m: M } }), services: bfLayer },
      platform,
      () => undefined,
      Option.none(),
    );

    try {
      tab.perform(runtime.ready());

      const actor = runtime.createActor(M, { input: {} });

      tab.settle();
      expect(subscribeCounts.opens).toBe(1);

      tab.perform(TestClock.adjust(Duration.millis(1900)));
      fireHide("pagehide");
      expect(subscribeCounts.opens).toBe(1);
      expect(Option.getOrThrow(actor.getSnapshot()).memory.sawInterrupted).toBe(false);

      fireShow();
      expect(subscribeCounts.opens).toBe(2);

      const resumedSnap = Option.getOrThrow(actor.getSnapshot());

      expect(resumedSnap.memory.sawInterrupted).toBe(false);
      expect(resumedSnap.memory.sawSilent).toBe(false);
      expect(Def.O.feed.get(resumedSnap.operations, { room: "bf" })).not.toEqual(
        Option.some(expect.objectContaining({ connection: "Down" })),
      );

      const graceMs = Duration.toMillis(RuntimeDefaults.streamIdleGrace);

      tab.perform(TestClock.adjust(Duration.millis(graceMs - 50)));
      expect(subscribeCounts.opens).toBe(2);
      expect(Option.getOrThrow(actor.getSnapshot()).memory.sawSilent).toBe(false);

      tab.perform(TestClock.adjust(Duration.millis(150)));
      expect(subscribeCounts.opens).toBe(3);
      expect(Option.getOrThrow(actor.getSnapshot()).memory.sawInterrupted).toBe(false);
    } finally {
      tab.perform(runtime.dispose());
    }
  });
});

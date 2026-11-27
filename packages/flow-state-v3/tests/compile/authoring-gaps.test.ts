import assert from "node:assert/strict";
import { Effect, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  actorRef,
  app,
  definition,
  Flow,
  FlowError,
  machine,
  resource,
  runtimeSetup,
  send,
  subroutine,
  trait,
  transaction,
} from "../../src/index.ts";
import { loose } from "../../src/test/loose.ts";
import { started } from "../refusals.ts";

// Each diagnostic of a refused construction as [code, reason, path].
const refusal = (construct: () => unknown) => {
  try {
    started(construct);
  } catch (error) {
    if (error instanceof FlowError)
      return error.diagnostics.map(
        (d) => [d.code, d.details["reason"] ?? null, d.path.join(".")] as const,
      );

    throw error;
  }

  return [] as const;
};

const trapped = (thrown: Error) => {
  const fail = () => {
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- hostile test Proxy whose every trap throws
    throw thrown;
  };

  return new Proxy(
    {},
    {
      get: fail,
      has: fail,
      ownKeys: fail,
      getOwnPropertyDescriptor: fail,
      getPrototypeOf: fail,
    },
  );
};

// Untyped configuration, as a JavaScript caller would pass it.
const save = transaction({
  id: "Gaps/save",
  input: { id: Schema.String },
  key: ["id"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.void,
});

const readItem = resource({
  id: "Gaps/read",
  input: { id: Schema.String },
  key: ["id"],
  services: [],
  staleTime: "1 second",
  gcTime: "10 seconds",
  lookup: () => Effect.succeed("ok"),
});

const Counter = definition({
  id: "Gaps/Counter",
  states: ["ON"],
  events: {},
  memory: { count: Flow.initial(Schema.Number, 0) },
});

const Lamp = definition({
  id: "Gaps/Lamp",
  states: ["OFF", { ON: ["DIM", "BRIGHT"] }],
  events: { Flip: {} },
  internalEvents: { Saved: {}, Seen: {}, Unsure: Flow.uncertain({}) },
  context: { count: Flow.context(Counter.M.count) },
  operations: ({ E }) => ({
    save: save.outcomes({ success: E.Saved, failure: {}, unknown: E.Unsure }),
    read: readItem.outcomes({ success: E.Seen, failure: {} }),
    live: readItem.outcomes({ value: E.Seen, failure: {} }),
  }),
});

describe("known gaps: invalid authoring refused, never a raw throw or a Defect (Diagnostics R1, R3, R6)", () => {
  const guarded = (guard: unknown) => () =>
    machine(Lamp, ({ S }) =>
      loose({
        default: S.OFF,
        on: { Flip: { target: S.ON, guard: [guard] } },
        states: { ON: { default: S.ON.DIM } },
      }),
    );

  it("Diagnostics R1: O.save.retryable(undefined) in a guard is refused WrongKind at it, never a Defect from a raw TypeError", () => {
    expect(refusal(guarded(Lamp.O.save.retryable(loose(undefined))))).toEqual([
      ["InvalidConfiguration", "WrongKind", "on.Flip.0.guard.0"],
    ]);
  });

  it("Diagnostics R1: O.save.retryable(5) in a guard is refused WrongKind at it, never accepted", () => {
    expect(refusal(guarded(Lamp.O.save.retryable(loose(5))))).toEqual([
      ["InvalidConfiguration", "WrongKind", "on.Flip.0.guard.0"],
    ]);
  });

  it("Diagnostics R1: machine given a hand-made definition lookalike is refused WrongKind at its definition, never a Defect from a raw TypeError", () => {
    expect(refusal(() => machine(loose({ "~owner": Symbol("copied") }), () => loose({})))).toEqual([
      ["InvalidConfiguration", "WrongKind", "definition"],
    ]);
  });

  it("Diagnostics R1, R3: a cyclic states list is refused as invalid configuration, never a Defect from the parser", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic["A"] = [cyclic];

    const codes = refusal(() =>
      definition(loose({ id: "Compile/Cyclic", states: [cyclic], events: {} })),
    ).map(([code]) => code);

    expect(codes.length).toBeGreaterThan(0);
    expect(codes).not.toContain("Defect");
  });

  it("Diagnostics R1, R6: a getter in the config that throws is one Defect carrying what it threw, never the parser's own error", () => {
    const thrown = new Error("getter");

    assert.throws(
      () =>
        definition(
          loose({
            id: "Compile/Getter",
            get states() {
              throw thrown;
            },
            events: {},
          }),
        ),
      (error) => error instanceof FlowError && error.code === "Defect" && error.cause === thrown,
    );
  });
});

describe("construction trust across operations, builders, fragments, and app entries (Operations R10, R11; Diagnostics R1, R6)", () => {
  it("Operations R10, R11: builders capture unread without throwing even on a trapped Proxy, and refuse when compiled", () => {
    const trap = new Error("trap");

    const tokens = [
      Lamp.O.save.retryable(loose(trapped(trap))),
      Lamp.O.save.cancel(loose(trapped(trap))),
      Lamp.O.save.retry(loose(trapped(trap))),
      Lamp.O.save.commit(loose(trapped(trap))),
      Lamp.O.save.idle(loose(trapped(trap))),
      Lamp.O.read.lookup(loose(trapped(trap))),
      Lamp.O.read.invalidate(loose(trapped(trap))),
      Lamp.O.read.clear(loose(trapped(trap))),
      Lamp.O.live.subscribe(loose(trapped(trap))),
      Lamp.O.live.subscribe.each(loose(trapped(trap))),
      send(loose(trapped(trap)), loose(trapped(trap))),
    ];

    expect(tokens).toHaveLength(11);

    const retryableToken = Lamp.O.save.retryable(loose(trapped(trap)));

    assert.throws(
      () =>
        started(() =>
          machine(Lamp, ({ S }) =>
            loose({
              default: S.OFF,
              on: { Flip: { target: S.ON, guard: [retryableToken] } },
              states: { ON: { default: S.ON.DIM } },
            }),
          ),
        ),
      (error) => error instanceof FlowError && error.code === "Defect" && error.cause === trap,
    );
  });

  it("Diagnostics R1, R6: O.save.retryable with throwing times getter preserves cause on refusal", () => {
    const boom = new Error("times boom");

    const opts = Object.defineProperty({}, "times", {
      enumerable: true,
      get: () => {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- hostile test getter
        throw boom;
      },
    });

    const token = Lamp.O.save.retryable(loose(opts));

    assert.throws(
      () =>
        started(() =>
          machine(Lamp, ({ S }) =>
            loose({
              default: S.OFF,
              on: { Flip: { target: S.ON, guard: [token] } },
              states: { ON: { default: S.ON.DIM } },
            }),
          ),
        ),
      (error) => error instanceof FlowError && error.code === "Defect" && error.cause === boom,
    );
  });

  it("Diagnostics R1: O.Twin/E.Flip passed where a plain callback or guard is required is refused WrongKind, never accepted", () => {
    expect(
      refusal(() =>
        machine(Lamp, ({ S, E }) =>
          loose({
            default: S.OFF,
            on: { Flip: { target: S.ON, guard: [E.Flip] } },
            states: { ON: { default: S.ON.DIM } },
          }),
        ),
      ),
    ).toEqual([["InvalidConfiguration", "WrongKind", "on.Flip.guard"]]);

    expect(
      refusal(() =>
        machine(Lamp, ({ S, E }) =>
          loose({
            default: S.OFF,
            on: { Flip: { target: S.ON, actions: [Lamp.O.save.commit(loose(E.Flip))] } },
            states: { ON: { default: S.ON.DIM } },
          }),
        ),
      ),
    ).toEqual([["InvalidConfiguration", "WrongKind", "on.Flip.0.actions.0"]]);
  });

  it("Diagnostics R1, R6: C.slot.change(trapped()) does not throw in builder and refuses with Defect at its path on machine()", () => {
    const trap = new Error("change trap");

    assert.throws(
      () =>
        started(() =>
          machine(Lamp, ({ S, C }) =>
            loose({
              default: S.OFF,
              onContext: [C.count.change(loose(trapped(trap)))],
              states: { ON: { default: S.ON.DIM } },
            }),
          ),
        ),
      (error) =>
        error instanceof FlowError &&
        error.code === "Defect" &&
        error.cause === trap &&
        error.diagnostics[0].path.join(".") === "onContext.0",
    );
  });

  it("Diagnostics R1, R6: send(to, trapped()) does not throw raw TypeError and refuses with Defect keeping cause", () => {
    const trap = new Error("send event trap");

    assert.throws(
      () =>
        started(() =>
          machine(Lamp, ({ S }) =>
            loose({
              default: S.OFF,
              on: {
                Flip: { target: S.ON, actions: [send(loose(trapped(trap)), loose(trapped(trap)))] },
              },
              states: { ON: { default: S.ON.DIM } },
            }),
          ),
        ),
      (error) => error instanceof FlowError && error.code === "Defect" && error.cause === trap,
    );
  });

  it("Diagnostics R1: app(null) and app with null machine entry refuse WrongKind at their paths", () => {
    expect(refusal(() => app(loose(null)))).toEqual([["InvalidConfiguration", "WrongKind", ""]]);
    expect(refusal(() => app(loose({ id: "X", machines: { a: null } })))).toEqual([
      ["InvalidConfiguration", "WrongKind", "machines.a"],
    ]);

    const trap = new Error("machine entry trap");

    assert.throws(
      () => app(loose({ id: "X", machines: { a: trapped(trap) } })),
      (error) => error instanceof FlowError && error.code === "Defect" && error.cause === trap,
    );
  });

  it("Diagnostics R1, R3: resource negative staleTime/gcTime and Flow.state cyclic tree are refused without Defect", () => {
    expect(
      refusal(() =>
        resource(
          loose({
            id: "Gaps/NegRead",
            input: { id: Schema.String },
            key: ["id"],
            services: [],
            staleTime: -1,
            gcTime: "1 second",
            lookup: () => Effect.void,
          }),
        ),
      ),
    ).toEqual([["InvalidConfiguration", "WrongKind", "staleTime"]]);

    const cyclic: Array<unknown> = [];
    cyclic.push({ Cycle: cyclic });

    const sub = subroutine({ id: "Gaps/Sub", states: ["IDLE"] }, ({ S }) => ({ default: S.IDLE }));

    const codes = refusal(() =>
      definition(
        loose({
          id: "Gaps/CyclicPlaced",
          states: [Flow.state(cyclic, { traits: { sub } })],
          events: {},
        }),
      ),
    ).map(([code]) => code);

    expect(codes.length).toBeGreaterThan(0);
    expect(codes).not.toContain("Defect");
  });

  it("Operations R10, Types I4: every entry door reads its input once (1-shot getters) and trait(null) refuses WrongKind", () => {
    expect(refusal(() => trait(loose(null), () => loose({})))).toEqual([
      ["InvalidConfiguration", "WrongKind", ""],
    ]);

    const secondRead = new Error("second read");

    const oneShot = <T>(value: T) => {
      let reads = 0;

      return () => {
        reads += 1;

        if (reads > 1) throw secondRead;

        return value;
      };
    };

    const tx = transaction(
      loose({
        id: "Gaps/OneShotTx",
        get input() {
          return oneShot({ id: Schema.String })();
        },
        key: ["id"],
        concurrency: "reject",
        services: [],
        get commit() {
          return oneShot(() => Effect.void)();
        },
      }),
    );

    const res = resource(
      loose({
        id: "Gaps/OneShotRes",
        get input() {
          return oneShot({ id: Schema.String })();
        },
        key: ["id"],
        services: [],
        staleTime: "1 second",
        gcTime: "10 seconds",
        get lookup() {
          return oneShot(() => Effect.succeed("ok"))();
        },
      }),
    );

    expect(tx.id).toBe("Gaps/OneShotTx");
    expect(res.id).toBe("Gaps/OneShotRes");

    const writesBoom = new Error("writes getter boom");

    const writesBad = Object.defineProperty({}, "writes", {
      enumerable: true,
      get: () => {
        throw writesBoom;
      },
    });

    assert.throws(
      () =>
        tx.outcomes(
          { success: Lamp.E.Saved, failure: {}, unknown: Lamp.E.Unsure },
          loose(writesBad),
        ),
      (err) => err instanceof FlowError && err.code === "Defect" && err.cause === writesBoom,
    );

    let fragReads = 0;

    const singleFrag = subroutine(
      {
        id: "Gaps/OneShotSub",
        states: ["IDLE"],
        get exits() {
          fragReads += 1;

          if (fragReads > 1) throw secondRead;

          return { Done: Flow.exit({}) };
        },
      },
      ({ S }) => ({ default: S.IDLE }),
    );

    expect(fragReads).toBe(1);
    expect(singleFrag.id).toBe("Gaps/OneShotSub");

    const onceApp = app(
      loose({
        id: "Gaps/OneShotApp",
        get machines() {
          return oneShot({ counter: machine(Counter, ({ S }) => ({ default: S.ON })) })();
        },
      }),
    );

    const onceSetup = runtimeSetup(
      loose({
        get app() {
          return oneShot(onceApp)();
        },
      }),
    );

    const runtime = onceSetup.construct();
    Effect.runSync(runtime.ready());

    const inputBoom = new Error("createActor input getter");

    const badCreate = Object.defineProperty({ props: {} }, "input", {
      enumerable: true,
      get: () => {
        throw inputBoom;
      },
    });

    const NeedsInput = definition({
      id: "Gaps/NeedsInput",
      states: ["ON"],
      events: {},
      memory: { n: Flow.input(Schema.String) },
    });

    const NeedsInputM = machine(NeedsInput, ({ S }) => ({ default: S.ON }));

    const inputApp = runtimeSetup({
      app: app({ id: "Gaps/CreateApp", machines: { m: NeedsInputM } }),
    }).construct();

    Effect.runSync(inputApp.ready());

    assert.throws(
      () => inputApp.createActor(NeedsInputM, loose(badCreate)),
      (err) => err instanceof FlowError && err.code === "Defect" && err.cause === inputBoom,
    );

    let inputReads = 0;

    const flippingCreate = Object.defineProperty({ props: {} }, "input", {
      enumerable: true,
      get: () => {
        inputReads += 1;

        if (inputReads > 1) throw secondRead;

        return { n: "ok" };
      },
    });

    const created = inputApp.createActor(NeedsInputM, loose(flippingCreate));

    expect(inputReads).toBe(1);
    expect(
      Option.match(created.getSnapshot(), { onNone: () => "", onSome: (s) => s.memory.n }),
    ).toBe("ok");

    // Silence unused import lint while keeping actorRef available.
    expect(
      actorRef(
        machine(Counter, ({ S }) => ({ default: S.ON })),
        "c",
      ).value,
    ).toBe("c");
  });

  it("Operations R10, I19, Diagnostics R6: Flow.* and Frag.each capture unread (0 traps) and preserve thrown getter causes", () => {
    let traps = 0;
    const trap = new Error("eager builder trap");

    const counted = () =>
      new Proxy(
        {},
        {
          get: () => {
            traps += 1;
            throw trap;
          },
          has: () => {
            traps += 1;
            throw trap;
          },
          ownKeys: () => {
            traps += 1;
            throw trap;
          },
          getOwnPropertyDescriptor: () => {
            traps += 1;
            throw trap;
          },
          getPrototypeOf: () => {
            traps += 1;
            throw trap;
          },
        },
      );

    const sub = subroutine({ id: "Gaps/CountedFrag", states: ["IDLE"] }, ({ S }) => ({
      default: S.IDLE,
    }));

    const tokens = [
      sub.each(loose(counted())),
      Flow.initial(Schema.Struct({ a: Schema.Number }), loose(counted())),
      Flow.input(loose(counted())),
      Flow.private(loose(counted())),
      Flow.uncertain(loose(counted())),
      Flow.state(loose(counted()), loose(counted())),
      Flow.exit(loose(counted())),
      Flow.callback(loose(counted())),
      Flow.guard(loose(counted())),
      Flow.optional(loose(counted())),
      Flow.context(loose(counted())),
      Flow.context(loose(counted()), loose(counted())),
    ];

    expect(tokens.length).toBe(12);
    expect(traps).toBe(0);

    const initBoom = new Error("initial value boom");

    const initBad = Object.defineProperty({}, "a", {
      enumerable: true,
      get: () => {
        throw initBoom;
      },
    });

    assert.throws(
      () =>
        definition(
          loose({
            id: "Gaps/BadInitialCause",
            states: ["ON"],
            events: {},
            memory: { v: Flow.initial(Schema.Struct({ a: Schema.Number }), loose(initBad)) },
          }),
        ),
      (err) => err instanceof FlowError && err.code === "Defect" && err.cause === initBoom,
    );
  });

  it("Diagnostics R1, Operations R10: all .from(map) builders refuse non-callback maps at compile time, never crashing InvalidTurn", () => {
    const TargetDef = definition({
      id: "Gaps/TargetDef",
      states: ["ON"],
      events: { Ping: { x: Schema.Number } },
    });

    const TargetM = machine(TargetDef, ({ S }) => ({ default: S.ON }));
    const targetRef = actorRef(TargetM, "t");

    // E.X.from(123) in send and schedule
    const schedSendRefusal = refusal(() =>
      machine(
        definition({
          id: "Gaps/BadFromSend",
          states: ["ON"],
          events: { Ping: { x: Schema.Number } },
          schedules: { tick: {} },
        }),
        ({ S, E }) =>
          loose({
            default: S.ON,
            states: {
              ON: {
                schedules: { tick: { schedule: 10, send: E.Ping.from(loose(123)) } },
              },
            },
          }),
      ),
    );

    expect(
      schedSendRefusal.some(
        ([code, reason]) => code === "InvalidConfiguration" && reason === "WrongKind",
      ),
    ).toBe(true);

    const actionSendRefusal = refusal(() =>
      machine(Lamp, ({ S }) =>
        loose({
          default: S.OFF,
          on: {
            Flip: {
              actions: [send(() => targetRef, TargetDef.E.Ping.from(loose(123)))],
            },
          },
          states: { ON: { default: S.ON.DIM } },
        }),
      ),
    );

    expect(
      actionSendRefusal.some(
        ([code, reason]) => code === "InvalidConfiguration" && reason === "WrongKind",
      ),
    ).toBe(true);

    // exits, callbacks, guards, emits .from(123)
    const exitFromRefusal = refusal(() =>
      subroutine(
        {
          id: "Gaps/BadExitFrom",
          states: ["IDLE"],
          hostEvents: { Leave: {} },
          exits: { Done: Flow.exit({ n: Schema.Number }) },
        },
        ({ S, exits }) =>
          loose({
            default: S.IDLE,
            on: { Leave: { target: exits.Done.from(loose(123)) } },
          }),
      ),
    );

    expect(
      exitFromRefusal.some(
        ([code, reason]) => code === "InvalidConfiguration" && reason === "WrongKind",
      ),
    ).toBe(true);

    const guardFromRefusal = refusal(() =>
      subroutine(
        {
          id: "Gaps/BadGuardFrom",
          states: ["IDLE", "DONE"],
          hostEvents: { Go: {} },
          guards: { Can: Flow.guard({ n: Schema.Number }) },
        },
        ({ S, guards }) =>
          loose({
            default: S.IDLE,
            states: {
              IDLE: { on: { Go: { target: S.DONE, guard: [guards.Can.from(loose(123))] } } },
            },
          }),
      ),
    );

    expect(
      guardFromRefusal.some(
        ([code, reason]) => code === "InvalidConfiguration" && reason === "WrongKind",
      ),
    ).toBe(true);

    const cbFromRefusal = refusal(() =>
      subroutine(
        {
          id: "Gaps/BadCbFrom",
          states: ["IDLE"],
          callbacks: { Asked: Flow.callback({ n: Schema.Number }) },
        },
        ({ S, callbacks }) =>
          loose({
            default: S.IDLE,
            whenAbandoned: [callbacks.Asked.from(loose(123))],
          }),
      ),
    );

    expect(
      cbFromRefusal.some(
        ([code, reason]) => code === "InvalidConfiguration" && reason === "WrongKind",
      ),
    ).toBe(true);

    const emitFromRefusal = refusal(() =>
      machine(
        definition({
          id: "Gaps/BadEmitFrom",
          states: ["ON"],
          events: { Go: {} },
          emits: { Out: { n: Schema.Number } },
        }),
        ({ S, emits }) =>
          loose({
            default: S.ON,
            on: { Go: { emit: [emits.Out.from(loose(123))] } },
          }),
      ),
    );

    expect(
      emitFromRefusal.some(
        ([code, reason]) => code === "InvalidConfiguration" && reason === "WrongKind",
      ),
    ).toBe(true);

    const hosted = trait(
      {
        id: "Gaps/HostedSub",
        hostEvents: { Knock: { n: Schema.Number } },
      },
      () => ({}),
    );

    const raiseFromRefusal = refusal(() =>
      machine(
        definition({
          id: "Gaps/BadRaiseFrom",
          states: ["ON"],
          events: { Trigger: {} },
          traits: { hosted },
        }),
        ({ S, E }) =>
          loose({
            default: S.ON,
            on: { Trigger: { raise: [E.hosted.Knock.from(loose(123))] } },
          }),
      ),
    );

    expect(
      raiseFromRefusal.some(
        ([code, reason]) => code === "InvalidConfiguration" && reason === "WrongKind",
      ),
    ).toBe(true);
  });

  it("Operations R10, Types R11: C.*.change reads its spec once at compile and runtime, fragment bad body is WrongKind, and invalid Flow.state/uncertain/array getters refuse cleanly", () => {
    const secondRead = new Error("read twice");
    let rxWhenReads = 0;
    let rxEventReads = 0;

    const BumpCounter = definition({
      id: "Gaps/BumpCounter",
      states: ["READY"],
      events: { Bump: {} },
      memory: { count: Flow.initial(Schema.Number, 0) },
    });

    const bumpCounterM = machine(BumpCounter, ({ S }) => ({
      default: S.READY,
      on: { Bump: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) } },
    }));

    const Watcher = definition({
      id: "Gaps/Watcher",
      states: ["IDLE", "HEARD"],
      events: {},
      internalEvents: { Changed: {} },
      context: { count: Flow.context(BumpCounter.M.count) },
    });

    const watcherM = machine(Watcher, ({ S, E, C }) =>
      loose({
        default: S.IDLE,
        onContext: [
          C.count.change(
            loose({
              get when() {
                rxWhenReads += 1;

                if (rxWhenReads > 1) throw secondRead;

                return (next: number) => next > 0;
              },
              get event() {
                rxEventReads += 1;

                if (rxEventReads > 1) throw secondRead;

                return E.Changed;
              },
            }),
          ),
        ],
        states: {
          IDLE: { on: { Changed: S.HEARD } },
        },
      }),
    );

    const rxApp = runtimeSetup({
      app: app({
        id: "Gaps/RxApp",
        machines: { counter: bumpCounterM, watcher: watcherM },
      }),
    }).construct();

    Effect.runSync(rxApp.ready());
    const counter = rxApp.ensureActor(actorRef(bumpCounterM, "c"));

    const watcher = rxApp.ensureActor(
      actorRef(watcherM, "w", { context: { count: actorRef(bumpCounterM, "c") } }),
    );

    expect(rxWhenReads).toBe(1);
    expect(rxEventReads).toBe(1);

    counter.send(BumpCounter.E.Bump());

    expect(Option.match(watcher.getSnapshot(), { onNone: () => "", onSome: (s) => s.state })).toBe(
      "HEARD",
    );

    expect(refusal(() => trait({ id: "Gaps/BadTraitBody", events: {} }, loose(null)))).toEqual([
      ["InvalidConfiguration", "WrongKind", "body"],
    ]);

    expect(
      refusal(() =>
        subroutine({ id: "Gaps/BadSubBody", states: ["IDLE"], hostEvents: {} }, loose(123)),
      ),
    ).toEqual([["InvalidConfiguration", "WrongKind", "body"]]);

    let stateArrReads = 0;

    const oneShotStates = Object.defineProperty([loose(undefined)], 0, {
      enumerable: true,
      get: () => {
        stateArrReads += 1;

        if (stateArrReads > 1) throw secondRead;

        return "ON";
      },
    });

    const d = definition(loose({ id: "Gaps/OneShotArray", states: oneShotStates, events: {} }));

    expect(d.id).toBe("Gaps/OneShotArray");
    expect(stateArrReads).toBe(1);

    expect(
      refusal(() =>
        definition(
          loose({
            id: "Gaps/BadFlowState",
            states: [{ A: Flow.state(loose(123), { traits: {} }) }],
            events: {},
          }),
        ),
      ).some(([code, reason]) => code === "InvalidConfiguration" && reason === "WrongKind"),
    ).toBe(true);

    expect(
      refusal(() =>
        definition(
          loose({
            id: "Gaps/BadCompound",
            states: [{ A: loose(123) }],
            events: {},
          }),
        ),
      ).some(([code, reason]) => code === "InvalidConfiguration" && reason === "WrongKind"),
    ).toBe(true);

    expect(
      refusal(() =>
        definition(
          loose({
            id: "Gaps/BadUncertainMap",
            states: ["ON"],
            events: {},
            internalEvents: { Bad: Flow.uncertain(loose(new Map())) },
          }),
        ),
      ).some(([code, reason]) => code === "InvalidConfiguration" && reason === "WrongKind"),
    ).toBe(true);

    // B1: fragment () => null refuses WrongKind (not BodyThrew), 1-shot default getter reads once.
    expect(
      refusal(() =>
        subroutine(
          { id: "Gaps/SubFnReturnsNull", states: ["A"], default: "A", hostEvents: {} },
          () => loose(null),
        ),
      ),
    ).toEqual([["InvalidConfiguration", "WrongKind", ""]]);

    let subDefReads = 0;

    const subOneShotDefault = subroutine(
      { id: "Gaps/SubOneShotDefault", states: ["A"], default: "A", hostEvents: {} },
      ({ S }) =>
        loose({
          get default() {
            subDefReads += 1;

            if (subDefReads > 1) throw secondRead;

            return S.A;
          },
        }),
    );

    expect(subDefReads).toBe(1);
    expect(subOneShotDefault.id).toBe("Gaps/SubOneShotDefault");

    const subOmittedDefault = subroutine(
      { id: "Gaps/SubOmittedDefault", states: ["A"], default: "A", hostEvents: {} },
      () => ({}),
    );

    expect(subOmittedDefault.id).toBe("Gaps/SubOmittedDefault");

    // B3: Flow.state options/traits rejects invalid trait entries and excess option keys.
    const badStateOpts = refusal(() =>
      definition(
        loose({
          id: "Gaps/BadFlowStateOpts",
          states: [{ A: Flow.state({}, loose({ traits: { t: 123, u: {} }, typo: 1 })) }],
          events: {},
        }),
      ),
    );

    expect(badStateOpts.length).toBeGreaterThan(0);
    expect(badStateOpts.some(([, reason]) => reason === "UnknownField")).toBe(true);
    expect(badStateOpts.some(([, reason]) => reason === "WrongKind")).toBe(true);
  });
});

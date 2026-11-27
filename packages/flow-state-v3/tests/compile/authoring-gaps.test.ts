import assert from "node:assert/strict";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  app,
  definition,
  Flow,
  FlowError,
  machine,
  resource,
  send,
  subroutine,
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
});

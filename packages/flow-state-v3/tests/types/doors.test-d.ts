import { Effect, Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import { definition, Flow, type Machine, machine, transaction } from "../../src/index.ts";

const ping = transaction({
  id: "types/doors/ping",
  input: { id: Schema.String },
  key: ["id"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.succeed({}),
});

const Lamp = definition({
  id: "types/doors/Lamp",
  states: ["OFF", "ON"],
  events: { Flip: { count: Schema.Number } },
  internalEvents: { Pinged: {}, Unsure: Flow.uncertain({}) },
  memory: { count: Flow.initial(Schema.Number, 0) },
  operations: ({ E }) => ({
    ping: ping.outcomes({ success: E.Pinged, failure: {}, unknown: E.Unsure }),
  }),
});

const pingBound = ping.outcomes({ success: Lamp.E.Pinged, failure: {}, unknown: Lamp.E.Unsure });
const commitToken = Lamp.O.ping.commit(() => ({ id: "x" }));

const readCount = (memory: typeof Lamp.Memory.Type) => memory.count;

const LampMachine = machine(Lamp, ({ S }) => ({
  default: S.OFF,
  states: {
    OFF: {
      on: {
        Flip: {
          target: S.ON,
          updateMemory: ({ memory, event }) => ({ count: readCount(memory) + event.count }),
        },
      },
    },
    ON: {},
  },
}));

const stateOf = (state: typeof Lamp.State.Type) => state;

describe("what the core calls on a made value is off its type (Operations R10, I19)", () => {
  it("Operations R10: a bound contract's textOfKey and call, and an operation token's make, are not on their public types", () => {
    expectTypeOf(pingBound).not.toHaveProperty("textOfKey");
    expectTypeOf(pingBound).not.toHaveProperty("call");
    expectTypeOf(commitToken).not.toHaveProperty("make");
    expectTypeOf(pingBound).toHaveProperty("contract");
    expectTypeOf(commitToken).toHaveProperty("operation");
  });

  it("Types PT7: made values pin exact derived types, negative rejections, and zero-annotation helpers", () => {
    expectTypeOf(Lamp.id).toEqualTypeOf<"types/doors/Lamp">();
    expectTypeOf(LampMachine).toEqualTypeOf<Machine<typeof Lamp, never, true>>();
    expectTypeOf(pingBound.contract).toEqualTypeOf<string>();
    expectTypeOf(pingBound.concurrency).toEqualTypeOf<
      "reject" | "latest" | "serialize" | "cancel"
    >();
    expectTypeOf(commitToken.operation).toEqualTypeOf<string>();
    expectTypeOf<typeof Lamp.State.Type>().toEqualTypeOf<"OFF" | "ON">();
    expectTypeOf(stateOf("OFF")).toEqualTypeOf<"OFF" | "ON">();
    expectTypeOf(Lamp.E.Flip({ count: 1 })).toEqualTypeOf<
      { readonly _tag: "Flip" } & { readonly count: number }
    >();

    // @ts-expect-error Operations R10: textOfKey stays off the public Bound type
    const _noTextOfKey: unknown = pingBound.textOfKey;
    // @ts-expect-error Operations R10: call stays off the public Bound type
    const _noCall: unknown = pingBound.call;
    // @ts-expect-error Operations R10: make stays off the public ActionToken type
    const _noMake: unknown = commitToken.make;
    // @ts-expect-error Types PT7: literal state union rejects unknown state names
    const _badState = stateOf("MISSING");

    void [_noTextOfKey, _noCall, _noMake, _badState];
  });
});

import { describe, expectTypeOf, it } from "vite-plus/test";
import { Context, Duration, Effect, Schema, SchemaGetter } from "effect";
import { type BodyTokens, definition, Flow } from "../../src/index.ts";

class Rates extends Context.Service<Rates, { readonly factor: number }>()("types/Rates") {}

const NeedsRates = Schema.Number.pipe(
  Schema.decodeTo(Schema.Number, {
    decode: SchemaGetter.transformEffect((n: number) => Rates.useSync((rates) => n * rates.factor)),
    encode: SchemaGetter.transform((n: number) => n),
  }),
);

const lamp = { id: "types/Lamp", states: ["OFF"], events: {} } as const;

describe("Machines O1, Compile R4, R5: a definition's fields and operations", () => {
  it("each wrong line fails to compile beside its exact right one", () => {
    expectTypeOf(
      definition({ ...lamp, memory: { level: Flow.initial(Schema.Number, 0) } }).Memory.Type,
    ).toEqualTypeOf<{ readonly level: number }>();

    void definition({
      ...lamp,
      memory: {
        // @ts-expect-error a memory field with no source (Machines O1, Compile R5)
        level: Schema.Number,
      },
    });

    expectTypeOf(Flow.initial(Schema.NullOr(Schema.Number), null).schema.Type).toEqualTypeOf<
      number | null
    >();

    // @ts-expect-error a Schema modifier over a Flow marker (Machines O1)
    void Schema.NullOr(Flow.initial(Schema.Number, 0));

    expectTypeOf(Flow.initial(Schema.Number, 0).schema.Type).toEqualTypeOf<number>();

    // @ts-expect-error a field Schema that needs services (Persistence O2)
    void Flow.initial(NeedsRates, 0);

    const withEvent = definition({ ...lamp, events: { X: {} } });
    const withContext = definition({ ...lamp, context: {} });
    const withOperations = definition({ ...lamp, operations: () => ({}) });

    expectTypeOf<keyof typeof withEvent.E>().toEqualTypeOf<"X">();
    expectTypeOf<keyof typeof withEvent.E.X.Type>().toEqualTypeOf<never>();
    expectTypeOf<keyof BodyTokens<typeof withContext>["C"]>().toEqualTypeOf<never>();
    expectTypeOf(definition({ ...lamp, context: {} }).id).toEqualTypeOf<"types/Lamp">();
    expectTypeOf<keyof typeof withOperations.O>().toEqualTypeOf<never>();
    expectTypeOf(definition({ ...lamp, operations: () => ({}) }).id).toEqualTypeOf<"types/Lamp">();

    void definition({
      ...lamp,
      events: {
        // @ts-expect-error a Flow.uncertain-shaped event with no fields (Compile R4; construction.test pairs it)
        X: { "~flow": "uncertain" },
      },
    });

    void definition({
      ...lamp,
      context: {
        // @ts-expect-error a context slot that is not Flow.context's (Compile R4; construction.test pairs it)
        c: 5,
      },
    });

    // @ts-expect-error a definition that is null (Compile R4; construction.test pairs it)
    void definition(null);

    void definition({
      ...lamp,
      // @ts-expect-error an operations callback that returns no record (Compile R4; construction.test pairs it)
      operations: () => undefined,
    });

    void definition({
      ...lamp,
      // @ts-expect-error an operations record whose value is not an operation (Compile R4; construction.test pairs it)
      operations: () => ({ save: 5 }),
    });

    void definition({
      ...lamp,
      memory: {
        // @ts-expect-error a constant start its field's Schema refuses (Compile R4, R6; construction.test pairs it)
        count: Flow.initial(Schema.Number, "0"),
      },
    });
  });
});

describe("Compile R5: Flow.initial takes a constant only", () => {
  it("a function start, which stores a value other fields determine, is a type error", () => {
    expectTypeOf(Flow.initial(Schema.String, "").schema.Type).toEqualTypeOf<string>();
    // @ts-expect-error Compile R5: a computed start
    void Flow.initial(Schema.String, (fields: { readonly email: string }) => fields.email);
  });
});

describe("Types O1: a definition's Input, Memory, Event, Emits, Props, and Snapshot Schemas keep their declared Encoded shapes", () => {
  it("Duration fields keep number Encoded shapes on Input, Memory, Event, Emits, Props, and Snapshot", () => {
    const Timed = definition({
      id: "types/Timed",
      states: ["READY"],
      events: { At: { when: Schema.DurationFromMillis }, Ping: {} },
      emits: { Sent: { took: Schema.DurationFromMillis } },
      props: {
        timeout: Schema.DurationFromMillis.pipe(Schema.withDecodingDefaultKey(Effect.succeed(100))),
      },
      memory: {
        created: Flow.initial(Schema.DurationFromMillis, Duration.zero),
        label: Flow.input(Schema.String),
        secret: Flow.private(Flow.initial(Schema.DurationFromMillis, Duration.zero)),
      },
    });

    expectTypeOf<typeof Timed.Input.Type>().toEqualTypeOf<{ readonly label: string }>();

    type TimedInEnc = { readonly label: string };

    type TimedMemEnc = {
      readonly created: number;
      readonly label: string;
      readonly secret: number;
    };

    type TimedEvEnc = { readonly _tag: "At"; readonly when: number } | { readonly _tag: "Ping" };

    type TimedPropsEnc = {
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- withDecodingDefaultKey makes encoded input key optional
      readonly timeout?: number;
    };

    type TimedEmitsEnc = { readonly took: number };

    type TimedSnapEnc = {
      readonly state: "READY";
      readonly memory: { readonly created: number; readonly label: string };
    };

    type ActualInEnc = typeof Timed.Input.Encoded;

    type ActualMemEnc = typeof Timed.Memory.Encoded;

    type ActualEvEnc = typeof Timed.Event.Encoded;

    type ActualPropsEnc = typeof Timed.Props.Encoded;

    type ActualEmitsEnc = typeof Timed.Emits.Sent.Encoded;

    type ActualSnapEnc = typeof Timed.Snapshot.Encoded;

    type BadEvEnc =
      | { readonly _tag: "At"; readonly when: Duration.Duration }
      | { readonly _tag: "Ping" };

    type BadPropsEnc = {
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- negative Props.Encoded refusal
      readonly timeout?: boolean;
    };

    type BadEmitsEnc = { readonly took: Duration.Duration };

    // FLOW_STATE_ALLOW_UNKNOWN: current Schema.Codec Encoded type on Snapshot before Types O1 lands
    type ErasedSnapEncoded = Readonly<Record<string, unknown>>;

    // @ts-expect-error Types O1: builds Input.Encoded; delete when built
    expectTypeOf<ActualInEnc>().toEqualTypeOf<TimedInEnc>();
    // @ts-expect-error Types O1: Input.Encoded keeps string, never number
    expectTypeOf<ActualInEnc>().toEqualTypeOf<{ readonly label: number }>();
    // @ts-expect-error Types O1: builds Memory.Encoded; delete when built
    expectTypeOf<ActualMemEnc>().toEqualTypeOf<TimedMemEnc>();
    // @ts-expect-error Types O1: Memory.Encoded encodes Duration to number, never Duration
    expectTypeOf<ActualMemEnc>().toEqualTypeOf<{
      readonly created: Duration.Duration;
      readonly label: string;
      readonly secret: number;
    }>();
    // @ts-expect-error Types O1: builds Event.Encoded; delete when built
    expectTypeOf<ActualEvEnc>().toEqualTypeOf<TimedEvEnc>();
    // @ts-expect-error Types O1: Event.Encoded encodes At.when as number, never Duration
    expectTypeOf<ActualEvEnc>().toEqualTypeOf<BadEvEnc>();
    expectTypeOf<ActualPropsEnc>().toEqualTypeOf<TimedPropsEnc>();
    // @ts-expect-error Types O1: Props.Encoded encodes timeout? as number, never boolean
    expectTypeOf<ActualPropsEnc>().toEqualTypeOf<BadPropsEnc>();
    expectTypeOf<ActualEmitsEnc>().toEqualTypeOf<TimedEmitsEnc>();
    // @ts-expect-error Types O1: Emits.Sent.Encoded encodes took as number, never Duration
    expectTypeOf<ActualEmitsEnc>().toEqualTypeOf<BadEmitsEnc>();
    // @ts-expect-error Types O1: builds Snapshot.Encoded; delete when built
    expectTypeOf<ActualSnapEnc>().toEqualTypeOf<TimedSnapEnc>();
    // @ts-expect-error Types O1: Snapshot.Encoded omits Flow.private secret field
    expectTypeOf<ActualSnapEnc>().toEqualTypeOf<{
      readonly state: "READY";
      readonly memory: TimedMemEnc;
    }>();

    const encodeTimedInput = (input: typeof Timed.Input.Type) =>
      Schema.encodeSync(Timed.Input)(input);

    const encodeTimedMem = (mem: typeof Timed.Memory.Type) => Schema.encodeSync(Timed.Memory)(mem);

    const encodeTimedEv = (ev: typeof Timed.Event.Type) => Schema.encodeSync(Timed.Event)(ev);

    const encodeTimedProps = (props: typeof Timed.Props.Type) =>
      Schema.encodeSync(Timed.Props)(props);

    const encodeTimedEmits = (emits: typeof Timed.Emits.Sent.Type) =>
      Schema.encodeSync(Timed.Emits.Sent)(emits);

    const encodeTimedSnap = (snap: typeof Timed.Snapshot.Type) =>
      Schema.encodeSync(Timed.Snapshot)(snap);

    expectTypeOf(encodeTimedInput).returns.toEqualTypeOf<ErasedSnapEncoded>();
    // @ts-expect-error Types O1: Schema.encodeSync(Timed.Input) returns TimedInEnc; delete when built
    expectTypeOf(encodeTimedInput).returns.toEqualTypeOf<TimedInEnc>();
    // @ts-expect-error Types O1: Schema.encodeSync(Timed.Input) preserves label string, never number
    expectTypeOf(encodeTimedInput).returns.toEqualTypeOf<{ readonly label: number }>();
    expectTypeOf(encodeTimedMem).returns.toEqualTypeOf<ErasedSnapEncoded>();
    // @ts-expect-error Types O1: Schema.encodeSync(Timed.Memory) returns TimedMemEnc; delete when built
    expectTypeOf(encodeTimedMem).returns.toEqualTypeOf<TimedMemEnc>();
    // @ts-expect-error Types O1: Schema.encodeSync(Timed.Memory) encodes Duration, never boolean
    expectTypeOf(encodeTimedMem).returns.toEqualTypeOf<{ readonly created: boolean }>();
    expectTypeOf(encodeTimedEv).returns.toEqualTypeOf<ErasedSnapEncoded>();
    // @ts-expect-error Types O1: Schema.encodeSync(Timed.Event) returns TimedEvEnc; delete when built
    expectTypeOf(encodeTimedEv).returns.toEqualTypeOf<TimedEvEnc>();
    // @ts-expect-error Types O1: Schema.encodeSync(Timed.Event) encodes At.when as number, never Duration
    expectTypeOf(encodeTimedEv).returns.toEqualTypeOf<BadEvEnc>();
    expectTypeOf(encodeTimedProps).returns.toEqualTypeOf<TimedPropsEnc>();
    // @ts-expect-error Types O1: Schema.encodeSync(Timed.Props) encodes timeout? as number, never boolean
    expectTypeOf(encodeTimedProps).returns.toEqualTypeOf<BadPropsEnc>();
    expectTypeOf(encodeTimedEmits).returns.toEqualTypeOf<TimedEmitsEnc>();
    // @ts-expect-error Types O1: Schema.encodeSync(Timed.Emits.Sent) encodes took as number, never Duration
    expectTypeOf(encodeTimedEmits).returns.toEqualTypeOf<BadEmitsEnc>();
    expectTypeOf(encodeTimedSnap).returns.toEqualTypeOf<ErasedSnapEncoded>();
    // @ts-expect-error Types O1: Schema.encodeSync(Timed.Snapshot) produces TimedSnapEnc; delete when built
    expectTypeOf(encodeTimedSnap).returns.toEqualTypeOf<TimedSnapEnc>();
    // @ts-expect-error Types O1: Schema.encodeSync(Timed.Snapshot) omits Flow.private secret field
    expectTypeOf(encodeTimedSnap).returns.toEqualTypeOf<{
      readonly state: "READY";
      readonly memory: TimedMemEnc;
    }>();
  });
});

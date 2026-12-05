import { type Cause, Data, Effect, Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import {
  type Attempt,
  type BodyTokens,
  definition,
  Flow,
  machine,
  type Machine,
  Outcome,
  resource,
  transaction,
} from "../../src/index.ts";
import type { NotSentWhy } from "../../src/host/internals.ts";

class TimedOut extends Schema.TaggedError<TimedOut>()("TimedOut", {}) {}

class Declined extends Schema.TaggedError<Declined>()("Declined", { code: Schema.String }) {}

class Missed extends Schema.TaggedError<Missed>()("Missed", {}) {}

declare const flipCoin: boolean;

const submit = transaction({
  id: "types/operations-endings/submit",
  input: { orderId: Schema.String, amount: Schema.Number },
  key: ["orderId"],
  concurrency: "reject",
  progress: Schema.Number,
  services: [],
  commit: () =>
    Effect.gen(function* () {
      if (flipCoin) return yield* new Declined({ code: "limit" });

      return yield* Outcome.unknown(new TimedOut());
    }),
});

const plainWrite = transaction({
  id: "types/operations-endings/plainWrite",
  input: { orderId: Schema.String },
  key: ["orderId"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.succeed({ ok: true }),
});

const fetchOrder = resource({
  id: "types/operations-endings/fetchOrder",
  input: { orderId: Schema.String },
  key: ["orderId"],
  services: [],
  staleTime: 0,
  gcTime: 0,
  lookup: () => Effect.fail(new Missed()),
});

const events = {
  Saved: { orderId: Schema.String, progress: Schema.Number, attemptId: Schema.String },
  Denied: { code: Schema.String },
  NotSent: { why: Schema.String, hasAttempt: Schema.Boolean },
  UnsureOutcome: Flow.uncertain({ errorTag: Schema.String }),
  UnsureStill: Flow.uncertain({}),
  UnsureRestored: Flow.uncertain({ keyId: Schema.String }),
  UnsureOther: Flow.uncertain({ tag: Schema.String }),
  PlainSaved: { orderId: Schema.String },
  Loaded: { orderId: Schema.String },
  LoadFailed: {},
} as const;

const OrderFlow = definition({
  id: "types/operations-endings/OrderFlow",
  states: ["IDLE"],
  events: { Submit: { orderId: Schema.String, amount: Schema.Number } },
  internalEvents: events,
  operations: ({ E }) => ({
    submit: submit.outcomes({
      success: E.Saved.from((_v, { key }) => ({
        orderId: key.orderId,
        progress: 0,
        attemptId: "a",
      })),
      failure: { Declined: E.Denied.from((e) => ({ code: e.code })) },
      notSent: E.NotSent.from((n) => ({ why: n._tag, hasAttempt: false })),
      unknown: E.UnsureStill,
    }),
    plain: plainWrite.outcomes({
      success: E.PlainSaved.from((_v, { key }) => ({ orderId: key.orderId })),
      failure: {},
      unknown: E.UnsureStill,
    }),
    fetchOrder: fetchOrder.outcomes({
      success: E.Loaded.from((_v, { key }) => ({ orderId: key.orderId })),
      failure: { Missed: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
    }),
  }),
});

const E = OrderFlow.E;

type SubmitInput = typeof OrderFlow.E.Submit.Type extends {
  readonly orderId: infer O;
  readonly amount: infer A;
}
  ? { readonly orderId: O; readonly amount: A }
  : never;

type SubmitKey = { readonly orderId: SubmitInput["orderId"] };

type ExpectedUnknown = Data.TaggedEnum<{
  // FLOW_STATE_ALLOW_UNKNOWN: Outcome.unknown error payload unless narrowed in contract
  Outcome: { error: unknown };
  // FLOW_STATE_ALLOW_UNKNOWN: StillUnknown definite failure
  StillUnknown: { failure: unknown };
  // FLOW_STATE_ALLOW_UNKNOWN: Defect holds Cause<unknown>
  Defect: { cause: Cause.Cause<unknown> };
  Cancelled: {};
  Restored: {};
  Interrupted: {};
  StorageFailure: {};
  Disposed: {};
  Abandoned: {};
}>;

const buildOrderMachine = ({ S, O }: BodyTokens<typeof OrderFlow>) =>
  machine(OrderFlow, () => ({
    default: S.IDLE,
    states: {
      IDLE: {
        on: { Submit: { actions: [O.submit.commit(({ event }) => event)] } },
      },
    },
  }));

const baseSubmit = submit.outcomes({
  success: E.Saved.from((_v, { key }) => ({ orderId: key.orderId, progress: 0, attemptId: "a" })),
  failure: { Declined: E.Denied.from((e) => ({ code: e.code })) },
  notSent: E.NotSent.from((n) => ({ why: n._tag, hasAttempt: false })),
  unknown: E.UnsureStill,
});

const basePlain = plainWrite.outcomes({
  success: E.PlainSaved.from((_v, { key }) => ({ orderId: key.orderId })),
  failure: {},
  unknown: E.UnsureStill,
});

const baseFetch = fetchOrder.outcomes({
  success: E.Loaded.from((_v, { key }) => ({ orderId: key.orderId })),
  failure: { Missed: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
});

const baseFetchSub = fetchOrder.outcomes({
  value: E.Loaded.from((_v, { key }) => ({ orderId: key.orderId })),
  failure: { Missed: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
});

describe("Operations O3: Flow.Unknown variants, unknown: record form, and Flow.ignore", () => {
  it("Flow.Unknown carries all nine tags with typed payloads and BodyTokens builds machine with zero annotations", () => {
    expectTypeOf(buildOrderMachine).returns.toEqualTypeOf<Machine<typeof OrderFlow, never, true>>();

    type ExpectedNotSentWhy =
      | "Rejected"
      | "Cancelled"
      | "StorageFailure"
      | "Disposed"
      | "NoPersistence"
      | "Unencodable"
      | "Restored";

    expectTypeOf<NotSentWhy>().toEqualTypeOf<ExpectedNotSentWhy>();

    expectTypeOf<Flow.Unknown>().toEqualTypeOf<ExpectedUnknown>();
  });

  it("unknown: accepts either one event, Flow.ignore, or a partial record with required otherwise", () => {
    expectTypeOf(
      submit.outcomes({
        success: E.Saved.from((_v, ctx) => {
          expectTypeOf(ctx.input).toEqualTypeOf<SubmitInput>();
          expectTypeOf(ctx.key).toEqualTypeOf<SubmitKey>();

          return {
            orderId: ctx.key.orderId,
            progress: 0,
            attemptId: ctx.input.orderId,
          };
        }),
        failure: {
          Declined: E.Denied.from((e, ctx) => {
            expectTypeOf(ctx.input).toEqualTypeOf<SubmitInput>();
            expectTypeOf(ctx.key).toEqualTypeOf<SubmitKey>();

            return { code: e.code };
          }),
        },
        notSent: E.NotSent.from((n, ctx) => {
          expectTypeOf(ctx.key).toEqualTypeOf<SubmitKey>();

          return { why: n._tag, hasAttempt: false };
        }),
        unknown: E.UnsureStill,
      }),
    ).toEqualTypeOf<typeof baseSubmit>();

    expectTypeOf(
      fetchOrder.outcomes({
        success: E.Loaded.from((_v, ctx) => {
          expectTypeOf(ctx.input).toEqualTypeOf<{ readonly orderId: string }>();
          expectTypeOf(ctx.key).toEqualTypeOf<{ readonly orderId: string }>();

          return { orderId: ctx.key.orderId };
        }),
        failure: { Missed: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
      }),
    ).toEqualTypeOf<typeof baseFetch>();

    submit.outcomes({
      success: E.Saved.from((_v, { attempt, progress, key }) => {
        expectTypeOf(attempt).toEqualTypeOf<Attempt<SubmitInput, SubmitKey>>();
        expectTypeOf(progress).toEqualTypeOf<number | undefined>();

        return { orderId: key.orderId, progress: progress ?? 0, attemptId: attempt.id };
      }),
      failure: { Declined: Flow.ignore },
      notSent: Flow.ignore,
      unknown: Flow.ignore,
    });

    submit.outcomes({
      success: E.Saved.from((_v, { key }) => ({
        orderId: key.orderId,
        progress: 0,
        attemptId: "a",
      })),
      failure: {
        Declined: E.Denied.from((e, { attempt, progress }) => {
          expectTypeOf(attempt).toEqualTypeOf<Attempt<SubmitInput, SubmitKey>>();
          expectTypeOf(progress).toEqualTypeOf<number | undefined>();

          return { code: e.code };
        }),
      },
      notSent: E.NotSent.from((n, { attempt, progress }) => {
        expectTypeOf(attempt).toEqualTypeOf<Attempt<SubmitInput, SubmitKey> | undefined>();
        expectTypeOf(progress).toEqualTypeOf<number | undefined>();

        return { why: n._tag, hasAttempt: attempt !== undefined };
      }),
      unknown: {
        Outcome: E.UnsureOutcome.from((u) => ({ errorTag: u._tag })),
        StillUnknown: E.UnsureStill,
        Cancelled: Flow.ignore,
        Restored: E.UnsureRestored.from((_u, { key }) => ({ keyId: key.orderId })),
        otherwise: E.UnsureOther.from((u) => ({ tag: u._tag })),
      },
    });

    submit.outcomes({
      success: E.Saved.from((_v, { key }) => ({
        orderId: key.orderId,
        progress: 0,
        attemptId: "a",
      })),
      failure: { Declined: Flow.ignore },
      // @ts-expect-error Operations O3: builds notSent attempt and narrows Attempt | undefined before reading id
      notSent: E.NotSent.from((n, ctx) => ({ why: n._tag, hasAttempt: ctx.attempt.id.length > 0 })),
      unknown: {
        Restored: Flow.ignore,
        otherwise: E.UnsureOther.from((u, ctx) => ({ tag: `${u._tag}:${ctx.key.orderId}` })),
      },
    });

    submit.outcomes({
      success: E.Saved.from((_v, { key }) => ({
        orderId: key.orderId,
        progress: 0,
        attemptId: "a",
      })),
      failure: { Declined: Flow.ignore },
      unknown: {
        Outcome: E.UnsureOutcome.from((u) => ({ errorTag: u._tag })),
        otherwise: Flow.ignore,
      },
    });

    expectTypeOf(
      plainWrite.outcomes({
        success: E.PlainSaved.from((_v, { key }) => ({ orderId: key.orderId })),
        failure: {},
        unknown: E.UnsureStill,
      }),
    ).toEqualTypeOf<typeof basePlain>();

    plainWrite.outcomes({
      success: E.PlainSaved.from((_v, { key, progress }) => {
        expectTypeOf(progress).toEqualTypeOf<undefined>();

        return { orderId: key.orderId };
      }),
      failure: {},
      unknown: E.UnsureStill,
    });

    plainWrite.outcomes({
      success: E.PlainSaved.from((_v, c) => ({
        // @ts-expect-error Operations O3: plain write progress is undefined, never number
        orderId: `${c.key.orderId}:${c.progress.toFixed()}`,
      })),
      failure: {},
      unknown: E.UnsureStill,
    });

    fetchOrder.outcomes({
      success: E.Loaded.from((_v, { attempt, progress, key }) => {
        expectTypeOf(attempt).toEqualTypeOf<undefined>();
        expectTypeOf(progress).toEqualTypeOf<undefined>();

        return { orderId: key.orderId };
      }),
      failure: {
        Missed: E.LoadFailed,
        Defect: Flow.ignore,
        Interrupted: Flow.ignore,
      },
    });

    fetchOrder.outcomes({
      // @ts-expect-error Operations O3: read MapperContext carries attempt: undefined, never Attempt
      success: E.Loaded.from((_v, ctx) => ({ orderId: `${ctx.key.orderId}:${ctx.attempt.id}` })),
      failure: { Missed: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
    });

    expectTypeOf(
      submit.outcomes({
        success: E.Saved.from((_v, { key }) => ({
          orderId: key.orderId,
          progress: 0,
          attemptId: "a",
        })),
        failure: { Declined: E.Denied.from((e) => ({ code: e.code })) },
        unknown: E.UnsureOther.from((u, { input, attempt, progress, key }) => {
          expectTypeOf(u).toEqualTypeOf<ExpectedUnknown>();
          expectTypeOf(input).toEqualTypeOf<SubmitInput>();
          expectTypeOf(attempt).toEqualTypeOf<Attempt<SubmitInput, SubmitKey>>();
          expectTypeOf(progress).toEqualTypeOf<number | undefined>();
          expectTypeOf(key).toEqualTypeOf<SubmitKey>();

          return { tag: `${u._tag}:${key.orderId}` };
        }),
      }),
    ).toEqualTypeOf<typeof baseSubmit>();

    expectTypeOf(
      submit.outcomes({
        success: E.Saved.from((_v, { key }) => ({
          orderId: key.orderId,
          progress: 0,
          attemptId: "a",
        })),
        failure: { Declined: E.Denied.from((e) => ({ code: e.code })) },
        unknown: E.UnsureOther.from((u, ctx) => ({
          tag: `${u._tag}:${ctx.key.orderId}`,
        })),
      }),
    ).toEqualTypeOf<typeof baseSubmit>();

    submit.outcomes({
      success: E.Saved.from((_v, { key }) => ({
        orderId: key.orderId,
        progress: 0,
        attemptId: "a",
      })),
      failure: { Declined: E.Denied.from((e) => ({ code: e.code })) },
      unknown: E.UnsureOther.from((u) => ({
        // @ts-expect-error Operations O3: single-event unknown mapper u has no bogusProp
        tag: u.bogusProp,
      })),
    });

    expectTypeOf(
      plainWrite.outcomes({
        success: E.PlainSaved.from((_v, { key }) => ({ orderId: key.orderId })),
        failure: {},
        unknown: E.UnsureOther.from((u, { attempt, progress, key }) => {
          expectTypeOf(u).toEqualTypeOf<ExpectedUnknown>();
          expectTypeOf(attempt).toEqualTypeOf<Attempt<SubmitKey, SubmitKey>>();
          expectTypeOf(progress).toEqualTypeOf<undefined>();

          return { tag: `${u._tag}:${key.orderId}` };
        }),
      }),
    ).toEqualTypeOf<typeof basePlain>();
  });

  it("refuses unknown: record without otherwise, non-Flow.Unknown key, non-uncertain target, and Flow.ignore on success or value", () => {
    expectTypeOf(
      submit.outcomes({
        success: E.Saved.from((_v, { key }) => ({
          orderId: key.orderId,
          progress: 0,
          attemptId: "a",
        })),
        failure: { Declined: E.Denied.from((e) => ({ code: e.code })) },
        unknown: E.UnsureStill,
      }),
    ).toEqualTypeOf<typeof baseSubmit>();

    expectTypeOf(
      fetchOrder.outcomes({
        success: E.Loaded.from((_v, { key }) => ({ orderId: key.orderId })),
        failure: { Missed: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
      }),
    ).toEqualTypeOf<typeof baseFetch>();

    submit.outcomes({
      success: E.Saved.from((_v, { key }) => ({
        orderId: key.orderId,
        progress: 0,
        attemptId: "a",
      })),
      failure: { Declined: E.Denied.from((e) => ({ code: e.code })) },
      // @ts-expect-error Operations O3: unknown record requires otherwise
      unknown: { Cancelled: E.UnsureStill },
    });

    submit.outcomes({
      success: E.Saved.from((_v, { key }) => ({
        orderId: key.orderId,
        progress: 0,
        attemptId: "a",
      })),
      failure: { Declined: E.Denied.from((e) => ({ code: e.code })) },
      unknown: {
        // @ts-expect-error Operations O3: Timeout is not a Flow.Unknown tag
        Timeout: E.UnsureStill,
        otherwise: E.UnsureStill,
      },
    });

    submit.outcomes({
      success: E.Saved.from((_v, { key }) => ({
        orderId: key.orderId,
        progress: 0,
        attemptId: "a",
      })),
      failure: { Declined: E.Denied.from((e) => ({ code: e.code })) },
      unknown: {
        // @ts-expect-error Operations O3: unknown target must be Flow.uncertain or Flow.ignore
        Restored: E.Denied,
        otherwise: E.UnsureStill,
      },
    });

    submit.outcomes({
      // @ts-expect-error Operations O3: Flow.ignore is not a target for success
      success: Flow.ignore,
      failure: { Declined: E.Denied.from((e) => ({ code: e.code })) },
      unknown: E.UnsureStill,
    });

    expectTypeOf(
      fetchOrder.outcomes({
        value: E.Loaded.from((_v, { key, placeholder, attempt, progress }) => {
          expectTypeOf(placeholder).toEqualTypeOf<boolean>();
          expectTypeOf(attempt).toEqualTypeOf<undefined>();
          expectTypeOf(progress).toEqualTypeOf<undefined>();

          return { orderId: key.orderId };
        }),
        failure: { Missed: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
      }),
    ).toEqualTypeOf<typeof baseFetchSub>();

    fetchOrder.outcomes({
      success: E.Loaded.from((_v, ctx) => ({
        // @ts-expect-error Operations O3: lookup success mapper has no placeholder field from PlacedContext
        orderId: `${ctx.key.orderId}:${String(ctx.placeholder)}`,
      })),
      failure: { Missed: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
    });

    // @ts-expect-error Operations O3: cannot provide both success and value on one read binding
    fetchOrder.outcomes({
      success: E.Loaded.from((_v, { key }) => ({ orderId: key.orderId })),
      value: E.Loaded.from((_v, { key }) => ({ orderId: key.orderId })),
      failure: { Missed: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
    });

    submit.outcomes({
      success: E.Saved.from((_v, { key }) => ({
        orderId: key.orderId,
        progress: 0,
        attemptId: "a",
      })),
      failure: { Declined: Flow.ignore },
      // @ts-expect-error Operations O3: empty unknown record without otherwise is refused
      unknown: {},
    });

    fetchOrder.outcomes({
      // @ts-expect-error Operations O3: Flow.ignore is not a target for value
      value: Flow.ignore,
      failure: { Missed: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
    });
  });

  it("NotSentWhy includes Restored so exhaustive matches cover every runtime reason", () => {
    expectTypeOf<"Cancelled" extends NotSentWhy ? true : false>().toEqualTypeOf<true>();
    expectTypeOf<"Restored" extends NotSentWhy ? true : false>().toEqualTypeOf<true>();
  });
});

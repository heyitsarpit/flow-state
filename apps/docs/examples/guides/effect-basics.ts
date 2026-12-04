// Effect basics guide
// [!region full]
import assert from "node:assert/strict";
import { Context, Effect, Layer, Option, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "flow-state";
import { Declined, NoResponse } from "../bank/parts/api.ts";

// [!region schemas]
export const Balance = Schema.Struct({ cents: Schema.Number });

export type DepositInput = {
  readonly account: string;
  readonly cents: number;
  readonly key: string;
};
// [!endregion schemas]

// [!region post-deposit]
const postDeposit = (input: DepositInput) =>
  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps browser fetch
  Effect.tryPromise({
    try: () =>
      fetch(`/api/accounts/${input.account}/deposits`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": input.key },
        body: JSON.stringify({ account: input.account, cents: input.cents }),
      }),
    catch: (error) => new NoResponse({ why: String(error) }), // [!code hl]
  });
// [!endregion post-deposit]

// [!region port]
export class BankApi extends Context.Service<
  BankApi,
  {
    readonly deposit: (
      input: DepositInput,
    ) => Effect.Effect<{ readonly cents: number }, Declined | NoResponse>;
  }
>()("Guide/EffectBankApi") {}
// [!endregion port]

// [!region run-deposit]
const runDeposit = (input: DepositInput) =>
  BankApi.use((bank) => bank.deposit(input)).pipe(
    Effect.flatMap((done) => Outcome.success(done)),
    Effect.catchTag("Declined", (error) => Outcome.failure(error)), // [!code hl]
    Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)), // [!code hl]
  );
// [!endregion run-deposit]

// [!region live]
export const BankLive = Layer.succeed(BankApi, {
  deposit: (input) =>
    Effect.gen(function* () {
      const res = yield* postDeposit(input);

      if (res.ok) return { cents: input.cents };

      if (res.status === 422) return yield* Effect.fail(new Declined({ code: "limit" }));

      return yield* Effect.fail(new NoResponse({ why: String(res.status) }));
    }),
});
// [!endregion live]

const deposit = transaction({
  id: "Guide/effectDeposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject",
  services: [BankApi],
  commit: (input, { attempt }) => runDeposit({ ...input, key: attempt.id }),
});

const MAIN_ACCOUNT = { account: "main" } as const;
const byMain = () => MAIN_ACCOUNT;

export const Deposit = definition({
  id: "Guide/EffectDeposit",
  states: ["OPEN", "DONE", "REFUSED", "CHECKING"],
  events: { Send: { cents: Schema.Number }, Retry: {}, Dismiss: {} },
  internalEvents: {
    Done: {},
    Refused: { code: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  operations: ({ E }) => ({
    deposit: deposit.outcomes({
      success: E.Done,
      failure: { Declined: E.Refused.from((error) => ({ code: error.code })) },
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })),
      unknown: E.Unsure,
    }),
  }),
});

export const DepositMachine = machine(Deposit, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Done: S.DONE,
    Refused: S.REFUSED,
    NotSent: [
      { guard: [({ event }) => event.why === "Rejected" || deny("OtherReason")] },
      { target: S.REFUSED },
    ],
    Unsure: S.CHECKING,
  },
  states: {
    OPEN: {
      on: {
        Send: {
          guard: [O.deposit.idle(byMain)],
          actions: [O.deposit.commit(({ event }) => ({ ...MAIN_ACCOUNT, cents: event.cents }))],
        },
      },
    },
    DONE: {},
    REFUSED: { on: { Dismiss: S.OPEN } },
    CHECKING: {
      on: {
        Retry: {
          guard: [O.deposit.retryable(byMain, { times: 2 })],
          target: S.OPEN,
          actions: [O.deposit.retry(byMain)],
        },
        Dismiss: { target: S.OPEN, actions: [O.deposit.cancel(byMain)] },
      },
    },
  },
}));

export const depositActor = actorRef(DepositMachine, "main");
export const bankApp = app({ id: "guide/effect-basics", machines: { deposit: DepositMachine } });
export const bankSetup = runtimeSetup({ app: bankApp, services: BankLive });

export const runEffectBasics = Effect.gen(function* () {
  const testSetup = runtimeSetup({
    app: bankApp,
    services: Layer.succeed(BankApi, { deposit: ({ cents }) => Effect.succeed({ cents }) }),
  });

  const runtime = testSetup.construct();
  yield* runtime.ready();
  const actor = runtime.ensureActor(depositActor);
  actor.send(Deposit.E.Send({ cents: 500 }));
  assert.ok(Option.isSome(actor.getSnapshot()));
  yield* runtime.dispose();
  assert.ok(Layer.isLayer(BankLive));
});
// [!endregion full]

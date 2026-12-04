// Writes guide
// [!region full]
import assert from "node:assert/strict";
import { Context, Effect, Exit, Layer, Option, Schema } from "effect";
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
import { Fake, Story } from "flow-state/testing";

// [!region port-live]
export class Declined extends Schema.TaggedError<Declined>()("Declined", { code: Schema.String }) {}

export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {
  why: Schema.String,
}) {}

export type DepositInput = {
  readonly account: string;
  readonly cents: number;
  readonly key: string;
  readonly ifMatch?: Option.Option<number> | undefined;
};

export class BankApi extends Context.Service<
  BankApi,
  {
    readonly balance: (account: string) => Effect.Effect<{ readonly cents: number }, NoResponse>;
    readonly deposit: (
      input: DepositInput,
    ) => Effect.Effect<{ readonly cents: number }, Declined | NoResponse>;
  }
>()("Guide/WritesBankApi") {}

export const BankLive = Layer.succeed(BankApi, {
  balance: () => Effect.succeed({ cents: 0 }),
  deposit: (input) =>
    // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps fetch
    Effect.tryPromise({
      try: () =>
        fetch(`/api/accounts/${input.account}/deposits`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": input.key },
          body: JSON.stringify({ cents: input.cents }),
        }),
      catch: (error) => new NoResponse({ why: String(error) }),
    }).pipe(
      Effect.flatMap((res) =>
        res.ok
          ? Effect.succeed({ cents: input.cents })
          : Effect.fail(new Declined({ code: "limit" })),
      ),
    ),
});
// [!endregion port-live]

// [!region basic-tx]
export const deposit = transaction({
  id: "Guide/writesDeposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject", // [!code hl]
  services: [BankApi],
  commit: (input, { attempt }) =>
    BankApi.use((bank) => bank.deposit({ ...input, key: attempt.id })).pipe(
      Effect.flatMap(Outcome.success),
      Effect.catchTag("Declined", Outcome.failure),
      Effect.catchTag("NoResponse", Outcome.unknown), // [!code hl]
    ),
});
// [!endregion basic-tx]

// [!region idempotent-tx]
export const trackedDeposit = transaction({
  id: "Guide/trackedDeposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject",
  idempotency: ["account", "cents"], // [!code hl]
  progress: Schema.Number,
  guarded: true,
  services: [BankApi],
  commit: (input, { attempt, basedOn, progress }) => {
    progress(0.5);

    return BankApi.use((bank) =>
      bank.deposit({ ...input, key: attempt.id, ifMatch: basedOn }),
    ).pipe(
      Effect.flatMap(Outcome.success),
      Effect.catchTag("Declined", Outcome.failure),
      Effect.catchTag("NoResponse", Outcome.unknown),
    );
  },
});
// [!endregion idempotent-tx]

const MAIN_ACCOUNT = { account: "main" } as const;
const byMain = () => MAIN_ACCOUNT;

// [!region after-def]
export const Deposit = definition({
  id: "Guide/WritesDeposit",
  states: ["OPEN", "DONE", "REFUSED", "CHECKING"],
  events: { Send: { cents: Schema.Number }, CheckBalance: {}, Retry: {}, Dismiss: {}, Reset: {} },
  internalEvents: {
    BalanceLoaded: { cents: Schema.Number },
    Done: {},
    Refused: { code: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
    Offline: {},
  },
  memory: {
    balanceBeforeCents: Flow.initial(Schema.Number, 0),
    lastCents: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    deposit: deposit.outcomes({
      success: E.Done,
      failure: { Declined: E.Refused.from((error) => ({ code: error.code })) },
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })), // [!code hl]
      unknown: E.Unsure,
    }),
  }),
});
// [!endregion after-def]

// [!region after-machine]
export const DepositMachine = machine(Deposit, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    BalanceLoaded: {},
    Done: S.DONE,
    Refused: S.REFUSED,
    NotSent: [
      { guard: [({ event }) => event.why === "Rejected" || deny("OtherReason")] },
      { target: S.REFUSED },
    ],
    Unsure: S.CHECKING, // [!code hl]
    Offline: {},
    Reset: { target: S.OPEN, actions: [O.deposit.cancel(byMain)] },
  },
  states: {
    OPEN: {
      on: {
        Send: {
          guard: [O.deposit.idle(byMain)],
          updateMemory: ({ event }) => ({ lastCents: event.cents }),
          actions: [O.deposit.commit(({ event }) => ({ ...MAIN_ACCOUNT, cents: event.cents }))],
        },
      },
    },
    DONE: {},
    REFUSED: { on: { Dismiss: S.OPEN } },
    CHECKING: {
      on: {
        CheckBalance: S.DONE,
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
// [!endregion after-machine]

const WritesServer = Fake.server("WritesServer", {
  truth: Schema.Struct({ balance: Schema.Number }),
  initial: { balance: 0 },
  endpoints: {
    deposit: Fake.call({
      request: { account: Schema.String, cents: Schema.Number, key: Schema.String },
      success: Schema.Struct({ cents: Schema.Number }),
      failure: Declined,
      idempotencyKey: "key",
      handle: (truth: { readonly balance: number }, { cents }) => ({
        truth: { balance: truth.balance + cents },
        exit: Exit.succeed({ cents }),
      }),
    }),
  },
  lost: () => new NoResponse({ why: "lost" }),
});

const WritesFake = Layer.effect(
  BankApi,
  Effect.map(WritesServer, (s) => ({
    balance: () => Effect.succeed({ cents: 0 }),
    deposit: (input) => s.deposit(input),
  })),
);

export const depositActor = actorRef(DepositMachine, "main");

export const writesSetup = runtimeSetup({
  app: app({ id: "guide/writes", machines: { deposit: DepositMachine } }),
  services: BankLive,
});

export const writesLostThenRetries = Story.app(writesSetup, {
  id: "guide-writes/retry",
  fixtures: [WritesFake],
  runRules: [],
})
  .ensure(depositActor)
  .world(WritesServer.deposit.drop({ at: "response" }))
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("checking")
  .send(depositActor, Deposit.E.Retry())
  .checkpoint("done");

export const checkWritesStory = Effect.gen(function* () {
  yield* Effect.void;
  assert.ok(writesLostThenRetries.id.length > 0 && trackedDeposit.id.length > 0);
});
// [!endregion full]

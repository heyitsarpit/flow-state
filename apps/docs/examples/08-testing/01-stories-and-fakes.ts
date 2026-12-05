// Stories and fakes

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

export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {
  why: Schema.String,
}) {}

export class BankApi extends Context.Service<
  BankApi,
  {
    readonly deposit: (input: {
      readonly cents: number;
      readonly key: string;
    }) => Effect.Effect<{ readonly balance: number }, NoResponse>;
  }
>()("Docs/BankApi") {}

const BankLive = (origin: string) =>
  Layer.succeed(
    BankApi,
    BankApi.of({
      deposit: ({ cents, key }) =>
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the bank is reached with fetch
        Effect.tryPromise({
          try: async () => {
            const response = await fetch(`${origin}/deposits`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "Idempotency-Key": key },
              body: JSON.stringify({ cents }),
            });

            return Schema.decodeUnknownSync(Schema.Struct({ balance: Schema.Number }))(
              await response.json(),
            );
          },
          catch: (error) => new NoResponse({ why: String(error) }),
        }),
    }),
  );

export const Bank = Fake.server("Bank", {
  truth: Schema.Struct({ balance: Schema.Number }),
  initial: { balance: 0 },
  endpoints: {
    deposit: Fake.call({
      request: { cents: Schema.Number, key: Schema.String },
      success: Schema.Struct({ balance: Schema.Number }),
      failure: Schema.Never,
      idempotencyKey: "key",
      handle: (truth: { readonly balance: number }, { cents }) => {
        const balance = truth.balance + cents;

        return { truth: { balance }, exit: Exit.succeed({ balance }) };
      },
    }),
  },
  lost: () => new NoResponse({ why: "lost" }),
});

export const BankFake = Layer.effect(
  BankApi,
  Effect.map(Bank, (bank) => BankApi.of({ deposit: bank.deposit })),
);

export const deposit = transaction({
  id: "Docs/deposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject",
  services: [BankApi],
  commit: (input, { attempt }) =>
    BankApi.use((bank) => bank.deposit({ cents: input.cents, key: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});

const MAIN = { account: "main" } as const;
const byMain = () => MAIN;

export const Account = definition({
  id: "Docs/Account",
  states: ["READY", "DONE", "CHECKING"],
  events: { Deposit: { cents: Schema.Number }, Retry: {}, Dismiss: {} },
  internalEvents: {
    Deposited: { balance: Schema.Number },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: { balance: Flow.initial(Schema.Number, 0) },
  operations: ({ E }) => ({
    deposit: deposit.outcomes({
      success: E.Deposited.from((done) => ({ balance: done.balance })),
      failure: {},
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })),
      unknown: E.Unsure,
    }),
  }),
});

export const AccountMachine = machine(Account, ({ S, O }) => ({
  default: S.READY,
  on: {
    Deposited: { target: S.DONE, updateMemory: ({ event }) => ({ balance: event.balance }) },
    NotSent: [
      { guard: [({ event }) => event.why === "Rejected" || deny("OtherReason")] },
      { target: S.READY },
    ],
    Unsure: S.CHECKING,
  },
  states: {
    READY: {
      on: {
        Deposit: {
          guard: [O.deposit.idle(byMain)],
          actions: [O.deposit.commit(({ event }) => ({ ...MAIN, cents: event.cents }))],
        },
      },
    },
    DONE: {},
    CHECKING: {
      on: {
        Retry: {
          guard: [O.deposit.retryable(byMain, { times: 2 })],
          target: S.READY,
          actions: [O.deposit.retry(byMain)],
        },
        Dismiss: { target: S.READY, actions: [O.deposit.cancel(byMain)] },
      },
    },
  },
}));

export const account = actorRef(AccountMachine, "main");

export const bankSetup = runtimeSetup({
  app: app({ id: "bank", machines: { account: AccountMachine } }),
  services: BankLive("https://bank.example"),
});

const bankStory = (id: string) =>
  Story.app(bankSetup, { id, fixtures: [BankFake], runRules: [] }).ensure(account);

export const held = bankStory("bank/held")
  .world(Bank.deposit.hold())
  .send(account, Account.E.Deposit({ cents: 500 }))
  .checkpoint("waiting")
  .world(Bank.deposit.release())
  .checkpoint("landed");

const heldRun = await held.run();
const waitingSnap = heldRun.checkpoints.waiting.read(account);

assert.equal(waitingSnap?.state, "READY");

assert.equal(
  Option.exists(Account.O.deposit.get(waitingSnap.operations, MAIN), (r) => r.pending),
  true,
);

assert.equal(heldRun.checkpoints.waiting.read(Bank).balance, 0);

assert.equal(heldRun.checkpoints.landed.read(account)?.state, "DONE");

assert.equal(heldRun.checkpoints.landed.read(Bank).balance, 500);

assert.equal(heldRun.checkpoints.landed.read(Bank.deposit).length, 1);

export const lost = bankStory("bank/lost")
  .world(Bank.deposit.drop({ at: "response" }))
  .send(account, Account.E.Deposit({ cents: 500 }))
  .checkpoint("checking");

const lostRun = await lost.run();

assert.equal(lostRun.checkpoints.checking.read(Bank).balance, 500);

assert.equal(lostRun.checkpoints.checking.read(account)?.state, "CHECKING");
// [!endregion full]

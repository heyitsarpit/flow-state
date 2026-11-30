// Stories and fakes

// Prose: TBD

import assert from "node:assert/strict";
import { Context, Effect, Exit, Layer, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "flow-state";
import { Fake, Story } from "flow-state/testing";

// Prose: TBD

// Example: the service the app calls
export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {
  why: Schema.String,
}) {}

export class BankApi extends Context.Service<
  BankApi,
  {
    readonly deposit: (input: {
      readonly cents: number;
    }) => Effect.Effect<{ readonly balance: number }, NoResponse>;
  }
>()("Docs/BankApi") {}

// Prose: TBD

// Example: the real port over fetch, which a Story replaces
export const BankLive = (origin: string) =>
  Layer.succeed(
    BankApi,
    BankApi.of({
      deposit: ({ cents }) =>
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the bank is reached with fetch
        Effect.tryPromise({
          try: async () => {
            const response = await fetch(`${origin}/deposits`, {
              method: "POST",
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

// Prose: TBD

// Example: a fake server that stands in for the bank, and the port fake over it
export const Bank = Fake.server("Bank", {
  truth: Schema.Struct({ balance: Schema.Number }),
  initial: { balance: 0 },
  endpoints: {
    deposit: Fake.call({
      request: { cents: Schema.Number },
      success: Schema.Struct({ balance: Schema.Number }),
      failure: Schema.Never,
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

// Prose: TBD

// Example: the machine under test
export const deposit = transaction({
  id: "Docs/deposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject",
  services: [BankApi],
  commit: (input) =>
    BankApi.use((bank) => bank.deposit({ cents: input.cents })).pipe(
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});

export const Account = definition({
  id: "Docs/Account",
  states: ["READY", "SENDING", "DONE", "CHECKING"],
  events: { Deposit: { cents: Schema.Number } },
  internalEvents: { Deposited: { balance: Schema.Number }, Unsure: Flow.uncertain({}) },
  memory: { balance: Flow.initial(Schema.Number, 0) },
  operations: ({ E }) => ({
    deposit: deposit.outcomes({
      success: E.Deposited.from((done) => ({ balance: done.balance })),
      failure: {},
      unknown: E.Unsure,
    }),
  }),
});

export const AccountMachine = machine(Account, ({ S, O }) => ({
  default: S.READY,
  on: {
    Deposited: { target: S.DONE, updateMemory: ({ event }) => ({ balance: event.balance }) },
    Unsure: { target: S.CHECKING, actions: [O.deposit.cancel] },
  },
  states: {
    READY: {
      on: {
        Deposit: {
          target: S.SENDING,
          actions: [O.deposit.commit(({ event }) => ({ account: "main", cents: event.cents }))],
        },
      },
    },
    SENDING: {},
    DONE: {},
    CHECKING: {},
  },
}));

export const account = actorRef(AccountMachine, "main");

export const bankSetup = runtimeSetup({
  app: app({ id: "bank", machines: { account: AccountMachine } }),
  services: BankLive("https://bank.example"),
});

export const bankStory = (id: string) =>
  Story.app(bankSetup, { id, fixtures: [BankFake], runRules: [] }).ensure(account);

// Prose: TBD

// Example: hold the bank's answer, then let it through
export const held = bankStory("bank/held")
  .world(Bank.deposit.hold())
  .send(account, Account.E.Deposit({ cents: 500 }))
  .checkpoint("waiting")
  .world(Bank.deposit.release())
  .checkpoint("landed");

// Example: check the machine waited and what the bank saw
const heldRun = await held.run();

assert.equal(heldRun.checkpoints.waiting.read(account)?.state, "SENDING");

assert.equal(heldRun.checkpoints.waiting.read(Bank).balance, 0);

assert.equal(heldRun.checkpoints.landed.read(account)?.state, "DONE");

assert.equal(heldRun.checkpoints.landed.read(Bank).balance, 500);

assert.equal(heldRun.checkpoints.landed.read(Bank.deposit).length, 1);

// Prose: TBD

// Example: lose the answer after the bank took the deposit
export const lost = bankStory("bank/lost")
  .world(Bank.deposit.drop({ at: "response" }))
  .send(account, Account.E.Deposit({ cents: 500 }))
  .checkpoint("unsure");

// Example: check the deposit landed and the machine does not claim it did
const lostRun = await lost.run();

assert.equal(lostRun.checkpoints.unsure.read(Bank).balance, 500);

assert.equal(lostRun.checkpoints.unsure.read(account)?.state, "CHECKING");

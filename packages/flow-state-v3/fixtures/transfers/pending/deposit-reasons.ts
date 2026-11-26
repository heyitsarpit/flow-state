import { Effect, Layer, Match, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "../../../src/index.ts";
import { AvailableLive } from "../adapters/accounts.ts";
import { BankLive } from "../adapters/bank.ts";
import { Deposits, DepositsApi, DepositsFake, DepositsLive } from "../machines/deposit.ts";
import { available } from "../operations/reads.ts";
import { Accounts } from "../server/accounts.ts";
import { Bank } from "../server/bank.ts";
import { AvailableFake, BankFake } from "../server/layer.ts";
import { BankApi, Declined } from "../services.ts";

export const depositTracked = transaction({
  id: "transfers/deposit-tracked",
  input: { depositId: Schema.String, cents: Schema.Number, parts: Schema.Number },
  key: ["depositId"],
  idempotency: ["depositId"],
  concurrency: "reject",
  progress: Schema.Number,
  services: [DepositsApi],
  commit: (input, { report }) =>
    Effect.gen(function* () {
      if (input.cents > 1000) {
        return yield* Effect.fail(new Declined({ code: "limit" }));
      }

      const api = yield* DepositsApi;
      const count = Math.max(1, input.parts);

      for (let i = 1; i <= count; i++) {
        yield* report(i / count);
      }

      return yield* api
        .part(
          { depositId: input.depositId, part: count, of: count },
          { idempotencyKey: input.depositId },
        )
        .pipe(Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)));
    }),
});

export const queuedTransfer = transaction({
  id: "transfers/queued-transfer",
  input: { transferId: Schema.String, cents: Schema.Number },
  key: ["transferId"],
  concurrency: "serialize",
  services: [BankApi],
  commit: (input, { attempt }) =>
    BankApi.use((api) => api.transfer(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});

export const makeDepositReasonsApp = () => {
  const DepositReasons = definition({
    id: "transfers/DepositReasons",
    states: ["READY"],
    events: {
      Deposit: { depositId: Schema.String, cents: Schema.Number, parts: Schema.Number },
      CancelDeposit: { depositId: Schema.String },
      QueueSend: { transferId: Schema.String, cents: Schema.Number },
      CancelSend: { transferId: Schema.String },
      CheckAvailable: { account: Schema.String },
    },
    internalEvents: {
      DepositDone: { depositId: Schema.String, lastProgress: Schema.Number },
      DepositUnsureOutcome: Flow.uncertain({ tag: Schema.String, lastProgress: Schema.Number }),
      DepositUnsureStill: Flow.uncertain({ tag: Schema.String }),
      DepositUnsureRestored: Flow.uncertain({ depositId: Schema.String }),
      DepositUnsureOther: Flow.uncertain({ tag: Schema.String }),
      SendDone: { receipt: Schema.String },
      SendDeclined: { code: Schema.String },
      SendNotSent: { why: Schema.String, attemptPresent: Schema.Boolean },
      SendUnsure: Flow.uncertain({ tag: Schema.String }),
      BalanceLoaded: { cents: Schema.Number },
      BalanceFailed: {},
    },
    memory: {
      lastLog: Flow.initial(Schema.String, "none"),
      lastProgress: Flow.initial(Schema.Number, 0),
      restoredWhy: Flow.initial(Schema.String, "none"),
      lastBalance: Flow.initial(Schema.Number, 0),
    },
    operations: ({ E }) => ({
      depositTracked: depositTracked.outcomes({
        success: E.DepositDone.from((_v, { key, progress }) => ({
          depositId: key.depositId,
          lastProgress: progress ?? 0,
        })),
        failure: {
          Declined: Flow.ignore,
        },
        notSent: Flow.ignore,
        unknown: {
          Outcome: E.DepositUnsureOutcome.from((u, { progress }) => ({
            tag: u._tag,
            lastProgress: progress ?? 0,
          })),
          StillUnknown: E.DepositUnsureStill.from((u) => ({ tag: u._tag })),
          Cancelled: Flow.ignore,
          Restored: E.DepositUnsureRestored.from((_u, { key }) => ({
            depositId: key.depositId,
          })),
          otherwise: E.DepositUnsureOther.from((u) => ({ tag: u._tag })),
        },
      }),
      queuedTransfer: queuedTransfer.outcomes({
        success: E.SendDone.from((r) => ({ receipt: r.receipt })),
        failure: {
          Declined: E.SendDeclined.from((e) => ({ code: e.code })),
        },
        notSent: E.SendNotSent.from((n, { attempt }) => ({
          why: Match.value(n.why).pipe(
            Match.when("Restored", () => "Restored"),
            Match.orElse((other) => other),
          ),
          attemptPresent: attempt !== undefined,
        })),
        unknown: E.SendUnsure.from((u) => ({ tag: u._tag })),
      }),
      available: available.outcomes({
        success: E.BalanceLoaded.from((r) => ({ cents: r.cents })),
        failure: {
          Defect: Flow.ignore,
          Interrupted: Flow.ignore,
        },
      }),
    }),
  });

  const DepositReasonsMachine = machine(DepositReasons, ({ S, O }) => ({
    default: S.READY,
    states: {
      READY: {
        on: {
          Deposit: { actions: [O.depositTracked.commit(({ event }) => event)] },
          CancelDeposit: {
            actions: [O.depositTracked.cancel(({ event }) => ({ depositId: event.depositId }))],
          },
          QueueSend: { actions: [O.queuedTransfer.commit(({ event }) => event)] },
          CancelSend: {
            actions: [O.queuedTransfer.cancel(({ event }) => ({ transferId: event.transferId }))],
          },
          CheckAvailable: {
            actions: [O.available.lookup(({ event }) => ({ account: event.account }))],
          },
          DepositDone: {
            updateMemory: ({ event }) => ({
              lastLog: `done:${event.depositId}`,
              lastProgress: event.lastProgress,
            }),
          },
          DepositUnsureOutcome: {
            updateMemory: ({ event }) => ({
              lastLog: `unknown:${event.tag}`,
              lastProgress: event.lastProgress,
            }),
          },
          DepositUnsureStill: {
            updateMemory: ({ event }) => ({ lastLog: `still:${event.tag}` }),
          },
          DepositUnsureRestored: {
            updateMemory: ({ event }) => ({ lastLog: `restored:${event.depositId}` }),
          },
          DepositUnsureOther: {
            updateMemory: ({ event }) => ({ lastLog: `other:${event.tag}` }),
          },
          SendNotSent: {
            updateMemory: ({ event }) => ({ restoredWhy: event.why }),
          },
          BalanceLoaded: {
            updateMemory: ({ event }) => ({ lastBalance: event.cents }),
          },
        },
      },
    },
  }));

  const reasonsActor = actorRef(DepositReasonsMachine, "reasons");

  const transfersSetup = runtimeSetup({
    app: app({
      id: "transfers-reasons",
      machines: { DepositReasons: DepositReasonsMachine },
    }),
    services: Layer.mergeAll(
      layerIndexedDb(),
      DepositsLive("https://deposits.example"),
      BankLive("https://bank.example"),
      AvailableLive("https://accounts.example"),
    ),
    scope: "transfers-reasons",
    persistence: { captureMs: 0 },
  });

  const reasonStory = (id: string) =>
    Story.app(transfersSetup, { id, fixtures: [DepositsFake, BankFake, AvailableFake] }).ensure(
      reasonsActor,
    );

  const unknownReasonsStory = reasonStory("transfers/unknown-reasons")
    .world(Deposits.part.lose())
    .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-1", cents: 500, parts: 2 }))
    .checkpoint("afterOutcomeUnknown")
    .world(Deposits.part.hold())
    .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-2", cents: 200, parts: 1 }))
    .send(reasonsActor, DepositReasons.E.CancelDeposit({ depositId: "dep-2" }))
    .checkpoint("afterCancelledIgnore")
    .world(Fake.unload(), Fake.reload())
    .checkpoint("afterReload")
    .world(Deposits.part.die("interrupted-dep"))
    .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-3", cents: 150, parts: 1 }))
    .checkpoint("afterOtherwise")
    .world(Bank.transfer.hold())
    .send(reasonsActor, DepositReasons.E.QueueSend({ transferId: "tx-1", cents: 100 }))
    .send(reasonsActor, DepositReasons.E.QueueSend({ transferId: "tx-1", cents: 50 }))
    .world(Fake.unload(), Fake.reload())
    .checkpoint("afterQueueRestored")
    .world(Bank.transfer.release());

  const ignoredFailureAndNotSentStory = reasonStory("transfers/ignored-outcomes")
    .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-fail", cents: 2000, parts: 3 }))
    .checkpoint("afterIgnoredFailure")
    .world(Accounts.balance.die("defect-read"))
    .send(reasonsActor, DepositReasons.E.CheckAvailable({ account: "checking" }))
    .checkpoint("afterIgnoredReadDefect")
    .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-done", cents: 300, parts: 2 }))
    .checkpoint("afterDone");

  const readLookupRowStory = reasonStory("transfers/read-lookup")
    .send(reasonsActor, DepositReasons.E.CheckAvailable({ account: "checking" }))
    .checkpoint("afterLookup");

  return {
    DepositReasons,
    DepositReasonsMachine,
    reasonsActor,
    unknownReasonsStory,
    ignoredFailureAndNotSentStory,
    readLookupRowStory,
  };
};

export const makeReadLookupApp = () => {
  const BalanceView = definition({
    id: "transfers/BalanceView",
    states: ["READY"],
    events: { CheckAvailable: { account: Schema.String } },
    internalEvents: { BalanceLoaded: { cents: Schema.Number }, BalanceFailed: {} },
    operations: ({ E }) => ({
      available: available.outcomes({
        success: E.BalanceLoaded.from((r) => ({ cents: r.cents })),
        failure: { Defect: E.BalanceFailed, Interrupted: E.BalanceFailed },
      }),
    }),
  });

  const BalanceViewMachine = machine(BalanceView, ({ S, O }) => ({
    default: S.READY,
    states: {
      READY: {
        on: {
          CheckAvailable: {
            actions: [O.available.lookup(({ event }) => ({ account: event.account }))],
          },
        },
      },
    },
  }));

  const viewer = actorRef(BalanceViewMachine, "viewer");

  const setup = runtimeSetup({
    app: app({ id: "transfers-balance", machines: { BalanceView: BalanceViewMachine } }),
    services: Layer.merge(AvailableLive("https://accounts.example"), layerIndexedDb()),
    scope: "transfers-balance",
    persistence: { captureMs: 0 },
  });

  const story = Story.app(setup, { id: "transfers/balance-lookup", fixtures: [AvailableFake] })
    .ensure(viewer)
    .send(viewer, BalanceView.E.CheckAvailable({ account: "checking" }))
    .checkpoint("afterLookup");

  return { BalanceView, viewer, story };
};

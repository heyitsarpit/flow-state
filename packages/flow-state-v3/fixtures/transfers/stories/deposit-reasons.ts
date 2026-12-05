import { Layer, Match, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  RuntimeDefaults,
  runtimeSetup,
} from "../../../src/index.ts";
import { AccountsLive, AvailableLive } from "../adapters/accounts.ts";
import { BankLive } from "../adapters/bank.ts";
import { bankAll } from "../app.ts";
import { Deposits, DepositsFake, DepositsLive } from "../machines/deposit.ts";
import { available } from "../operations/reads.ts";
import { Bank } from "../server/bank.ts";
import { AccountsFake, AvailableFake, BankFake } from "../server/layer.ts";
import { depositTracked, queuedTransfer, rejectTransfer } from "../operations/deposit-contracts.ts";

export const DepositReasons = definition({
  id: "Bank/DepositReasons",
  persist: true,
  states: ["READY"],
  events: {
    Deposit: { depositId: Schema.String, cents: Schema.Number, parts: Schema.Number },
    CancelDeposit: { depositId: Schema.String },
    RetryDeposit: { depositId: Schema.String },
    QueueSend: { transferId: Schema.String, cents: Schema.Number },
    RetrySend: { transferId: Schema.String },
    CancelSend: { transferId: Schema.String },
    RejectSend: { transferId: Schema.String, cents: Schema.Number },
    CheckAvailable: { account: Schema.String },
  },
  internalEvents: {
    DepositDone: {
      depositId: Schema.String,
      lastProgress: Schema.Number,
      attemptId: Schema.String,
    },
    DepositUnsureOutcome: Flow.uncertain({ tag: Schema.String, lastProgress: Schema.Number }),
    DepositUnsureStill: Flow.uncertain({ tag: Schema.String }),
    DepositUnsureRestored: Flow.uncertain({ depositId: Schema.String }),
    DepositUnsureDefect: Flow.uncertain({ tag: Schema.String }),
    DepositUnsureStorage: Flow.uncertain({ tag: Schema.String }),
    DepositUnsureDisposed: Flow.uncertain({ tag: Schema.String }),
    DepositUnsureOther: Flow.uncertain({ tag: Schema.String }),
    SendDone: { receipt: Schema.String },
    SendDeclined: { code: Schema.String },
    SendNotSent: { why: Schema.String, attemptPresent: Schema.Boolean },
    RejectNotSent: { why: Schema.String, attemptPresent: Schema.Boolean },
    SendUnsureOutcome: Flow.uncertain({ tag: Schema.String }),
    SendUnsureStill: Flow.uncertain({ tag: Schema.String }),
    SendUnsureOther: Flow.uncertain({ tag: Schema.String }),
    RejectUnsure: Flow.uncertain({ tag: Schema.String }),
    BalanceLoaded: { cents: Schema.Number },
  },
  memory: {
    lastLog: Flow.initial(Schema.String, "none"),
    lastProgress: Flow.initial(Schema.Number, 0),
    lastAttemptId: Flow.initial(Schema.String, ""),
    restoredDepositId: Flow.initial(Schema.String, ""),
    sendLog: Flow.initial(Schema.String, "none"),
    restoredWhy: Flow.initial(Schema.String, "none"),
    restoredAttemptPresent: Flow.initial(Schema.Boolean, true),
    storageNotSentWhy: Flow.initial(Schema.String, "none"),
    storageAttemptPresent: Flow.initial(Schema.Boolean, false),
    rejectNotSentWhy: Flow.initial(Schema.String, "none"),
    rejectAttemptPresent: Flow.initial(Schema.Boolean, true),
    lastBalance: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    depositTracked: depositTracked.outcomes({
      success: E.DepositDone.from((_v, { key, progress, attempt }) => ({
        depositId: key.depositId,
        lastProgress: progress ?? 0,
        attemptId: attempt.id,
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
        Defect: E.DepositUnsureDefect.from((u) => ({ tag: u._tag })),
        StorageFailure: E.DepositUnsureStorage.from((u) => ({ tag: u._tag })),
        Disposed: E.DepositUnsureDisposed.from((u) => ({ tag: u._tag })),
        otherwise: E.DepositUnsureOther.from((u) => ({ tag: u._tag })),
      },
    }),
    queuedTransfer: queuedTransfer.outcomes({
      success: E.SendDone.from((r) => ({ receipt: r.receipt })),
      failure: {
        Declined: E.SendDeclined.from((e) => ({ code: e.code })),
      },
      notSent: E.SendNotSent.from((n, { attempt }) => ({
        why: Match.value(n._tag).pipe(
          Match.when("Restored", () => "Restored"),
          Match.orElse((other) => other),
        ),
        attemptPresent: attempt !== undefined,
      })),
      unknown: {
        Outcome: E.SendUnsureOutcome.from((u) => ({ tag: u._tag })),
        StillUnknown: E.SendUnsureStill.from((u) => ({ tag: u._tag })),
        otherwise: E.SendUnsureOther.from((u) => ({ tag: u._tag })),
      },
    }),
    rejectTransfer: rejectTransfer.outcomes({
      success: E.SendDone.from((r) => ({ receipt: r.receipt })),
      failure: {
        Declined: E.SendDeclined.from((e) => ({ code: e.code })),
      },
      notSent: E.RejectNotSent.from((n, { attempt }) => ({
        why: n._tag,
        attemptPresent: attempt !== undefined,
      })),
      unknown: E.RejectUnsure.from((u) => ({ tag: u._tag })),
    }),
    available: available.outcomes({
      success: E.BalanceLoaded.from((r) => ({ cents: r.cents })),
      failure: {
        NoAnswer: Flow.ignore,
        Defect: Flow.ignore,
        Interrupted: Flow.ignore,
      },
    }),
  }),
});

export const DepositReasonsMachine = machine(DepositReasons, ({ S, O }) => ({
  default: S.READY,
  states: {
    READY: {
      on: {
        Deposit: { actions: [O.depositTracked.commit(({ event }) => event)] },
        CancelDeposit: {
          actions: [O.depositTracked.cancel(({ event }) => ({ depositId: event.depositId }))],
        },
        RetryDeposit: {
          actions: [O.depositTracked.retry(({ event }) => ({ depositId: event.depositId }))],
        },
        QueueSend: { actions: [O.queuedTransfer.commit(({ event }) => event)] },
        RetrySend: {
          actions: [O.queuedTransfer.retry(({ event }) => ({ transferId: event.transferId }))],
        },
        CancelSend: {
          actions: [O.queuedTransfer.cancel(({ event }) => ({ transferId: event.transferId }))],
        },
        RejectSend: { actions: [O.rejectTransfer.commit(({ event }) => event)] },
        CheckAvailable: {
          actions: [O.available.lookup(({ event }) => ({ account: event.account }))],
        },
        DepositDone: {
          updateMemory: ({ event }) => ({
            lastLog: `done:${event.depositId}`,
            lastProgress: event.lastProgress,
            lastAttemptId: event.attemptId,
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
          updateMemory: ({ event }) => ({
            lastLog: `restored:${event.depositId}`,
            restoredDepositId: event.depositId,
          }),
        },
        DepositUnsureDefect: {
          updateMemory: ({ event }) => ({ lastLog: `defect:${event.tag}` }),
        },
        DepositUnsureStorage: {
          updateMemory: ({ event }) => ({ lastLog: `storage:${event.tag}` }),
        },
        DepositUnsureDisposed: {
          updateMemory: ({ event }) => ({ lastLog: `disposed:${event.tag}` }),
        },
        DepositUnsureOther: {
          updateMemory: ({ event }) => ({ lastLog: `other:${event.tag}` }),
        },
        SendDone: {
          updateMemory: ({ event }) => ({ sendLog: `done:${event.receipt}` }),
        },
        SendUnsureOutcome: {
          updateMemory: ({ event }) => ({ sendLog: `unknown:${event.tag}` }),
        },
        SendUnsureStill: {
          updateMemory: ({ event }) => ({ sendLog: `still:${event.tag}` }),
        },
        SendUnsureOther: {
          updateMemory: ({ event }) => ({ sendLog: `other:${event.tag}` }),
        },
        SendNotSent: {
          updateMemory: ({ event }) =>
            event.why === "Restored"
              ? { restoredWhy: event.why, restoredAttemptPresent: event.attemptPresent }
              : { storageNotSentWhy: event.why, storageAttemptPresent: event.attemptPresent },
        },
        RejectNotSent: {
          updateMemory: ({ event }) => ({
            rejectNotSentWhy: event.why,
            rejectAttemptPresent: event.attemptPresent,
          }),
        },
        BalanceLoaded: {
          updateMemory: ({ event }) => ({ lastBalance: event.cents }),
        },
      },
    },
  },
}));

export const reasonsActor = actorRef(DepositReasonsMachine, "reasons");

export const bankReasonsApp = app({
  id: "bank",
  machines: {
    ...bankAll.machines,
    reasons: DepositReasonsMachine,
  },
});

export const reasonsSetup = runtimeSetup({
  app: bankReasonsApp,
  services: Layer.mergeAll(
    BankLive("https://bank.example"),
    AccountsLive("https://accounts.example"),
    AvailableLive("https://accounts.example"),
    DepositsLive("https://deposits.example"),
    layerIndexedDb(),
  ),
  scope: "bank",
  persistence: { captureMs: 0 },
});

const reasonStory = (id: string) =>
  Story.app(reasonsSetup, {
    id,
    fixtures: [DepositsFake, BankFake, AvailableFake, AccountsFake],
    runRules,
  }).ensure(reasonsActor);

export const unknownReasonsStory = reasonStory("transfers/unknown-reasons")
  .world(Deposits.part.hold(), Deposits.part.hold())
  .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-1", cents: 500, parts: 2 }))
  .world(Deposits.part.release(), Deposits.part.lose())
  .checkpoint("afterOutcomeUnknown")
  .world(Deposits.part.hold())
  .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-2", cents: 200, parts: 1 }))
  .send(reasonsActor, DepositReasons.E.CancelDeposit({ depositId: "dep-2" }))
  .checkpoint("afterCancelledIgnore")
  .world(Deposits.part.hold())
  .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-restore", cents: 150, parts: 1 }))
  .reload()
  .checkpoint("afterReload")
  .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "defect-dep", cents: 150, parts: 1 }))
  .checkpoint("afterDefect")
  .send(
    reasonsActor,
    DepositReasons.E.Deposit({ depositId: "interrupt-dep", cents: 100, parts: 1 }),
  )
  .checkpoint("afterInterrupted")
  .world(Bank.transfer.drop({ at: "request" }))
  .send(reasonsActor, DepositReasons.E.QueueSend({ transferId: "tx-1", cents: 200 }))
  .world(Bank.limit({ cents: 50 }))
  .send(reasonsActor, DepositReasons.E.RetrySend({ transferId: "tx-1" }))
  .checkpoint("afterStillUnknown")
  .world(Fake.storage.refuse())
  .send(reasonsActor, DepositReasons.E.QueueSend({ transferId: "tx-ack", cents: 10 }))
  .checkpoint("afterAckRefused")
  .world(Bank.transfer.drop({ at: "response" }))
  .send(reasonsActor, DepositReasons.E.QueueSend({ transferId: "tx-2", cents: 20 }))
  .send(reasonsActor, DepositReasons.E.QueueSend({ transferId: "tx-2", cents: 30 }))
  .reload()
  .checkpoint("afterQueueRestored");

export const ignoredAndLifecycleReasonsStory = reasonStory("transfers/ignored-lifecycle")
  .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-done", cents: 300, parts: 2 }))
  .checkpoint("afterDone")
  .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-fail", cents: 2000, parts: 1 }))
  .checkpoint("afterIgnoredFailure")
  .world(Fake.storage.refuse())
  .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-refused", cents: 100, parts: 1 }))
  .checkpoint("afterIgnoredNotSent")
  .world(Bank.transfer.hold())
  .send(reasonsActor, DepositReasons.E.RejectSend({ transferId: "rx-1", cents: 10 }))
  .send(reasonsActor, DepositReasons.E.RejectSend({ transferId: "rx-1", cents: 10 }))
  .checkpoint("afterRejectNotSent")
  .world(Bank.transfer.release())
  .world(Deposits.part.hold())
  .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-disp", cents: 100, parts: 1 }))
  .disposeRuntime()
  .advance(RuntimeDefaults.disposalBound)
  .checkpoint("afterDisposed");

export const storageFailureUnknownStory = reasonStory("transfers/storage-failure-unknown")
  .world(Deposits.part.hold())
  .send(reasonsActor, DepositReasons.E.Deposit({ depositId: "dep-store", cents: 100, parts: 1 }))
  .world(Deposits.part.lose())
  .world(Fake.storage.hold())
  .send(reasonsActor, DepositReasons.E.RetryDeposit({ depositId: "dep-store" }))
  .world(Fake.storage.refuseHeld())
  .checkpoint("afterStorageFailure");

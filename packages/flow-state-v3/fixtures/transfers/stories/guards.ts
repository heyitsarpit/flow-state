import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  runtimeSetup,
} from "../../../src/index.ts";
import { BankLive } from "../adapters/bank.ts";
import { transfer } from "../operations/writes.ts";
import { BankFake } from "../server/layer.ts";

const Notice = Schema.Struct({ text: Schema.String, tone: Schema.Literals(["plain", "alert"]) });

/**
 * The account of a release whose notice carries a tone: a notice saved as plain text by the first
 * release no longer reads, so the account's saved position resets, while its transfers out stay
 * held.
 */
export const TonedTransfers = definition({
  id: "Bank/Transfers",
  persist: true,
  states: ["READY"],
  events: {
    Send: { transferId: Schema.String, cents: Schema.Number },
    Resend: { transferId: Schema.String },
    Abandon: { transferId: Schema.String },
  },
  internalEvents: {
    Done: { receipt: Schema.String },
    Declined: { code: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
    Nudge: {},
  },
  memory: { notice: Flow.initial(Notice, { text: "", tone: "plain" }) },
  operations: ({ E }) => ({
    transfer: transfer.outcomes({
      success: E.Done.from((v) => ({ receipt: v.receipt })),
      failure: { Declined: E.Declined.from((e) => ({ code: e.code })) },
      notSent: E.NotSent.from((e) => ({ why: e._tag })),
      unknown: E.Unsure,
    }),
  }),
  schedules: { nudge: {} },
});

/**
 * The toned account: as the first release's, each notice with its tone.
 */
export const TonedTransfersMachine = machine(TonedTransfers, ({ S, E, O }) => ({
  default: S.READY,
  on: {
    Done: {
      updateMemory: ({ event }) => ({ notice: { text: `sent ${event.receipt}`, tone: "plain" } }),
    },
    Declined: {
      updateMemory: ({ event }) => ({ notice: { text: `declined ${event.code}`, tone: "alert" } }),
    },
    NotSent: {
      updateMemory: ({ event }) => ({ notice: { text: `not sent ${event.why}`, tone: "alert" } }),
    },
    Unsure: { updateMemory: () => ({ notice: { text: "check your statement", tone: "alert" } }) },
    Nudge: {
      updateMemory: ({ memory }) => ({
        notice: { text: `${memory.notice.text}, nudged`, tone: memory.notice.tone },
      }),
    },
  },
  states: {
    READY: {
      on: {
        Send: { actions: [O.transfer.commit(({ event }) => event)] },
        Resend: { actions: [O.transfer.retry(({ event }) => ({ transferId: event.transferId }))] },
        Abandon: {
          actions: [O.transfer.cancel(({ event }) => ({ transferId: event.transferId }))],
        },
      },
      schedules: { nudge: { schedule: "20 seconds", send: E.Nudge, armOn: [E.Send] } },
    },
  },
}));

/**
 * The toned release's real setup: the bank over HTTP, persisted, each capture written at once.
 */
export const bankTonedSetup = runtimeSetup({
  app: app({ id: "bank", machines: { transfers: TonedTransfersMachine } }),
  services: Layer.merge(BankLive("https://bank.example"), layerIndexedDb()),
  scope: "bank",
  persistence: { captureMs: 0 },
});

/**
 * The toned release's main account.
 */
export const tonedAccount = actorRef(TonedTransfersMachine, "acct-1");

/**
 * The toned release over the store a release left, as a Story with no steps yet.
 */
export const tonedOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(bankTonedSetup, { id, fixtures: [BankFake], runRules })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * A transfer form that resends a declined transfer at once with the same amount, up to thirty
 * tries, then gives up: a retry with no backoff, which the bank declines every time.
 */
export const PatientTransfers = definition({
  id: "Bank/PatientTransfers",
  states: ["READY"],
  events: { Send: { transferId: Schema.String, cents: Schema.Number } },
  internalEvents: {
    Done: { receipt: Schema.String },
    Declined: { code: Schema.String, transferId: Schema.String, cents: Schema.Number },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: {
    tries: Flow.initial(Schema.Number, 0),
    notice: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    transfer: transfer.outcomes({
      success: E.Done.from((v) => ({ receipt: v.receipt })),
      failure: {
        Declined: E.Declined.from((e, { input }) => ({
          code: e.code,
          transferId: input.transferId,
          cents: input.cents,
        })),
      },
      notSent: E.NotSent.from((e) => ({ why: e._tag })),
      unknown: E.Unsure,
    }),
  }),
});

/**
 * The patient form: each decline is resent while the form has tries left; the last is told, and
 * only a sent transfer gives the tries back.
 */
export const PatientTransfersMachine = machine(PatientTransfers, ({ S, O }) => ({
  default: S.READY,
  on: {
    Done: { updateMemory: ({ event }) => ({ notice: `sent ${event.receipt}`, tries: 0 }) },
    NotSent: { updateMemory: ({ event }) => ({ notice: `not sent ${event.why}` }) },
    Unsure: {
      updateMemory: () => ({ notice: "check your statement" }),
      actions: [O.transfer.cancel],
    },
    Send: { actions: [O.transfer.commit(({ event }) => event)] },
    Declined: [
      {
        guard: [({ memory }) => memory.tries < 30 || deny("NoTriesLeft")],
        updateMemory: ({ memory }) => ({ tries: memory.tries + 1 }),
        actions: [
          O.transfer.commit(({ event }) => ({ transferId: event.transferId, cents: event.cents })),
        ],
      },
      { updateMemory: ({ event }) => ({ notice: `declined ${event.code}` }) },
    ],
  },
}));

/**
 * A transfer form that resends every declined transfer at once, from every path of its handler:
 * a spin `flow check` warns of, never run.
 */
export const EagerTransfers = definition({
  id: "Bank/EagerTransfers",
  states: ["READY"],
  events: { Send: { transferId: Schema.String, cents: Schema.Number } },
  internalEvents: {
    Done: { receipt: Schema.String },
    Declined: { code: Schema.String, transferId: Schema.String, cents: Schema.Number },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: { notice: Flow.initial(Schema.String, "") },
  operations: ({ E }) => ({
    transfer: transfer.outcomes({
      success: E.Done.from((v) => ({ receipt: v.receipt })),
      failure: {
        Declined: E.Declined.from((e, { input }) => ({
          code: e.code,
          transferId: input.transferId,
          cents: input.cents,
        })),
      },
      notSent: E.NotSent.from((e) => ({ why: e._tag })),
      unknown: E.Unsure,
    }),
  }),
});

/**
 * The eager form: a decline is resent whatever its code, an alert shown first when it is the
 * limit.
 */
export const EagerTransfersMachine = machine(EagerTransfers, ({ S, O }) => ({
  default: S.READY,
  on: {
    Done: { updateMemory: ({ event }) => ({ notice: `sent ${event.receipt}` }) },
    NotSent: { updateMemory: ({ event }) => ({ notice: `not sent ${event.why}` }) },
    Unsure: {
      updateMemory: () => ({ notice: "check your statement" }),
      actions: [O.transfer.cancel],
    },
    Send: { actions: [O.transfer.commit(({ event }) => event)] },
    Declined: [
      {
        guard: [({ event }) => event.code === "limit" || deny("NotTheLimit")],
        updateMemory: () => ({ notice: "over the limit, trying again" }),
        actions: [
          O.transfer.commit(({ event }) => ({ transferId: event.transferId, cents: event.cents })),
        ],
      },
      {
        actions: [
          O.transfer.commit(({ event }) => ({ transferId: event.transferId, cents: event.cents })),
        ],
      },
    ],
  },
}));

/**
 * The bank's transfer forms: one that gives up, one that never does.
 */
export const bankForms = app({
  id: "bank-forms",
  machines: { patient: PatientTransfersMachine, eager: EagerTransfersMachine },
});

/**
 * The patient form's setup alone: the bank over HTTP, nothing saved.
 */
export const patientSetup = runtimeSetup({
  app: app({ id: "bank-patient", machines: { patient: PatientTransfersMachine } }),
  services: BankLive("https://bank.example"),
});

/**
 * The patient form.
 */
export const patientForm = actorRef(PatientTransfersMachine, "form");

/**
 * The patient form over the bank fake, with no steps yet.
 */
export const patientStory = (id: string) =>
  Story.app(patientSetup, { id, fixtures: [BankFake], runRules });

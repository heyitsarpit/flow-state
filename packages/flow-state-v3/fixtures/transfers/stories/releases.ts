import { Effect, Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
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
import { AccountsLive } from "../adapters/accounts.ts";
import { BankLive } from "../adapters/bank.ts";
import { account, bankGrownSetup, mainCustomer } from "../app.ts";
import { RECENT } from "../machines/account-switcher.ts";
import { Bills, Customer, CustomerMachine, dueOf } from "../machines/customer.ts";
import { BankApi } from "../services.ts";
import { Transfers } from "../machines/transfers.ts";
import { Bank } from "../server/bank.ts";
import { AccountsFake, BankFake } from "../server/layer.ts";
import { bankStory } from "./usual.ts";

/**
 * The customer of the second release: their bills come first, the time each payee was last
 * reminded is kept under a new name, and they may turn autopay on.
 */
export const AutopayCustomer = definition({
  id: "Bank/Customer",
  persist: true,
  states: ["ACTIVE"],
  events: {
    Choose: { account: Schema.String },
    BillsListed: { bills: Bills },
    Paid: { payee: Schema.String },
    Snooze: {},
    Unsnooze: {},
    Autopay: { on: Schema.Boolean },
  },
  internalEvents: { Reminded: { payee: Schema.String, at: Schema.Number } },
  memory: {
    bills: Flow.initial(Bills, []),
    account: Flow.initial(Schema.String, ""),
    lastReminded: Flow.initial(Schema.Record(Schema.String, Schema.Number), {}),
    snoozed: Flow.initial(Schema.Boolean, false),
    autopay: Flow.initial(Schema.Boolean, false),
  },
  schedules: {
    remind: { key: { payee: Schema.String }, pausedBy: ["Snoozed"], restartOn: Schema.Number },
  },
});

/**
 * The second release's customer: as the first, and autopay can be turned on or off.
 */
export const AutopayCustomerMachine = machine(AutopayCustomer, ({ S, E }) => ({
  default: S.ACTIVE,
  on: {
    Choose: { updateMemory: ({ event }) => ({ account: event.account }) },
    BillsListed: { updateMemory: ({ event }) => ({ bills: event.bills }) },
    Paid: {
      updateMemory: ({ event, memory }) => ({
        bills: memory.bills.filter((b) => b.payee !== event.payee),
      }),
    },
    Snooze: { updateMemory: () => ({ snoozed: true }) },
    Unsnooze: { updateMemory: () => ({ snoozed: false }) },
    Autopay: { updateMemory: ({ event }) => ({ autopay: event.on }) },
    Reminded: {
      updateMemory: ({ event, memory }) => ({
        lastReminded: { ...memory.lastReminded, [event.payee]: event.at },
      }),
    },
  },
  states: {
    ACTIVE: {
      schedules: {
        remind: {
          keys: ({ memory }) => memory.bills.map((b) => ({ payee: b.payee })),
          schedule: ({ key, memory, now }) => dueOf(memory.bills, key.payee) - now,
          restartOn: ({ key, memory }) => dueOf(memory.bills, key.payee),
          paused: { Snoozed: ({ memory }) => memory.snoozed },
          send: E.Reminded.from(({ key, firedAt }) => ({ payee: key.payee, at: firedAt })),
        },
      },
    },
  },
}));

/**
 * The bank's second release of the customer's bills.
 */
export const bankAutopay = app({ id: "bank", machines: { customer: AutopayCustomerMachine } });

/**
 * The second release's real setup: both services over HTTP, persisted, each capture written at
 * once.
 */
export const bankAutopaySetup = runtimeSetup({
  app: bankAutopay,
  services: Layer.mergeAll(
    BankLive("https://bank.example"),
    AccountsLive("https://accounts.example"),
    layerIndexedDb(),
  ),
  scope: "bank",
  persistence: { captureMs: 0 },
});

/**
 * The second release's customer.
 */
export const autopayCustomer = actorRef(AutopayCustomerMachine, "me");

/**
 * The second release over the store a release left, as a Story with no steps yet: the store's
 * records are put back before the tab reloads into this release.
 */
export const autopayOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(bankAutopaySetup, { id, fixtures: [BankFake, AccountsFake], runRules })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * An account of a release that moved sending money to another app: it lists and nudges, but sends
 * nothing; transfers an earlier release left held are its obligations still.
 */
export const ListingTransfers = definition({
  id: "Bank/Transfers",
  persist: true,
  states: ["READY"],
  events: { Nudge: {} },
  memory: { notice: Flow.initial(Schema.String, "") },
});

/**
 * The listing account: a nudge shows the notice that sending moved.
 */
export const ListingTransfersMachine = machine(ListingTransfers, ({ S }) => ({
  default: S.READY,
  on: { Nudge: { updateMemory: () => ({ notice: "send money from the payments app" }) } },
}));

/**
 * The bank's release with no transfers.
 */
export const bankListing = app({ id: "bank", machines: { transfers: ListingTransfersMachine } });

/**
 * The listing release's real setup: the bank over HTTP, persisted, each capture written at once.
 */
export const bankListingSetup = runtimeSetup({
  app: bankListing,
  services: Layer.merge(BankLive("https://bank.example"), layerIndexedDb()),
  scope: "bank",
  persistence: { captureMs: 0 },
});

/**
 * The listing release's main account.
 */
export const listingAccount = actorRef(ListingTransfersMachine, "acct-1");

/**
 * The listing release over the store a release left, as a Story with no steps yet.
 */
export const listingOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(bankListingSetup, { id, fixtures: [BankFake], runRules })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * Three transfers on the main account, each answer held at the bank, when the first release is
 * replaced: their heads are out in the store.
 */
export const threeOut = bankStory("transfers/release-three-out")
  .ensure(account)
  .world(
    Bank.transfer.hold({ at: "response" }),
    Bank.transfer.hold({ at: "response" }),
    Bank.transfer.hold({ at: "response" }),
  )
  .send(account, Transfers.E.Send({ transferId: "t1", cents: 500 }))
  .send(account, Transfers.E.Send({ transferId: "t2", cents: 700 }))
  .send(account, Transfers.E.Send({ transferId: "t3", cents: 900 }))
  .checkpoint("out");

/**
 * The account switcher of a release that keeps no account history on the device: it lists the
 * accounts chosen while the app is open, newest first.
 */
export const OnDeviceSwitcher = definition({
  id: "Bank/AccountSwitcher",
  persist: false,
  states: ["SHOWN"],
  events: {},
  internalEvents: { Remembered: { account: Schema.String } },
  memory: { recent: Flow.initial(Schema.Array(Schema.String), []) },
  context: { account: Flow.context(Customer.M.account) },
});

/**
 * The unsaved switcher: as the saved one, its list gone at each reload.
 */
export const OnDeviceSwitcherMachine = machine(OnDeviceSwitcher, ({ S, E, C }) => ({
  default: S.SHOWN,
  onContext: [
    C.account.change({
      when: (current, _previous, { memory }) => current !== "" && !memory.recent.includes(current),
      event: E.Remembered.from((account) => ({ account })),
    }),
  ],
  on: {
    Remembered: {
      updateMemory: ({ memory, event }) => ({
        recent: [event.account, ...memory.recent].slice(0, RECENT),
      }),
    },
  },
}));

/**
 * The bank's release whose switcher keeps no history.
 */
export const bankOnDevice = app({
  id: "bank",
  machines: {
    customer: CustomerMachine,
    switcher: { machine: OnDeviceSwitcherMachine, context: { account: mainCustomer } },
  },
});

/**
 * The on-device release's real setup: both services over HTTP, persisted, each capture written at
 * once.
 */
export const bankOnDeviceSetup = runtimeSetup({
  app: bankOnDevice,
  services: Layer.mergeAll(
    BankLive("https://bank.example"),
    AccountsLive("https://accounts.example"),
    layerIndexedDb(),
  ),
  scope: "bank",
  persistence: { captureMs: 0 },
});

/**
 * The on-device release's switcher.
 */
export const onDeviceSwitcher = actorRef(OnDeviceSwitcherMachine, "switcher");

/**
 * The on-device release over the store a release left, as a Story with no steps yet.
 */
export const onDeviceOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(bankOnDeviceSetup, { id, fixtures: [BankFake, AccountsFake], runRules })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * A transfer of a release that names transfers by the bank's numeric reference.
 */
export const numberedTransfer = transaction({
  id: "Bank/transfer",
  input: { transferId: Schema.Number, cents: Schema.Number },
  key: ["transferId"],
  concurrency: "reject",
  services: [BankApi],
  commit: (input, { attempt }) =>
    BankApi.use((api) =>
      api.transfer(
        { transferId: String(input.transferId), cents: input.cents },
        { idempotencyKey: attempt.id },
      ),
    ).pipe(Effect.catchTag("NoResponse", (e) => Outcome.unknown(e))),
});

/**
 * An account of the numbered release: each transfer is named by its number.
 */
export const NumberedTransfers = definition({
  id: "Bank/Transfers",
  persist: true,
  states: ["READY"],
  events: { Send: { transferId: Schema.Number, cents: Schema.Number } },
  internalEvents: {
    Done: { receipt: Schema.String },
    Declined: { code: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: { notice: Flow.initial(Schema.String, "") },
  operations: ({ E }) => ({
    transfer: numberedTransfer.outcomes({
      success: E.Done.from((v) => ({ receipt: v.receipt })),
      failure: { Declined: E.Declined.from((e) => ({ code: e.code })) },
      notSent: E.NotSent.from((e) => ({ why: e._tag })),
      unknown: E.Unsure,
    }),
  }),
});

/**
 * The numbered account: a send commits its transfer, and each ending shows as a notice.
 */
export const NumberedTransfersMachine = machine(NumberedTransfers, ({ S, O }) => ({
  default: S.READY,
  on: {
    Send: { actions: [O.transfer.commit(({ event }) => event)] },
    Done: { updateMemory: ({ event }) => ({ notice: `sent ${event.receipt}` }) },
    Declined: { updateMemory: ({ event }) => ({ notice: `declined ${event.code}` }) },
    NotSent: { updateMemory: ({ event }) => ({ notice: `not sent ${event.why}` }) },
    Unsure: { updateMemory: () => ({ notice: "check your statement" }) },
  },
}));

/**
 * The numbered release's real setup: the bank over HTTP, persisted, each capture written at once.
 */
export const bankNumberedSetup = runtimeSetup({
  app: app({ id: "bank", machines: { transfers: NumberedTransfersMachine } }),
  services: Layer.merge(BankLive("https://bank.example"), layerIndexedDb()),
  scope: "bank",
  persistence: { captureMs: 0 },
});

/**
 * The numbered release's main account.
 */
export const numberedAccount = actorRef(NumberedTransfersMachine, "acct-1");

/**
 * The numbered release over the store a release left, as a Story with no steps yet.
 */
export const numberedOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(bankNumberedSetup, { id, fixtures: [BankFake], runRules })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * The records later releases write: the autopay release's customer, and the numbered release's
 * account with transfer 7 out, as the store holds them.
 */
export const laterRecords: ReadonlyArray<readonly [string, string]> = [
  [
    "actor/Bank/Customer/me",
    String.raw`{"body":{"graph":{},"instances":{},"memory":{"account":"","autopay":true,"bills":[],"lastReminded":{},"snoozed":false},"schedules":{"ACTIVE":{"remind":[]}},"slots":{},"state":"ACTIVE"},"format":9}`,
  ],
  [
    "actor/Bank/Transfers/acct-1",
    String.raw`{"body":{"graph":{},"instances":{},"memory":{"notice":""},"schedules":{},"slots":{},"state":"READY"},"format":9}`,
  ],
  [
    "work/Bank/Transfers/acct-1",
    String.raw`{"body":{"lanes":{"":{"Bank/transfer":{"{\"transferId\":7}":{"displaced":[],"head":{"attempt":"att-000000000000000000006d61696e3a32-1","claims":[],"hold":"Out","rest":{"cents":500},"retryCount":0},"queue":[]}}}},"rows":[]},"format":9}`,
  ],
];

/**
 * What the customer, the account and the bank do in the first release, for generated runs, with
 * later releases' records put in the store: a customer with fields the first lacks, and a lane
 * whose key the first cannot read.
 */
export const releaseSamples = samplesOf({
  id: "bank-releases",
  story: Story.app(bankGrownSetup, {
    id: "bank-releases/samples",
    fixtures: [BankFake, AccountsFake],
    runRules,
  }),
  names: { setup: "bankGrownSetup", fixtures: ["BankFake", "AccountsFake"] },
  actors: { account, mainCustomer },
  servers: { Bank },
  failures: laterRecords.map(([key, text]) => Fake.storage.put(key, text)),
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(mainCustomer, Customer.E.Choose({ account: "acct-1" }))
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 500 }))
      .send(account, Transfers.E.Resend({ transferId: "t1" }))
      .send(account, Transfers.E.Abandon({ transferId: "t1" })),
});

/**
 * The autopay release in use, as a Story built on call: the customer turns autopay on.
 */
export const autopayOn = () =>
  autopayOver("transfers/release-autopay-on", new Map())
    .ensure(autopayCustomer)
    .send(autopayCustomer, AutopayCustomer.E.Autopay({ on: true }))
    .checkpoint("written");

/**
 * The numbered release in use, as a Story built on call: transfer 7's answer is held when the
 * store is read.
 */
export const numberedOut = () =>
  numberedOver("transfers/release-numbered-out", new Map())
    .ensure(numberedAccount)
    .world(Bank.transfer.hold({ at: "response" }))
    .send(numberedAccount, NumberedTransfers.E.Send({ transferId: 7, cents: 500 }))
    .checkpoint("written");

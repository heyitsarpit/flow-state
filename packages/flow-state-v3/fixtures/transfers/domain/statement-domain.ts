import { Effect, Layer, Schema, Struct } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import {
  actorRef,
  app,
  definition,
  and,
  contains,
  domain,
  eq,
  gt,
  gte,
  isNull,
  lt,
  lte,
  not,
  oneOf,
  or,
  overlaps,
  Flow,
  machine,
  Outcome,
  read,
  resource,
  runtimeSetup,
  transaction,
  write,
} from "../../../src/index.ts";
import { AccountsLive } from "../adapters/accounts.ts";
import { BankLive } from "../adapters/bank.ts";
import { bankGrown, mainCustomer } from "../app.ts";
import { Customer } from "../machines/customer.ts";
import {
  StatementApi,
  StatementAt,
  StatementPage,
  statementOrder,
  Transfer,
  TransferFilter,
} from "./statement.ts";
import { StatementLive } from "./statement-adapter.ts";

/**
 * An account's statement, one page per cursor.
 */
export const statementPage = resource({
  id: "Bank/statement",
  input: StatementAt.fields,
  output: StatementPage,
  key: ["account", "cursor"],
  services: [StatementApi],
  staleTime: "1 minute",
  gcTime: "10 minutes",
  lookup: (input) => StatementApi.use((api) => api.page(input)),
});

/**
 * An account's transfers to one payee: a set the bank returns in no order.
 */
export const payeeTransfers = resource({
  id: "Bank/payeeTransfers",
  input: { account: Schema.String, payee: Schema.String },
  output: Schema.Array(Transfer.Record),
  key: ["account", "payee"],
  services: [StatementApi],
  staleTime: "1 minute",
  gcTime: "10 minutes",
  lookup: (input) => StatementApi.use((api) => api.byPayee(input)),
});

/**
 * The transfers a statement filter matches, as the bank finds them.
 */
export const searchTransfers = resource({
  id: "Bank/searchTransfers",
  input: TransferFilter.fields,
  output: Schema.Array(Transfer.Record),
  key: ["account", "payee", "hidden", "statuses", "above", "below", "from", "to", "period"],
  services: [StatementApi],
  staleTime: "1 minute",
  gcTime: "10 minutes",
  lookup: (input) => StatementApi.use((api) => api.search(input)),
});

/**
 * One transfer, read when a row is opened.
 */
export const transferById = resource({
  id: "Bank/transferById",
  input: { id: Schema.String },
  output: Transfer.Record,
  key: ["id"],
  services: [StatementApi],
  staleTime: "1 minute",
  gcTime: "10 minutes",
  lookup: (input) => StatementApi.use((api) => api.transfer(input)),
});

/**
 * Edits a scheduled transfer's amount; a newer edit replaces one still queued. The bank refuses an
 * edit over a version it has passed. A lost answer is unknown.
 */
export const editScheduled = transaction({
  id: "Bank/editScheduled",
  input: { id: Schema.String, cents: Schema.Number },
  output: Transfer.Record,
  key: ["id"],
  concurrency: "latest",
  guarded: true,
  services: [StatementApi],
  commit: (input, { attempt, basedOn }) =>
    StatementApi.use((api) =>
      api.edit(input, { idempotencyKey: attempt.id, ifMatch: basedOn }),
    ).pipe(Effect.catchTag("NoAnswer", (e) => Outcome.unknown(e))),
});

/**
 * Cancels a scheduled transfer; a second cancel while the first is out is refused. A lost answer is
 * unknown.
 */
export const cancelScheduled = transaction({
  id: "Bank/cancelScheduled",
  input: { id: Schema.String },
  output: Schema.Struct({ version: Schema.Number }),
  key: ["id"],
  concurrency: "reject",
  guarded: true,
  services: [StatementApi],
  commit: (input, { attempt, basedOn }) =>
    StatementApi.use((api) =>
      api.cancel(input, { idempotencyKey: attempt.id, ifMatch: basedOn }),
    ).pipe(Effect.catchTag("NoAnswer", (e) => Outcome.unknown(e))),
});

/**
 * What the statement's operations mean for its transfers: an account's pages newest first, its
 * transfers to one payee as a set that repairs only when a transfer joins or leaves it, one
 * transfer (gone once cancelled elsewhere), an amount edit predicted on the transfer, and a cancel
 * that hides it at once and leaves a tombstone at the version the bank gives.
 */
export const BankStatement = domain("Bank", {
  statement: read(statementPage)
    .list(Transfer, ({ output }) => output.transfers)
    .where(({ record, input }) => eq(record.account, input.account))
    .orderBy(statementOrder)
    .pagedBy("cursor", ({ output }) => output.nextCursor),
  payee: read(payeeTransfers)
    .list(Transfer, ({ output }) => output)
    .where(({ record, input }) =>
      and(eq(record.account, input.account), eq(record.payee, input.payee)),
    )
    .unordered(),
  search: read(searchTransfers)
    .list(Transfer, ({ output }) => output)
    .where(({ record, input }) =>
      and(
        eq(record.account, input.account),
        or(isNull(input.payee), eq(record.payee, input.payee)),
        not(contains(input.hidden, record.payee)),
        oneOf(record.status, input.statuses),
        gt(record.cents, input.above),
        lt(record.cents, input.below),
        gte(record.dueOn, input.from),
        lte(record.dueOn, input.to),
        overlaps(input.period, record.dueOn, record.dueOn),
      ),
    )
    .unordered(),
  transfer: read(transferById)
    .one(Transfer)
    .byKey(({ input }) => ({ id: input.id }))
    .gone("Gone"),
  editScheduled: write(editScheduled)
    .one(Transfer)
    .predicts(({ input }) => Transfer.patch({ id: input.id }, { cents: input.cents })),
  cancelScheduled: write(cancelScheduled)
    .predicts(({ input }) => Transfer.delete({ id: input.id }))
    .confirms(({ input, output }) =>
      Transfer.delete({ id: input.id }, { version: output.version }),
    ),
});

// A search with no status chosen selects nothing, so the statement asks no search.
const noSearch: typeof TransferFilter.Type = {
  account: "",
  payee: null,
  hidden: [],
  statuses: [],
  above: 0,
  below: 0,
  from: 0,
  to: 0,
  period: [0, 0],
};

/**
 * A statement of the customer's chosen account: its transfers page by page, a row opened, a
 * scheduled transfer's amount edited or the transfer cancelled, with the bank's error shown inline.
 */
export const Statement = definition({
  id: "Bank/Statement",
  states: ["SHOWN"],
  events: {
    More: {},
    ShowPayee: { payee: Schema.String },
    Open: { id: Schema.String },
    Edit: { id: Schema.String, cents: Schema.Number },
    RetryEdit: { id: Schema.String },
    LeaveEdit: { id: Schema.String },
    Cancel: { id: Schema.String },
    Search: Struct.omit(TransferFilter.fields, ["account"]),
  },
  internalEvents: {
    Opened: { payee: Schema.String },
    Gone: { id: Schema.String },
    Edited: { id: Schema.String },
    EditChanged: { id: Schema.String },
    EditUnsure: Flow.uncertain({ id: Schema.String }),
    Cancelled: { id: Schema.String },
    CancelFailed: { id: Schema.String, code: Schema.String },
    CancelUnsure: Flow.uncertain({ id: Schema.String }),
  },
  memory: {
    account: Flow.input(Schema.String),
    payee: Flow.initial(Schema.String, ""),
    opened: Flow.initial(Schema.String, ""),
    error: Flow.initial(Schema.String, ""),
    search: Flow.initial(TransferFilter, noSearch),
  },
  operations: ({ E }) => ({
    Bank: BankStatement.outcomes({
      transfer: {
        value: E.Opened.from((t) => ({ payee: t.payee })),
        failure: { Gone: E.Gone.from((e) => ({ id: e.id })), NoAnswer: Flow.ignore },
      },
      editScheduled: {
        success: E.Edited.from((t) => ({ id: t.id })),
        failure: { Changed: E.EditChanged.from((_, { input }) => ({ id: input.id })) },
        unknown: E.EditUnsure.from((_, { input }) => ({ id: input.id })),
      },
      cancelScheduled: {
        success: E.Cancelled.from((_, { input }) => ({ id: input.id })),
        failure: {
          CancelFailed: E.CancelFailed.from((e, { input }) => ({ id: input.id, code: e.code })),
          Changed: E.CancelFailed.from((_, { input }) => ({ id: input.id, code: "CHANGED" })),
        },
        unknown: E.CancelUnsure.from((_, { input }) => ({ id: input.id })),
      },
    }),
  }),
  context: { customer: Flow.context(Customer.M.account) },
});

/**
 * The statement view: while shown it reads the account's first page; more pages load on demand; a
 * failed cancel shows the bank's code inline.
 */
export const StatementMachine = machine(Statement, ({ S, O }) => ({
  default: S.SHOWN,
  states: {
    SHOWN: {
      activities: [
        O.Bank.statement.subscribe(({ memory }) => ({ account: memory.account, cursor: null })),
        O.Bank.payee.subscribe(({ memory }) => ({ account: memory.account, payee: memory.payee }), {
          when: ({ memory }) => memory.payee !== "",
        }),
        O.Bank.search.subscribe(({ memory }) => memory.search, {
          when: ({ memory }) => memory.search.statuses.length > 0,
        }),
      ],
    },
  },
  on: {
    More: { actions: [O.Bank.statement.more(({ memory }) => ({ account: memory.account }))] },
    ShowPayee: { updateMemory: ({ event }) => ({ payee: event.payee }) },
    Search: {
      updateMemory: ({ event, memory }) => ({
        search: {
          account: memory.account,
          payee: event.payee,
          hidden: event.hidden,
          statuses: event.statuses,
          above: event.above,
          below: event.below,
          from: event.from,
          to: event.to,
          period: event.period,
        },
      }),
    },
    Open: { actions: [O.Bank.transfer.lookup(({ event }) => ({ id: event.id }))] },
    Edit: {
      actions: [O.Bank.editScheduled.commit(({ event }) => ({ id: event.id, cents: event.cents }))],
    },
    RetryEdit: { actions: [O.Bank.editScheduled.retry(({ event }) => ({ id: event.id }))] },
    LeaveEdit: { actions: [O.Bank.editScheduled.cancel(({ event }) => ({ id: event.id }))] },
    Cancel: { actions: [O.Bank.cancelScheduled.commit(({ event }) => ({ id: event.id }))] },
    Opened: { updateMemory: ({ event }) => ({ opened: event.payee }) },
    Gone: { updateMemory: ({ event }) => ({ error: `${event.id} was cancelled elsewhere` }) },
    // A refused edit reads the transfer again, so the statement shows the bank's amount now.
    EditChanged: {
      updateMemory: ({ event }) => ({ error: `${event.id} changed meanwhile` }),
      actions: [O.Bank.transfer.lookup(({ event }) => ({ id: event.id }))],
    },
    CancelFailed: { updateMemory: ({ event }) => ({ error: event.code }) },
  },
}));

/**
 * The statement of one account, named by it; shared until a Story can drive a local actor.
 */
export const statementOf = (account: string) => actorRef(StatementMachine, { account });

/**
 * The grown bank app with a statement view of the customer's account.
 */
export const bankStatementApp = app({
  id: "bank",
  machines: {
    ...bankGrown.machines,
    statements: { machine: StatementMachine, context: { customer: mainCustomer } },
  },
});

/**
 * The statement app's real setup: the bank, accounts and statement services over HTTP, persisted,
 * each capture written at once.
 */
export const bankStatementSetup = runtimeSetup({
  app: bankStatementApp,
  services: Layer.mergeAll(
    BankLive("https://bank.example"),
    AccountsLive("https://accounts.example"),
    StatementLive("https://bank.example"),
    layerIndexedDb(),
  ),
  scope: "bank",
  persistence: { captureMs: 0 },
});

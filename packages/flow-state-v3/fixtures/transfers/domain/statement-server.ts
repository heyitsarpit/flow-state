import { Effect, Exit, Layer, Option, Schema } from "effect";
import { Fake } from "../../../src/host/testing/index.ts";
import { NoAnswer } from "../services.ts";
import {
  CancelFailed,
  Changed,
  StatementApi,
  StatementAt,
  StatementPage,
  Transfer,
  TransferFilter,
  TransferGone,
} from "./statement.ts";

const StatementTruth = Schema.Struct({
  transfers: Schema.Record(Schema.String, Transfer.Record),
  seq: Schema.Number,
  failCancel: Schema.Array(Schema.String),
});

type StatementTruth = typeof StatementTruth.Type;

const PAGE = 25;

// An account's transfers newest first, as the statement pages hand them out.
const newestFirst = (truth: StatementTruth, account: string) =>
  Object.values(truth.transfers)
    .filter((t) => t.account === account)
    .toSorted((a, b) => b.dueOn - a.dueOn || Number(a.id > b.id) - Number(a.id < b.id));

const changed = (truth: StatementTruth, transfer: typeof Transfer.Record.Type) => ({
  ...truth,
  seq: truth.seq + 1,
  transfers: { ...truth.transfers, [transfer.id]: { ...transfer, version: truth.seq + 1 } },
});

const without = (truth: StatementTruth, id: string) => ({
  ...truth,
  seq: truth.seq + 1,
  transfers: Object.fromEntries(Object.entries(truth.transfers).filter(([k]) => k !== id)),
});

/**
 * The bank's statement side: every transfer with its version, and the transfers whose cancel the
 * bank fails with `POST_DELETE_FAILED`. Another device's schedule, edit or cancel is a control.
 */
export const Statements = Fake.server("Statements", {
  truth: StatementTruth,
  initial: { transfers: {}, seq: 0, failCancel: [] },
  endpoints: {
    page: Fake.call({
      request: StatementAt.fields,
      success: StatementPage,
      failure: Schema.Never,
      handle: (truth: StatementTruth, { account, cursor }) => {
        const all = newestFirst(truth, account);
        const from = cursor === null ? 0 : Number(cursor);

        return {
          truth,
          exit: Exit.succeed({
            transfers: all.slice(from, from + PAGE),
            nextCursor: from + PAGE < all.length ? String(from + PAGE) : null,
          }),
        };
      },
    }),
    byPayee: Fake.call({
      request: { account: Schema.String, payee: Schema.String },
      success: Schema.Array(Transfer.Record),
      failure: Schema.Never,
      handle: (truth: StatementTruth, { account, payee }) => ({
        truth,
        exit: Exit.succeed(
          Object.values(truth.transfers).filter((t) => t.account === account && t.payee === payee),
        ),
      }),
    }),
    search: Fake.call({
      request: TransferFilter.fields,
      success: Schema.Array(Transfer.Record),
      failure: Schema.Never,
      handle: (truth: StatementTruth, filter) => ({
        truth,
        exit: Exit.succeed(
          Object.values(truth.transfers).filter(
            (t) =>
              t.account === filter.account &&
              (filter.payee === null || t.payee === filter.payee) &&
              !filter.hidden.includes(t.payee) &&
              filter.statuses.includes(t.status) &&
              t.cents > filter.above &&
              t.cents < filter.below &&
              t.dueOn >= filter.from &&
              t.dueOn <= filter.to &&
              t.dueOn >= filter.period[0] &&
              t.dueOn <= filter.period[1],
          ),
        ),
      }),
    }),
    transfer: Fake.call({
      request: { id: Schema.String },
      success: Transfer.Record,
      failure: TransferGone,
      handle: (truth: StatementTruth, { id }) => {
        const held = truth.transfers[id];

        return {
          truth,
          exit: held === undefined ? Exit.fail(new TransferGone({ id })) : Exit.succeed(held),
        };
      },
    }),
    edit: Fake.call({
      idempotencyKey: "key",
      request: {
        id: Schema.String,
        cents: Schema.Number,
        ifMatch: Schema.NullOr(Schema.Number),
        key: Schema.String,
      },
      success: Transfer.Record,
      failure: Changed,
      handle: (truth: StatementTruth, { id, cents, ifMatch }) => {
        const held = truth.transfers[id];

        if (held === undefined || (ifMatch !== null && ifMatch !== held.version))
          return { truth, exit: Exit.fail(new Changed({ version: held?.version ?? truth.seq })) };

        const next = changed(truth, { ...held, cents });

        return { truth: next, exit: Exit.succeed(next.transfers[id] ?? held) };
      },
    }),
    cancel: Fake.call({
      idempotencyKey: "key",
      request: { id: Schema.String, ifMatch: Schema.NullOr(Schema.Number), key: Schema.String },
      success: Schema.Struct({ version: Schema.Number }),
      failure: Schema.Union([CancelFailed, Changed]),
      handle: (truth: StatementTruth, { id, ifMatch }) => {
        const held = truth.transfers[id];

        if (truth.failCancel.includes(id))
          return { truth, exit: Exit.fail(new CancelFailed({ code: "POST_DELETE_FAILED" })) };

        if (held === undefined || (ifMatch !== null && ifMatch !== held.version))
          return { truth, exit: Exit.fail(new Changed({ version: held?.version ?? truth.seq })) };

        const next = without(truth, id);

        return { truth: next, exit: Exit.succeed({ version: next.seq }) };
      },
    }),
  },
  controls: {
    schedule: Fake.control(
      { account: Schema.String, count: Schema.Number },
      (truth: StatementTruth, { account, count }) =>
        Array.from({ length: count }, (_, i) => i).reduce(
          (t, i) =>
            changed(t, {
              id: `${account}-t${String(i)}`,
              account,
              payee: `payee ${String(i % 5)}`,
              cents: 1000 + i,
              dueOn: 20_000 + i,
              status: i % 3 === 0 ? "sent" : "scheduled",
              version: 0,
            }),
          truth,
        ),
    ),
    editBy: Fake.control(
      { id: Schema.String, cents: Schema.Number },
      (truth: StatementTruth, { id, cents }) => {
        const held = truth.transfers[id];

        return held === undefined ? truth : changed(truth, { ...held, cents });
      },
    ),
    cancelBy: Fake.control({ id: Schema.String }, (truth: StatementTruth, { id }) =>
      without(truth, id),
    ),
    failCancelOf: Fake.control({ id: Schema.String }, (truth: StatementTruth, { id }) => ({
      ...truth,
      failCancel: [...truth.failCancel, id],
    })),
  },
  lost: () => new NoAnswer(),
});

/**
 * The statement port over its fake: an edit or cancel carries the version it expects, none for a
 * transfer the store has not seen.
 */
export const StatementFake = Layer.effect(
  StatementApi,
  Effect.map(Statements, (statements) =>
    StatementApi.of({
      page: (input) => statements.page(input),
      byPayee: (input) => statements.byPayee(input),
      search: (input) => statements.search(input),
      transfer: (input) => statements.transfer(input),
      edit: (input, { idempotencyKey, ifMatch }) =>
        statements.edit({ ...input, key: idempotencyKey, ifMatch: Option.getOrNull(ifMatch) }),
      cancel: (input, { idempotencyKey, ifMatch }) =>
        statements.cancel({ ...input, key: idempotencyKey, ifMatch: Option.getOrNull(ifMatch) }),
    }),
  ),
);

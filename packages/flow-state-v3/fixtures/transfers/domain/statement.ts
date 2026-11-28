import { Context, type Effect, type Option, Schema } from "effect";
import { entity } from "../../../src/index.ts";
import type { NoAnswer } from "../services.ts";

/**
 * A transfer as the statement lists it: its account, payee, cents, the day it is due, whether it is
 * scheduled or sent, and the version the bank gave its last change.
 */
export const Transfer = entity({
  id: "Bank/Transfer",
  fields: {
    id: Schema.String,
    account: Schema.String,
    payee: Schema.String,
    cents: Schema.Number,
    dueOn: Schema.Number,
    status: Schema.Literals(["scheduled", "sent"]),
    version: Schema.Number,
  },
  primaryKey: "id",
  version: "version",
});

/**
 * A statement's transfers newest first: by due day, latest first, then by id.
 */
export const statementOrder = Transfer.order((t, { asc, desc }) => [desc(t.dueOn), asc(t.id)]);

/**
 * One statement page and the cursor of the next, none after the oldest.
 */
export const StatementPage = Schema.Struct({
  transfers: Schema.Array(Transfer.Record),
  nextCursor: Schema.NullOr(Schema.String),
});

/**
 * Where a statement page starts: the account and the cursor the previous page gave, none first.
 */
export const StatementAt = Schema.Struct({
  account: Schema.String,
  cursor: Schema.NullOr(Schema.String),
});

/**
 * The statement's filter: an account's transfers to one payee or any, outside the payees the user
 * hid, of the chosen statuses, with cents strictly between two amounts, due within two days
 * inclusive, shown for a statement period.
 */
export const TransferFilter = Schema.Struct({
  account: Schema.String,
  payee: Schema.NullOr(Schema.String),
  hidden: Schema.Array(Schema.String),
  statuses: Schema.Array(Schema.Literals(["scheduled", "sent"])),
  above: Schema.Number,
  below: Schema.Number,
  from: Schema.Number,
  to: Schema.Number,
  period: Schema.Tuple([Schema.Number, Schema.Number]),
});

/**
 * The bank has no such transfer: it was cancelled elsewhere.
 */
export class TransferGone extends Schema.TaggedError<TransferGone>()("Gone", {
  id: Schema.String,
}) {}

/**
 * The transfer changed since the version the edit or cancel was sent with.
 */
export class Changed extends Schema.TaggedError<Changed>()("Changed", {
  version: Schema.Number,
}) {}

/**
 * The bank could not cancel the transfer; `code` is what the inline error shows.
 */
export class CancelFailed extends Schema.TaggedError<CancelFailed>()("CancelFailed", {
  code: Schema.String,
}) {}

/**
 * The statement service: pages, an account's transfers to one payee (in no order), the transfers a
 * filter matches (in no order), one transfer, a scheduled transfer's amount edited and a scheduled
 * transfer cancelled, each change carrying its idempotency key and the version it expects.
 */
export class StatementApi extends Context.Service<
  StatementApi,
  {
    readonly page: (
      input: typeof StatementAt.Type,
    ) => Effect.Effect<typeof StatementPage.Type, NoAnswer>;
    readonly byPayee: (input: {
      readonly account: string;
      readonly payee: string;
    }) => Effect.Effect<ReadonlyArray<typeof Transfer.Record.Type>, NoAnswer>;
    readonly search: (
      input: typeof TransferFilter.Type,
    ) => Effect.Effect<ReadonlyArray<typeof Transfer.Record.Type>, NoAnswer>;
    readonly transfer: (input: {
      readonly id: string;
    }) => Effect.Effect<typeof Transfer.Record.Type, TransferGone | NoAnswer>;
    readonly edit: (
      input: { readonly id: string; readonly cents: number },
      options: { readonly idempotencyKey: string; readonly ifMatch: Option.Option<number> },
    ) => Effect.Effect<typeof Transfer.Record.Type, Changed | NoAnswer>;
    readonly cancel: (
      input: { readonly id: string },
      options: { readonly idempotencyKey: string; readonly ifMatch: Option.Option<number> },
    ) => Effect.Effect<{ readonly version: number }, CancelFailed | Changed | NoAnswer>;
  }
>()("flow-state-v3/fixtures/transfers/StatementApi") {}

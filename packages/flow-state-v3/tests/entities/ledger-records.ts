import { Context, type Effect, type Option, Schema, type Stream } from "effect";
import { entity, type Feed } from "../../src/index.ts";

// The ledger's records and ports: a versioned account, an unversioned tag, the errors its server
// answers with, and the frames its feed pushes.

export const Account = entity({
  id: "Ledger/Account",
  fields: {
    id: Schema.String,
    branch: Schema.String,
    owner: Schema.String,
    balance: Schema.Number,
    version: Schema.Number,
  },
  primaryKey: "id",
  version: "version",
});

export const Tag = entity({
  id: "Ledger/Tag",
  fields: { id: Schema.String, label: Schema.String, note: Schema.optional(Schema.String) },
  primaryKey: "id",
});

export const byBalance = Account.order((a, { asc }) => [asc(a.balance), asc(a.id)]);

export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.String }) {}

export class Refused extends Schema.TaggedError<Refused>()("Refused", { reason: Schema.String }) {}

export class Silent extends Schema.TaggedError<Silent>()("Silent", {}) {}

export const FeedFrame = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("account"),
    seq: Schema.Number,
    id: Schema.String,
    balance: Schema.Number,
    version: Schema.optional(Schema.Number),
  }),
  Schema.Struct({
    kind: Schema.Literal("tag"),
    seq: Schema.Number,
    id: Schema.String,
    label: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("closed"),
    seq: Schema.Number,
    id: Schema.String,
    version: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("transfer"),
    seq: Schema.Number,
    from: Schema.String,
    fromBalance: Schema.Number,
    to: Schema.String,
    toBalance: Schema.optional(Schema.Number),
    cents: Schema.Number,
    version: Schema.Number,
    memo: Schema.optional(Schema.String),
  }),
]);

export const Memo = entity({
  id: "Ledger/Memo",
  fields: { id: Schema.String, text: Schema.String },
  primaryKey: "id",
});

export class LedgerApi extends Context.Service<
  LedgerApi,
  {
    readonly account: (input: {
      readonly id: string;
    }) => Effect.Effect<typeof Account.Record.Type, Missing | Silent>;
    readonly branch: (input: {
      readonly branch: string;
      readonly min: number;
    }) => Effect.Effect<ReadonlyArray<typeof Account.Record.Type>, Silent>;
    readonly tag: (input: { readonly id: string }) => Effect.Effect<typeof Tag.Record.Type, Silent>;
    readonly ranked: (input: {
      readonly branch: string;
    }) => Effect.Effect<ReadonlyArray<typeof Account.Record.Type>, Silent>;
    readonly adjust: (
      input: { readonly account: string; readonly by: number },
      options: { readonly key: string; readonly ifMatch: Option.Option<number> },
    ) => Effect.Effect<typeof Account.Record.Type, Refused | Silent>;
    readonly transfer: (
      input: { readonly from: string; readonly to: string; readonly cents: number },
      options: { readonly key: string },
    ) => Effect.Effect<ReadonlyArray<typeof Account.Record.Type>, Refused | Silent>;
    readonly relabel: (
      input: { readonly tag: string; readonly label: string },
      options: { readonly key: string },
    ) => Effect.Effect<typeof Tag.Record.Type, Silent>;
    readonly closeAccount: (
      input: { readonly account: string },
      options: { readonly key: string; readonly ifMatch: Option.Option<number> },
    ) => Effect.Effect<{ readonly version: number }, Refused | Silent>;
  }
>()("flow-state-v3/tests/entities/LedgerApi") {}

export class LedgerFeedApi extends Context.Service<
  LedgerFeedApi,
  {
    readonly feed: (input: {
      readonly branch: string;
    }) => Stream.Stream<typeof FeedFrame.Type, Silent>;
    readonly catchUp: (input: {
      readonly branch: string;
    }) => Effect.Effect<ReturnType<typeof Feed.gone<typeof FeedFrame.Type, number>>, Silent>;
  }
>()("flow-state-v3/tests/entities/LedgerFeedApi") {}

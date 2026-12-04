// Domains guide
// [!region full]
import assert from "node:assert/strict";
import { Context, Effect, Layer, Option, Schema, Stream } from "effect";
import {
  actorRef,
  and,
  app,
  definition,
  domain,
  entity,
  eq,
  Flow,
  listen,
  machine,
  Outcome,
  read,
  resource,
  runtimeSetup,
  stream,
  transaction,
  write,
} from "flow-state";

// [!region transfer-entity]
export const Transfer = entity({
  id: "Guide/Transfer",
  fields: {
    id: Schema.String,
    account: Schema.String,
    cents: Schema.Number,
    status: Schema.Literals(["pending", "settled", "cancelled"]),
    revision: Schema.Number,
  },
  primaryKey: "id", // [!code hl]
  version: "revision",
});
// [!endregion transfer-entity]

// [!region transfer-order]
export const transferOrder = Transfer.order((t, { asc, desc }) => [
  desc(t.cents), // [!code hl]
  asc(t.id),
]);
// [!endregion transfer-order]

export class Declined extends Schema.TaggedError<Declined>()("Declined", { code: Schema.String }) {}

export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {
  why: Schema.String,
}) {}

export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", { id: Schema.String }) {}

const TransferStatus = Schema.Literals(["pending", "settled", "cancelled"]);

// [!region transfer-contracts]
export class TransfersApi extends Context.Service<
  TransfersApi,
  {
    readonly getById: (
      id: string,
    ) => Effect.Effect<typeof Transfer.Record.Type, NotFound | NoResponse>;
    readonly list: (input: {
      readonly account: string;
      readonly status: "pending" | "settled" | "cancelled";
      readonly cursor: string | null;
    }) => Effect.Effect<
      {
        readonly items: ReadonlyArray<typeof Transfer.Record.Type>;
        readonly nextCursor: string | null;
      },
      NoResponse
    >;
    readonly cancel: (input: {
      readonly id: string;
    }) => Effect.Effect<{ readonly revision: number }, Declined | NoResponse>;
    readonly events: (account: string) => Stream.Stream<{
      readonly id: string;
      readonly status: "pending" | "settled" | "cancelled";
      readonly seq: number;
    }>;
  }
>()("Guide/TransfersApi") {}

export const transferById = resource({
  id: "Guide/transferById",
  input: { id: Schema.String },
  key: ["id"],
  staleTime: "1 minute",
  gcTime: "5 minutes",
  services: [TransfersApi],
  lookup: ({ id }) => TransfersApi.use((api) => api.getById(id)),
});

export const listTransfers = resource({
  id: "Guide/listTransfers",
  input: {
    account: Schema.String,
    status: TransferStatus,
    cursor: Schema.NullOr(Schema.String),
  },
  key: ["account", "status"],
  staleTime: "1 minute",
  gcTime: "5 minutes",
  services: [TransfersApi],
  lookup: (input) => TransfersApi.use((api) => api.list(input)),
});

export const cancelTransfer = transaction({
  id: "Guide/cancelTransfer",
  input: { id: Schema.String },
  key: ["id"],
  concurrency: "reject",
  guarded: true,
  services: [TransfersApi],
  commit: ({ id }) =>
    TransfersApi.use((api) => api.cancel({ id })).pipe(
      Effect.flatMap(Outcome.success),
      Effect.catchTag("Declined", Outcome.failure),
      Effect.catchTag("NoResponse", Outcome.unknown),
    ),
});

export const transferEvents = stream({
  id: "Guide/transferEvents",
  input: { account: Schema.String },
  output: Schema.Struct({ id: Schema.String, status: TransferStatus, seq: Schema.Number }),
  key: ["account"],
  delivers: "every",
  services: [TransfersApi],
  subscribe: ({ account }) =>
    Stream.service(TransfersApi).pipe(Stream.flatMap((api) => api.events(account))),
});
// [!endregion transfer-contracts]

// [!region bank-transfers]
export const BankTransfers = domain("Bank", {
  byId: read(transferById)
    .one(Transfer)
    .byKey(({ input }) => ({ id: input.id }))
    .gone("NotFound"),
  list: read(listTransfers)
    .list(Transfer, ({ output }) => output.items)
    .where(
      ({ record, input }) =>
        and(eq(record.account, input.account), eq(record.status, input.status)), // [!code hl]
    )
    .orderBy(transferOrder)
    .pagedBy("cursor", ({ output }) => output.nextCursor),
});
// [!endregion bank-transfers]

// [!region transfer-ops]
export const TransferOps = domain("BankOps", {
  cancel: write(cancelTransfer)
    .one(Transfer)
    .predicts(({ input }) => Transfer.patch({ id: input.id }, { status: "cancelled" })) // [!code hl]
    .confirms(({ input, output }) =>
      Transfer.delete({ id: input.id }, { version: output.revision }),
    ),
  events: listen(transferEvents)
    .as([Transfer], (ev) => Transfer.delta({ id: ev.id }, { status: ev.status, revision: ev.seq }))
    .covers(({ record, input }) => eq(record.account, input.account)),
});
// [!endregion transfer-ops]

export const Ledger = definition({
  id: "Guide/Ledger",
  states: ["VIEWING"],
  events: { More: {}, Cancel: { id: Schema.String } },
  internalEvents: { Cancelled: {}, Failed: { code: Schema.String }, Unsure: Flow.uncertain({}) },
  memory: {
    account: Flow.initial(Schema.String, "main"),
    status: Flow.initial(TransferStatus, "pending"),
  },
  // [!region domain-ops]
  operations: ({ E }) => ({
    Transfers: BankTransfers,
    TransferOps: TransferOps.outcomes({
      // [!code hl]
      cancel: {
        success: E.Cancelled,
        failure: { Declined: E.Failed.from((e) => ({ code: e.code })) },
        unknown: E.Unsure,
      },
    }),
  }),
  // [!endregion domain-ops]
});

export const LedgerMachine = machine(Ledger, ({ S, O }) => ({
  default: S.VIEWING,
  on: { Cancelled: {}, Failed: {}, Unsure: {} },
  states: {
    VIEWING: {
      activities: [
        O.Transfers.list.subscribe(({ memory }) => ({
          account: memory.account,
          status: memory.status,
          cursor: null,
        })),
        O.TransferOps.events.subscribe(({ memory }) => ({ account: memory.account })),
      ],
      on: {
        // [!region more-action]
        More: {
          actions: [
            O.Transfers.list.more(
              ({ memory }) => ({ account: memory.account, status: memory.status }), // [!code hl]
            ),
          ],
        },
        // [!endregion more-action]
        Cancel: { actions: [O.TransferOps.cancel.commit(({ event }) => ({ id: event.id }))] },
      },
    },
  },
}));

export const TransfersLive = Layer.succeed(TransfersApi, {
  getById: (id) =>
    Effect.succeed({ id, account: "main", cents: 500, status: "pending", revision: 1 }),
  list: () =>
    Effect.succeed({
      items: [{ id: "tx-1", account: "main", cents: 500, status: "pending", revision: 1 }],
      nextCursor: null,
    }),
  cancel: () => Effect.succeed({ revision: 2 }),
  events: () => Stream.empty,
});

export const ledgerActor = actorRef(LedgerMachine, "main");

export const domainsSetup = runtimeSetup({
  app: app({ id: "guide/domains", machines: { ledger: LedgerMachine } }),
  services: TransfersLive,
});

export const program = Effect.gen(function* () {
  const runtime = domainsSetup.construct();
  yield* runtime.ready();
  const actor = runtime.ensureActor(ledgerActor);
  const snapshot = actor.getSnapshot();
  assert.ok(Option.isSome(snapshot));

  // [!region list-get]
  const pages = BankTransfers.list.get(snapshot.value, {
    account: "main",
    status: "pending",
  })?.pages;

  // [!endregion list-get]
  assert.ok(pages === undefined || Array.isArray(pages));
  yield* runtime.dispose();
});
// [!endregion full]

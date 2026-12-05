import { Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { runRules } from "../../fixtures/rules.ts";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { Fake, Story } from "../../src/host/testing/index.ts";
import {
  actorRef,
  and,
  app,
  definition,
  deny,
  domain,
  eq,
  Flow,
  gte,
  listen,
  machine,
  Outcome,
  read,
  resource,
  runtimeSetup,
  stream,
  transaction,
  write,
} from "../../src/index.ts";

import {
  Account,
  byBalance,
  FeedFrame,
  LedgerApi,
  LedgerFeedApi,
  Memo,
  Tag,
} from "./ledger-records.ts";
import { LedgerServer } from "./ledger-server.ts";

export { Account, Silent, Tag } from "./ledger-records.ts";

export { LedgerServer } from "./ledger-server.ts";

// A small ledger the entity store rules are checked on: two tellers (two actors) writing the same
// accounts, a versioned account, an unversioned tag, a two-account move, and a pushed feed. Expected
// results come from the entity store's Spec, never from running this code.

export const accountById = resource({
  id: "Ledger/account",
  input: { id: Schema.String },
  output: Account.Record,
  key: ["id"],
  services: [LedgerApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => LedgerApi.use((api) => api.account(input)),
});

export const branchAccounts = resource({
  id: "Ledger/branch",
  input: { branch: Schema.String, min: Schema.Number },
  output: Schema.Array(Account.Record),
  key: ["branch", "min"],
  services: [LedgerApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => LedgerApi.use((api) => api.branch(input)),
});

// A branch's accounts as the server ranks them, richest first: no `.orderBy` and no `.unaffectedBy`.
export const rankedAccounts = resource({
  id: "Ledger/ranked",
  input: { branch: Schema.String },
  output: Schema.Array(Account.Record),
  key: ["branch"],
  services: [LedgerApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => LedgerApi.use((api) => api.ranked(input)),
});

export const tagById = resource({
  id: "Ledger/tag",
  input: { id: Schema.String },
  output: Tag.Record,
  key: ["id"],
  services: [LedgerApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => LedgerApi.use((api) => api.tag(input)),
});

export const adjust = transaction({
  id: "Ledger/adjust",
  input: { account: Schema.String, by: Schema.Number },
  output: Account.Record,
  key: ["account"],
  concurrency: "serialize",
  guarded: true,
  services: [LedgerApi],
  commit: (input, { attempt, basedOn }) =>
    LedgerApi.use((api) => api.adjust(input, { key: attempt.id, ifMatch: basedOn })).pipe(
      Effect.catchTag("Silent", (e) => Outcome.unknown(e)),
    ),
});

export const transfer = transaction({
  id: "Ledger/transfer",
  input: { from: Schema.String, to: Schema.String, cents: Schema.Number },
  output: Schema.Array(Account.Record),
  key: ["from", "to"],
  concurrency: "serialize",
  services: [LedgerApi],
  commit: (input, { attempt }) =>
    LedgerApi.use((api) => api.transfer(input, { key: attempt.id })).pipe(
      Effect.catchTag("Silent", (e) => Outcome.unknown(e)),
    ),
});

export const relabel = transaction({
  id: "Ledger/relabel",
  input: { tag: Schema.String, label: Schema.String },
  output: Tag.Record,
  key: ["tag"],
  concurrency: "serialize",
  services: [LedgerApi],
  commit: (input, { attempt }) =>
    LedgerApi.use((api) => api.relabel(input, { key: attempt.id })).pipe(
      Effect.catchTag("Silent", (e) => Outcome.unknown(e)),
    ),
});

export const closeAccount = transaction({
  id: "Ledger/closeAccount",
  input: { account: Schema.String },
  output: Schema.Struct({ version: Schema.Number }),
  key: ["account"],
  concurrency: "reject",
  guarded: true,
  services: [LedgerApi],
  commit: (input, { attempt, basedOn }) =>
    LedgerApi.use((api) => api.closeAccount(input, { key: attempt.id, ifMatch: basedOn })).pipe(
      Effect.catchTag("Silent", (e) => Outcome.unknown(e)),
    ),
});

export const feed = stream({
  id: "Ledger/feed",
  input: { branch: Schema.String },
  output: FeedFrame,
  key: ["branch"],
  services: [LedgerFeedApi],
  delivers: "every",
  position: "seq",
  // A dropped connection reconnects; a failed session ends.
  reconnect: {
    while: () => false,
    schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(1) },
  },
  idleTime: Duration.minutes(5),
  subscribe: (input) => Stream.unwrap(Effect.map(LedgerFeedApi, (api) => api.feed(input))),
  catchUp: (input) => LedgerFeedApi.use((api) => api.catchUp(input)),
});

// A pushed frame as the record changes it carries: an account's balance, a tag's whole row, an
// account closed at a version, or a transfer's two balances as one batch; a frame naming no record
// is a bug in the feed, and throws. An older feed's transfer sends only the cents the receiver
// gained, mapped as a patch: a change no listen carries. A transfer's memo is mapped as an entity
// the listen does not list, as an untyped mapper could.
const changeOf = (frame: typeof FeedFrame.Type) => {
  if (frame.kind === "transfer") {
    const from = Account.delta(
      { id: frame.from },
      { balance: frame.fromBalance, version: frame.version },
    );

    const to =
      frame.toBalance === undefined
        ? Account.patch({ id: frame.to }, { balance: (a) => a.balance + frame.cents })
        : Account.delta({ id: frame.to }, { balance: frame.toBalance, version: frame.version });

    return frame.memo === undefined
      ? [from, to]
      : [from, Memo.row({ id: `${frame.seq}`, text: frame.memo }), to];
  }

  if (frame.id === "") throw new Error("a frame names no record");

  if (frame.kind === "account")
    return Account.delta(
      { id: frame.id },
      // @ts-expect-error EntityStore R10: a frame may lack its version, refused at runtime (VersionRequiredOnDelta)
      { balance: frame.balance, version: frame.version },
    );

  if (frame.kind === "tag") return Tag.row({ id: frame.id, label: frame.label });

  return Account.delete({ id: frame.id }, { version: frame.version });
};

export const Ledger = domain("Ledger", {
  account: read(accountById)
    .one(Account)
    .byKey(({ input }) => ({ id: input.id }))
    .gone("Missing"),
  branch: read(branchAccounts)
    .list(Account, ({ output }) => output)
    .where(({ record, input }) =>
      and(eq(record.branch, input.branch), gte(record.balance, input.min)),
    )
    .orderBy(byBalance),
  ranked: read(rankedAccounts)
    .list(Account, ({ output }) => output)
    .where(({ record, input }) => eq(record.branch, input.branch)),
  tag: read(tagById)
    .one(Tag)
    .byKey(({ input }) => ({ id: input.id })),
  adjust: write(adjust)
    .one(Account)
    .predicts(({ input }) =>
      Account.patch({ id: input.account }, { balance: (beneath, i) => beneath.balance + i.by }),
    ),
  transfer: write(transfer)
    .list(Account, ({ output }) => output)
    .predicts(({ input }) => [
      Account.patch({ id: input.from }, { balance: (beneath, i) => beneath.balance - i.cents }),
      Account.patch({ id: input.to }, { balance: (beneath, i) => beneath.balance + i.cents }),
    ]),
  closeAccount: write(closeAccount)
    .predicts(({ input }) => Account.delete({ id: input.account }))
    .confirms(({ input, output }) =>
      Account.delete({ id: input.account }, { version: output.version }),
    ),
  relabel: write(relabel)
    .one(Tag)
    .predicts(({ input }) => Tag.patch({ id: input.tag }, { label: input.label })),
  feed: listen(feed)
    // @ts-expect-error EntityStore I13: a transfer's memo names an entity the listen does not list, refused at runtime
    .as([Account, Tag], changeOf)
    .covers(({ record, input }) => eq(record.branch, input.branch)),
});

export const Teller = definition({
  id: "Ledger/Teller",
  persist: true,
  states: ["OPEN"],
  events: {
    Watch: { branch: Schema.String, min: Schema.Number },
    Look: { id: Schema.String },
    WatchAccount: { id: Schema.String },
    LookTag: { id: Schema.String },
    Adjust: { account: Schema.String, by: Schema.Number },
    RetryAdjust: { account: Schema.String },
    CancelAdjust: { account: Schema.String },
    Transfer: { from: Schema.String, to: Schema.String, cents: Schema.Number },
    Relabel: { tag: Schema.String, label: Schema.String },
    FollowUp: {},
    WatchRanked: { branch: Schema.String },
    RetryOnUnsure: {},
    GiveUpOnUnsure: {},
    Close: { account: Schema.String },
  },
  internalEvents: {
    Adjusted: { account: Schema.String, balance: Schema.Number },
    AdjustRefused: { reason: Schema.String },
    AdjustUnsure: Flow.uncertain({ account: Schema.String, reason: Schema.String }),
    Transferred: {},
    TransferUnsure: Flow.uncertain({}),
    Gone: { id: Schema.String },
  },
  memory: {
    teller: Flow.input(Schema.String),
    branch: Flow.initial(Schema.String, ""),
    min: Flow.initial(Schema.Number, 0),
    followUp: Flow.initial(Schema.Boolean, false),
    ranked: Flow.initial(Schema.String, ""),
    watched: Flow.initial(Schema.String, ""),
    onUnsure: Flow.initial(Schema.Literals(["tell", "retry", "giveUp"]), "tell"),
    log: Flow.initial(Schema.Array(Schema.String), []),
    reasons: Flow.initial(Schema.Array(Schema.String), []),
  },
  operations: ({ E }) => ({
    Ledger: Ledger.outcomes({
      account: {
        value: Flow.ignore,
        failure: { Missing: E.Gone.from((e) => ({ id: e.id })), Silent: Flow.ignore },
      },
      adjust: {
        success: E.Adjusted.from((a) => ({ account: a.id, balance: a.balance })),
        failure: { Refused: E.AdjustRefused.from((e) => ({ reason: e.reason })) },
        unknown: E.AdjustUnsure.from((u, { input }) => ({
          account: input.account,
          reason: u._tag,
        })),
      },
      transfer: {
        success: E.Transferred,
        failure: { Refused: E.Transferred },
        unknown: E.TransferUnsure,
      },
      relabel: { success: Flow.ignore, failure: {}, unknown: Flow.ignore },
      closeAccount: {
        success: Flow.ignore,
        failure: { Refused: Flow.ignore },
        unknown: E.AdjustUnsure.from((u, { input }) => ({
          account: input.account,
          reason: u._tag,
        })),
      },
    }),
  }),
});

export const TellerMachine = machine(Teller, ({ S, O }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      activities: [
        O.Ledger.branch.subscribe(({ memory }) => ({ branch: memory.branch, min: memory.min }), {
          when: ({ memory }) => memory.branch !== "",
        }),
        O.Ledger.ranked.subscribe(({ memory }) => ({ branch: memory.ranked }), {
          when: ({ memory }) => memory.ranked !== "",
        }),
        O.Ledger.account.subscribe(({ memory }) => ({ id: memory.watched }), {
          when: ({ memory }) => memory.watched !== "",
        }),
        O.Ledger.feed.subscribe(({ memory }) => ({ branch: memory.branch }), {
          when: ({ memory }) => memory.branch !== "",
        }),
      ],
    },
  },
  on: {
    Watch: { updateMemory: ({ event }) => ({ branch: event.branch, min: event.min }) },
    FollowUp: { updateMemory: () => ({ followUp: true }) },
    WatchRanked: { updateMemory: ({ event }) => ({ ranked: event.branch }) },
    WatchAccount: { updateMemory: ({ event }) => ({ watched: event.id }) },
    RetryOnUnsure: { updateMemory: () => ({ onUnsure: "retry" as const }) },
    GiveUpOnUnsure: { updateMemory: () => ({ onUnsure: "giveUp" as const }) },
    Close: { actions: [O.Ledger.closeAccount.commit(({ event }) => event)] },
    Look: { actions: [O.Ledger.account.lookup(({ event }) => ({ id: event.id }))] },
    LookTag: { actions: [O.Ledger.tag.lookup(({ event }) => ({ id: event.id }))] },
    Adjust: { actions: [O.Ledger.adjust.commit(({ event }) => event)] },
    RetryAdjust: { actions: [O.Ledger.adjust.retry(({ event }) => ({ account: event.account }))] },
    CancelAdjust: {
      actions: [O.Ledger.adjust.cancel(({ event }) => ({ account: event.account }))],
    },
    Transfer: { actions: [O.Ledger.transfer.commit(({ event }) => event)] },
    Relabel: { actions: [O.Ledger.relabel.commit(({ event }) => event)] },
    // A success's handler moves on the same record in its own step: the store's effects come first.
    Adjusted: [
      {
        guard: [({ memory }) => memory.followUp || deny("NoFollowUp")],
        updateMemory: ({ memory, event }) => ({
          log: [...memory.log, `adjusted ${event.account}`],
        }),
        actions: [O.Ledger.adjust.commit(({ event }) => ({ account: event.account, by: 1 }))],
      },
      {
        updateMemory: ({ memory, event }) => ({
          log: [...memory.log, `adjusted ${event.account}`],
        }),
      },
    ],
    AdjustRefused: {
      updateMemory: ({ memory, event }) => ({ log: [...memory.log, `refused ${event.reason}`] }),
    },
    // An unknown's own handler may retry the Attempt or give it up in the step it ends.
    AdjustUnsure: [
      {
        guard: [({ memory }) => memory.onUnsure === "retry" || deny("NotRetrying")],
        updateMemory: ({ memory, event }) => ({
          log: [...memory.log, `unsure ${event.account}`],
          reasons: [...memory.reasons, event.reason],
        }),
        actions: [O.Ledger.adjust.retry(({ event }) => ({ account: event.account }))],
      },
      {
        guard: [({ memory }) => memory.onUnsure === "giveUp" || deny("NotGivingUp")],
        updateMemory: ({ memory, event }) => ({
          log: [...memory.log, `unsure ${event.account}`],
          reasons: [...memory.reasons, event.reason],
        }),
        actions: [O.Ledger.adjust.cancel(({ event }) => ({ account: event.account }))],
      },
      {
        updateMemory: ({ memory, event }) => ({
          log: [...memory.log, `unsure ${event.account}`],
          reasons: [...memory.reasons, event.reason],
        }),
      },
    ],
    Gone: { updateMemory: ({ memory, event }) => ({ log: [...memory.log, `gone ${event.id}`] }) },
  },
}));

export const teller = (name: string) => actorRef(TellerMachine, { teller: name });

export const ledgerApp = app({ id: "ledger", machines: { tellers: TellerMachine } });

export const fakeFeed = Fake.stream(feed);

export const LedgerFake = Layer.effect(
  LedgerApi,
  Effect.map(LedgerServer, (server) =>
    LedgerApi.of({
      account: (input) => server.account(input),
      branch: (input) => server.branch(input),
      tag: (input) => server.tag(input),
      ranked: (input) => server.ranked(input),
      adjust: (input, { key, ifMatch }) =>
        server.adjust({ ...input, key, ifMatch: Option.getOrNull(ifMatch) }),
      transfer: (input, { key }) => server.transfer({ ...input, key }),
      relabel: (input, { key }) => server.relabel({ ...input, key }),
      closeAccount: (input, { key, ifMatch }) =>
        server.closeAccount({ ...input, key, ifMatch: Option.getOrNull(ifMatch) }),
    }),
  ),
);

export const ledgerSetup = runtimeSetup({
  app: ledgerApp,
  services: Layer.merge(
    Layer.provide(Layer.merge(LedgerFake, fakeFeed.layer(LedgerFeedApi)), Fake.world),
    layerIndexedDb(),
  ),
  scope: "ledger",
  persistence: { captureMs: 0 },
});

// A Story over the ledger with its fakes; the feed is driven by `fakeFeed` words.
export const ledgerStory = (id: string) =>
  Story.app(ledgerSetup, {
    id,
    fixtures: [LedgerFake, fakeFeed.layer(LedgerFeedApi)],
    runRules,
  });

export const watchNorth = Teller.E.Watch({ branch: "north", min: 0 });

// The fields a checkpoint's record shows unconfirmed; none for a deleted or absent record.
export const unconfirmedOf = (
  view: Option.Option<{ readonly unconfirmed: ReadonlySet<string> } | { readonly _tag: "Deleted" }>,
) =>
  Option.match(view, {
    onNone: () => [],
    onSome: (v) => ("unconfirmed" in v ? [...v.unconfirmed] : []),
  });

export const entityKey = (entityId: string, keyText: string) => `entity/${entityId}|${keyText}`;

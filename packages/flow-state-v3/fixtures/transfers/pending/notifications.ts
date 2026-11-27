import {
  Cause,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Result,
  Schema,
  Stream,
} from "effect";
import {
  actorRef,
  app,
  definition,
  Feed,
  Flow,
  machine,
  runtimeSetup,
  stream,
} from "../../../src/index.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { AccountsLive, AvailableLive } from "../adapters/accounts.ts";
import { BankLive } from "../adapters/bank.ts";
import { bankAll } from "../app.ts";
import { Bills } from "../machines/customer.ts";
import { DepositsFake, DepositsLive } from "../machines/deposit.ts";
import { Bank } from "../server/bank.ts";
import { AccountsFake, AvailableFake, BankFake } from "../server/layer.ts";

/**
 * One account notification event pushed from the notifications server.
 */
export const NoticeItem = Schema.Struct({
  seq: Schema.Number,
  id: Schema.String,
  body: Schema.String,
});

/**
 * Transport-level disconnect or HTTP failure from the notifications feed or catch-up endpoint.
 */
export class FeedDownError extends Schema.TaggedError<FeedDownError>()("FeedDownError", {
  reason: Schema.Literals(["connection-lost", "http-error"]),
  status: Schema.optionalKey(Schema.Number),
  detail: Schema.optionalKey(Schema.String),
}) {}

const CatchUpWire = Schema.Struct({
  items: Schema.Array(NoticeItem),
  next: Schema.optionalKey(Schema.String),
  through: Schema.optionalKey(Schema.Number),
  proof: Schema.optionalKey(Schema.String),
});

const decodeNotice = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Struct({
      seq: Schema.optionalKey(Schema.Number),
      id: Schema.String,
      body: Schema.String,
    }),
  ),
);

const decodeCatchUp = Schema.decodeUnknownResult(Schema.fromJsonString(CatchUpWire));

/**
 * Port providing live EventSource notifications and HTTP catch-up paging per account.
 */
export class NoticesApi extends Context.Service<
  NoticesApi,
  {
    readonly open: (input: {
      readonly account: string;
      readonly from: Option.Option<number>;
    }) => Stream.Stream<typeof NoticeItem.Type | Feed.Signal<number>, FeedDownError>;
    readonly page: (input: {
      readonly account: string;
      readonly from: Option.Option<number>;
      readonly next: Option.Option<string>;
    }) => Effect.Effect<Feed.CatchUpResult<typeof NoticeItem.Type, number>, FeedDownError>;
  }
>()("flow-state-v3/fixtures/transfers/NoticesApi") {}

/**
 * Real browser/runtime EventSource + HTTP catch-up adapter for `NoticesApi`.
 */
export const NoticesEventSourceLive = (baseUrl: string) =>
  Layer.succeed(NoticesApi, {
    open: ({ account, from }) =>
      Feed.callback<typeof NoticeItem.Type | Feed.Signal<number>, FeedDownError>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            let active = true;
            let lastSeenSeq = Option.getOrUndefined(from);

            const url = Option.match(from, {
              onNone: () => `${baseUrl}/${account}`,
              onSome: (seq) => `${baseUrl}/${account}?since=${String(seq)}`,
            });

            const es = new EventSource(url);

            es.onopen = () => {
              if (active) Queue.offerUnsafe(queue, Feed.live({ head: lastSeenSeq ?? 0 }));
            };

            es.onmessage = (ev) => {
              if (!active) return;

              const decoded = decodeNotice(String(ev.data));

              if (Result.isFailure(decoded)) {
                active = false;
                es.close();
                Queue.failCauseUnsafe(queue, Cause.die(decoded.failure));

                return;
              }

              const parsed = decoded.success;
              const idNum = ev.lastEventId !== "" ? Number(ev.lastEventId) : Number.NaN;
              const seq = parsed.seq ?? (Number.isFinite(idNum) ? idNum : undefined);

              if (seq === undefined) return;

              lastSeenSeq = seq;
              Queue.offerUnsafe(queue, { seq, id: parsed.id, body: parsed.body });
            };

            es.onerror = () => {
              if (!active) return;

              active = false;
              es.close();
              Queue.failCauseUnsafe(
                queue,
                Cause.fail(new FeedDownError({ reason: "connection-lost" })),
              );
            };

            return es;
          }),
          (es) => Effect.sync(() => es.close()),
        ),
      ),
    page: ({ account, from, next }) =>
      Effect.scoped(
        Effect.gen(function* () {
          const signal = yield* Effect.abortSignal;
          const params = new URLSearchParams();

          if (Option.isSome(from)) params.set("since", String(from.value));

          if (Option.isSome(next)) params.set("cursor", next.value);

          // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps browser fetch with Effect.abortSignal for SSE catch-up endpoint
          const res = yield* Effect.tryPromise({
            try: () => fetch(`${baseUrl}/${account}/catchup?${params.toString()}`, { signal }),
            catch: (error) =>
              new FeedDownError({
                reason: "connection-lost",
                detail: error instanceof Error ? error.message : String(error),
              }),
          });

          if (res.status === 410) return Feed.gone({ reason: "compacted" });

          if (!res.ok)
            return yield* new FeedDownError({ reason: "http-error", status: res.status });

          // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: reads Response.text() body after status check
          const raw = yield* Effect.tryPromise({
            try: () => res.text(),
            catch: (error) =>
              new FeedDownError({
                reason: "connection-lost",
                detail: error instanceof Error ? error.message : String(error),
              }),
          });

          const parsed = decodeCatchUp(raw);

          if (Result.isFailure(parsed)) return yield* Effect.die(parsed.failure);

          const body = parsed.success;

          return body.next !== undefined
            ? Feed.more({ items: body.items, next: body.next, through: body.through })
            : Feed.done({ items: body.items, proof: body.proof ?? "ok", through: body.through });
        }),
      ),
  });

/**
 * Positioned `"every"` notifications stream with reconnect schedule, idle timeout, and paged catch-up.
 */
export const notifications = stream({
  id: "Bank/notifications",
  input: { account: Schema.String },
  output: NoticeItem,
  key: ["account"],
  services: [NoticesApi],
  delivers: "every",
  position: "seq",
  reconnect: {
    while: (err) =>
      err.reason === "connection-lost" || (err.status !== undefined && err.status >= 500),
    schedule: { base: Duration.millis(250), factor: 2, max: Duration.seconds(5), attempts: 3 },
  },
  idleTime: Duration.seconds(15),
  subscribe: (input, { from }) =>
    Stream.unwrap(
      Effect.map(NoticesApi, (api) =>
        api.open({ account: input.account, from: Option.fromUndefinedOr(from) }),
      ),
    ),
  catchUp: (input, { from, next }) =>
    NoticesApi.use((api) =>
      api.page({
        account: input.account,
        from: Option.fromUndefinedOr(from),
        next: Option.fromUndefinedOr(next),
      }),
    ),
});

/**
 * Persisted customer definition extended with live account notifications and bookmark rewind.
 */
export const NotifiedCustomer = definition({
  id: "Bank/NotifiedCustomer",
  persist: true,
  states: ["ACTIVE", "LOST"],
  events: {
    Choose: { account: Schema.String },
    BillsListed: { bills: Bills },
    Rewind: { account: Schema.String, seq: Schema.Number },
    Resubscribe: {},
  },
  internalEvents: {
    Noticed: { item: NoticeItem },
    HistoryLost: { why: Schema.String },
    Offline: { why: Schema.String },
  },
  memory: {
    account: Flow.initial(Schema.String, ""),
    bills: Flow.initial(Bills, []),
    notices: Flow.initial(Schema.Array(NoticeItem), []),
    status: Flow.initial(Schema.String, "watching"),
  },
  operations: ({ E }) => ({
    notifications: notifications.outcomes({
      fills: "notices",
      value: E.Noticed.from((item) => ({ item })),
      missed: {
        Unproven: E.HistoryLost.from(() => ({ why: "unproven" })),
        Lost: E.HistoryLost.from(() => ({ why: "lost" })),
        Reset: E.HistoryLost.from(() => ({ why: "reset" })),
      },
      failure: {
        FeedDownError: E.Offline.from((e) => ({ why: e.reason })),
        Closed: E.Offline.from(() => ({ why: "closed" })),
        Silent: E.Offline.from(() => ({ why: "silent" })),
        Flapping: E.Offline.from(() => ({ why: "flapping" })),
        Defect: E.Offline.from(() => ({ why: "defect" })),
        Interrupted: E.Offline.from(() => ({ why: "interrupted" })),
      },
    }),
  }),
});

/**
 * Customer machine subscribing to notifications once an account is chosen.
 */
export const NotifiedCustomerMachine = machine(NotifiedCustomer, ({ S, O }) => ({
  default: S.ACTIVE,
  states: {
    ACTIVE: {
      activities: [
        O.notifications.subscribe(({ memory }) =>
          memory.account === "" ? undefined : { account: memory.account },
        ),
      ],
    },
  },
  on: {
    Choose: { updateMemory: ({ event }) => ({ account: event.account }) },
    Rewind: {
      actions: [
        O.notifications.bookmark(({ event }) => ({
          key: { account: event.account },
          at: event.seq,
        })),
      ],
    },
    Resubscribe: {
      actions: [O.notifications.refetch(({ memory }) => ({ account: memory.account }))],
    },
    Noticed: {
      updateMemory: ({ memory, event }) => ({ notices: [...memory.notices, event.item] }),
    },
    HistoryLost: { target: S.LOST, updateMemory: ({ event }) => ({ status: event.why }) },
    Offline: { target: S.LOST, updateMemory: ({ event }) => ({ status: event.why }) },
  },
}));

/**
 * Bank app extended with persisted `NotifiedCustomerMachine` under the bank app id.
 */
export const notifiedBankApp = app({
  id: "bank",
  machines: { ...bankAll.machines, notifiedCustomer: NotifiedCustomerMachine },
});

/**
 * Runtime setup for the notifications-enabled bank app.
 */
export const notifiedBankSetup = runtimeSetup({
  app: notifiedBankApp,
  services: Layer.mergeAll(
    BankLive("https://bank.example"),
    AccountsLive("https://accounts.example"),
    AvailableLive("https://accounts.example"),
    DepositsLive("https://deposits.example"),
    NoticesEventSourceLive("https://bank.example/notices"),
    layerIndexedDb(),
  ),
  scope: "bank",
  persistence: { captureMs: 0 },
});

/**
 * Signed-in customer actor ref used across notification Stories.
 */
export const notifiedCustomer = actorRef(NotifiedCustomerMachine, "me");

/**
 * Deterministic `Fake.stream` handle for `notifications`.
 */
export const fakeNotifications = Fake.stream(notifications);

/**
 * Sample event choosing the primary account for notifications.
 */
export const choosePrimaryAccount = NotifiedCustomer.E.Choose({ account: "acct-1" });

/**
 * Sample event rewinding notifications bookmark to sequence 0.
 */
export const rewindNotificationsToZero = NotifiedCustomer.E.Rewind({ account: "acct-1", seq: 0 });

/**
 * Sample event requesting manual refetch of account notifications.
 */
export const resubscribeNotices = NotifiedCustomer.E.Resubscribe();

const bankNoticeFixtures = [
  BankFake,
  AccountsFake,
  AvailableFake,
  DepositsFake,
  fakeNotifications.layer(NoticesApi),
];

/**
 * Story: live delivery persists seq bookmark across reload, repairs missed head via `catchUp`, and restores after `Flapping`.
 */
export const notificationsReconnectStory = Story.app(notifiedBankSetup, {
  id: "bank/notifications-reconnect",
  fixtures: bankNoticeFixtures,
  runRules,
})
  .ensure(notifiedCustomer)
  .send(notifiedCustomer, NotifiedCustomer.E.Choose({ account: "acct-1" }))
  .world(fakeNotifications.live({ account: "acct-1" }, { proof: "ok" }))
  .world(fakeNotifications.emit({ account: "acct-1" }, { seq: 1, id: "n1", body: "Opened" }))
  .world(fakeNotifications.emit({ account: "acct-1" }, { seq: 2, id: "n2", body: "Paid" }))
  .reload()
  .world(Fake.network.offline())
  .advance("10 seconds")
  .world(Fake.network.online())
  .world(fakeNotifications.live({ account: "acct-1" }, { head: 3 }))
  .world(
    fakeNotifications.catchUpPage(
      { account: "acct-1" },
      Feed.done({ items: [{ seq: 3, id: "n3", body: "Settled" }], proof: "ok", through: 3 }),
    ),
  );

/**
 * Story: explicit bookmark rewind resets cursor back to requested sequence number across reload.
 */
export const notificationsBookmarkRewindStory = Story.app(notifiedBankSetup, {
  id: "bank/notifications-rewind",
  fixtures: bankNoticeFixtures,
  runRules,
})
  .ensure(notifiedCustomer)
  .send(notifiedCustomer, NotifiedCustomer.E.Choose({ account: "acct-1" }))
  .world(fakeNotifications.live({ account: "acct-1" }, { proof: "ok" }))
  .world(fakeNotifications.emit({ account: "acct-1" }, { seq: 1, id: "n1", body: "One" }))
  .world(fakeNotifications.emit({ account: "acct-1" }, { seq: 2, id: "n2", body: "Two" }))
  .send(notifiedCustomer, NotifiedCustomer.E.Rewind({ account: "acct-1", seq: 0 }))
  .reload()
  .world(fakeNotifications.live({ account: "acct-1" }, { head: 2 }))
  .world(
    fakeNotifications.catchUpPage(
      { account: "acct-1" },
      Feed.done({
        items: [
          { seq: 1, id: "n1", body: "One" },
          { seq: 2, id: "n2", body: "Two" },
        ],
        proof: "ok",
        through: 2,
      }),
    ),
  );

/**
 * Generated sample seed for `notifications` account stream and rewind scenarios.
 */
export const notificationsSamples = samplesOf({
  id: "transfers-notifications",
  story: Story.app(notifiedBankSetup, {
    id: "transfers-notifications/samples",
    fixtures: bankNoticeFixtures,
    runRules,
  }),
  names: {
    setup: "notifiedBankSetup",
    fixtures: [
      "BankFake",
      "AccountsFake",
      "AvailableFake",
      "DepositsFake",
      "fakeNotifications.layer(NoticesApi)",
    ],
  },
  actors: { notifiedCustomer },
  servers: { Bank },
  failures: [
    Bank.limit({ cents: 0 }),
    fakeNotifications.down({ account: "acct-1" }, "connection-lost"),
    fakeNotifications.fail({ account: "acct-1" }, new FeedDownError({ reason: "connection-lost" })),
  ],
  landedFailures: [],
  values: { choosePrimaryAccount, rewindNotificationsToZero, resubscribeNotices },
  controls: [
    fakeNotifications.live({ account: "acct-1" }, { proof: "ok" }),
    fakeNotifications.emit({ account: "acct-1" }, { seq: 1, id: "n1", body: "Opened" }),
  ],
  steps: (story) =>
    story
      .ensure(notifiedCustomer)
      .send(notifiedCustomer, choosePrimaryAccount)
      .send(notifiedCustomer, rewindNotificationsToZero)
      .send(notifiedCustomer, resubscribeNotices),
});

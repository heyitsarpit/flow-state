import { Context, Effect, Exit, Layer, Schema } from "effect";
import { entity } from "flow-state";
import { Fake } from "flow-state/testing";

export const PriorityKind = Schema.Literals(["urgent", "high", "normal"]);
export type PriorityKind = typeof PriorityKind.Type;

export const MessageItem = Schema.Struct({
  id: Schema.String,
  author: Schema.String,
  role: Schema.Literals(["customer", "agent"]),
  body: Schema.String,
  at: Schema.String,
});

export type MessageItem = typeof MessageItem.Type;

export const Thread = entity({
  id: "SupportDesk/Thread",
  fields: {
    id: Schema.String,
    customer: Schema.String,
    email: Schema.String,
    company: Schema.String,
    subject: Schema.String,
    priority: PriorityKind,
    unread: Schema.Boolean,
    starred: Schema.Boolean,
    archived: Schema.Boolean,
    escalated: Schema.Boolean,
    snoozedUntil: Schema.NullOr(Schema.String),
    updatedAt: Schema.Number,
    messages: Schema.Array(MessageItem),
    revision: Schema.Number,
  },
  primaryKey: "id",
  version: "revision",
});

export type ThreadRecord = typeof Thread.Record.Type;

export const formatThreadTime = (minutes: number): string => {
  const hh = Math.floor(minutes / 60) % 24;
  const mm = minutes % 60;

  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
};

export const INITIAL_THREADS: ReadonlyArray<ThreadRecord> = [
  {
    id: "t-101",
    customer: "Maya Lin",
    email: "maya@northstar.io",
    company: "Northstar Labs",
    subject: "Duplicate charge on invoice #4821 — need refund confirmation",
    priority: "urgent",
    unread: false,
    starred: true,
    archived: false,
    escalated: false,
    snoozedUntil: null,
    updatedAt: 14 * 60 + 18,
    messages: [
      {
        id: "m-1",
        author: "Maya Lin",
        role: "customer",
        body: "Hi team, our accounting portal shows two identical $490 charges on invoice #4821 after yesterday's card retry. Could you confirm which charge is settled and refund the duplicate?",
        at: "14:04",
      },
      {
        id: "m-2",
        author: "Devon Patel",
        role: "agent",
        body: "Checking Stripe settlement logs for invoice #4821 right now — I see one captured charge and one pending authorization.",
        at: "14:12",
      },
      {
        id: "m-3",
        author: "Maya Lin",
        role: "customer",
        body: "Thanks! Our controller needs the refund reference before 16:00 UTC.",
        at: "14:18",
      },
    ],
    revision: 1,
  },
  {
    id: "t-102",
    customer: "Jonas Weber",
    email: "j.weber@alpenfreight.de",
    company: "AlpenFreight GmbH",
    subject: "Annual billing VAT number missing on PDF receipt",
    priority: "high",
    unread: true,
    starred: false,
    archived: false,
    escalated: false,
    snoozedUntil: null,
    updatedAt: 13 * 60 + 52,
    messages: [
      {
        id: "m-4",
        author: "Jonas Weber",
        role: "customer",
        body: "Our updated DE-812944120 VAT ID was added to workspace billing settings, yet this month's PDF receipt regenerated without it.",
        at: "13:52",
      },
    ],
    revision: 1,
  },
  {
    id: "t-103",
    customer: "Priya Nair",
    email: "priya@solstice.ai",
    company: "Solstice AI",
    subject: "SSO SAML metadata rotation scheduled for Friday",
    priority: "normal",
    unread: true,
    starred: false,
    archived: false,
    escalated: false,
    snoozedUntil: null,
    updatedAt: 12 * 60 + 30,
    messages: [
      {
        id: "m-5",
        author: "Priya Nair",
        role: "customer",
        body: "We're rotating our Okta signing certificate on Friday at 09:00 UTC. Should we upload the new XML metadata ahead of the cutover?",
        at: "12:30",
      },
    ],
    revision: 1,
  },
  {
    id: "t-104",
    customer: "Elena Rostova",
    email: "elena@kestrelops.com",
    company: "Kestrel Ops",
    subject: "Seat billing proration question after adding 18 engineers",
    priority: "normal",
    unread: false,
    starred: false,
    archived: false,
    escalated: false,
    snoozedUntil: null,
    updatedAt: 11 * 60 + 15,
    messages: [
      {
        id: "m-6",
        author: "Elena Rostova",
        role: "customer",
        body: "Quick question on how mid-cycle billing proration calculates when 18 seats are added two weeks before annual renewal.",
        at: "11:15",
      },
    ],
    revision: 1,
  },
  {
    id: "t-105",
    customer: "Marcus Vance",
    email: "mvance@cobaltcloud.dev",
    company: "Cobalt Cloud",
    subject: "Webhook delivery spike returning 429 from eu-west edge",
    priority: "urgent",
    unread: false,
    starred: true,
    archived: false,
    escalated: true,
    snoozedUntil: null,
    updatedAt: 10 * 60 + 8,
    messages: [
      {
        id: "m-7",
        author: "Marcus Vance",
        role: "customer",
        body: "Our EU webhook consumer briefly hit rate limits and queued ~4,000 events. Can we inspect retry backoff or pause replay for 10 minutes?",
        at: "10:08",
      },
    ],
    revision: 1,
  },
];

export class ReplyNetworkError extends Schema.TaggedError<ReplyNetworkError>()(
  "ReplyNetworkError",
  { why: Schema.String },
) {}

export class ThreadGone extends Schema.TaggedError<ThreadGone>()("ThreadGone", {
  id: Schema.String,
}) {}

export class ReplyRejected extends Schema.TaggedError<ReplyRejected>()("ReplyRejected", {
  why: Schema.String,
}) {}

export const ReplyReceipt = Schema.Struct({
  replyId: Schema.String,
  sentAt: Schema.String,
});

export type ReplyReceipt = typeof ReplyReceipt.Type;

export class SupportApi extends Context.Service<
  SupportApi,
  {
    readonly listThreads: () => Effect.Effect<ReadonlyArray<ThreadRecord>, ReplyNetworkError>;
    readonly getThread: (input: {
      readonly id: string;
    }) => Effect.Effect<ThreadRecord, ThreadGone | ReplyNetworkError>;
    readonly markRead: (input: {
      readonly threadId: string;
    }) => Effect.Effect<ThreadRecord, ThreadGone | ReplyNetworkError>;
    readonly toggleStar: (input: {
      readonly threadId: string;
    }) => Effect.Effect<ThreadRecord, ThreadGone | ReplyNetworkError>;
    readonly archiveThread: (input: {
      readonly threadId: string;
    }) => Effect.Effect<ThreadRecord, ThreadGone | ReplyNetworkError>;
    readonly restoreThread: (input: {
      readonly threadId: string;
    }) => Effect.Effect<ThreadRecord, ThreadGone | ReplyNetworkError>;
    readonly snoozeThread: (input: {
      readonly threadId: string;
      readonly until: string;
    }) => Effect.Effect<ThreadRecord, ThreadGone | ReplyNetworkError>;
    readonly escalateThread: (input: {
      readonly threadId: string;
    }) => Effect.Effect<ThreadRecord, ThreadGone | ReplyNetworkError>;
    readonly sendReply: (
      input: { readonly threadId: string; readonly body: string },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<ReplyReceipt, ReplyRejected | ThreadGone | ReplyNetworkError>;
  }
>()("SupportDesk/SupportApi") {}

export type LiveNetworkState = {
  readonly simulateFailure: boolean;
  readonly totalRequests: number;
  readonly uniqueDeliveries: number;
  readonly lastIdempotencyKey: string | null;
  readonly lastOutcome: string;
};

type NetworkListener = () => void;

const seedThreadsMap = () =>
  new Map<string, ThreadRecord>(INITIAL_THREADS.map((t) => [t.id, t]));

const createLiveNetworkSimulator = () => {
  const listeners = new Set<NetworkListener>();
  const acceptedByKey = new Map<string, ReplyReceipt>();
  let threads = seedThreadsMap();
  let messageSeq = 400;

  let snapshot: LiveNetworkState = {
    simulateFailure: false,
    totalRequests: 0,
    uniqueDeliveries: 0,
    lastIdempotencyKey: null,
    lastOutcome: "Ready",
  };

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const update = (patch: Partial<LiveNetworkState>) => {
    snapshot = { ...snapshot, ...patch };
    notify();
  };

  const mutateThread = (
    threadId: string,
    fn: (thread: ThreadRecord) => ThreadRecord,
  ): Effect.Effect<ThreadRecord, ThreadGone> =>
    Effect.suspend(() => {
      const current = threads.get(threadId);

      if (current === undefined) return Effect.fail(new ThreadGone({ id: threadId }));

      const updated: ThreadRecord = { ...fn(current), revision: current.revision + 1 };
      threads.set(threadId, updated);

      return Effect.succeed(updated);
    });

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: NetworkListener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    setSimulateFailure: (simulateFailure: boolean) => {
      update({
        simulateFailure,
        lastOutcome: simulateFailure
          ? "Fault injected: next reply drops response after delivery"
          : "Healthy: server responses enabled",
      });
    },
    reset: () => {
      acceptedByKey.clear();
      threads = seedThreadsMap();
      messageSeq = 400;
      snapshot = {
        simulateFailure: snapshot.simulateFailure,
        totalRequests: 0,
        uniqueDeliveries: 0,
        lastIdempotencyKey: null,
        lastOutcome: "Ready",
      };
      notify();
    },
    listThreads: (): Effect.Effect<ReadonlyArray<ThreadRecord>> =>
      Effect.sync(() => [...threads.values()]),
    getThread: (id: string): Effect.Effect<ThreadRecord, ThreadGone> =>
      Effect.suspend(() => {
        const thread = threads.get(id);

        return thread === undefined
          ? Effect.fail(new ThreadGone({ id }))
          : Effect.succeed(thread);
      }),
    markRead: (threadId: string) => mutateThread(threadId, (t) => ({ ...t, unread: false })),
    toggleStar: (threadId: string) =>
      mutateThread(threadId, (t) => ({ ...t, starred: !t.starred })),
    archiveThread: (threadId: string) =>
      mutateThread(threadId, (t) => ({
        ...t,
        archived: true,
        snoozedUntil: null,
        unread: false,
      })),
    restoreThread: (threadId: string) =>
      mutateThread(threadId, (t) => ({ ...t, archived: false })),
    snoozeThread: (threadId: string, until: string) =>
      mutateThread(threadId, (t) => ({ ...t, snoozedUntil: until })),
    escalateThread: (threadId: string) =>
      mutateThread(threadId, (t) => ({ ...t, escalated: true })),
    handleSendReply: (
      input: { readonly threadId: string; readonly body: string },
      idempotencyKey: string,
    ): Effect.Effect<ReplyReceipt, ReplyRejected | ThreadGone | ReplyNetworkError> =>
      Effect.gen(function* () {
        yield* Effect.sleep("360 millis");

        const existing = acceptedByKey.get(idempotencyKey);
        const totalRequests = snapshot.totalRequests + 1;

        if (existing !== undefined) {
          if (snapshot.simulateFailure) {
            update({
              totalRequests,
              lastIdempotencyKey: idempotencyKey,
              lastOutcome: `Dropped response again for ${idempotencyKey} (idempotent record kept)`,
            });

            return yield* Effect.fail(
              new ReplyNetworkError({ why: "503 Gateway Timeout (response lost)" }),
            );
          }

          update({
            totalRequests,
            lastIdempotencyKey: idempotencyKey,
            lastOutcome: `Idempotent replay hit for ${idempotencyKey} (0 duplicates created)`,
          });

          return existing;
        }

        const current = threads.get(input.threadId);

        if (current === undefined) {
          return yield* Effect.fail(new ThreadGone({ id: input.threadId }));
        }

        if (current.archived) {
          update({
            totalRequests,
            lastIdempotencyKey: idempotencyKey,
            lastOutcome: `Server refused reply: thread ${input.threadId} is archived`,
          });

          return yield* Effect.fail(
            new ReplyRejected({ why: "Thread is archived on server" }),
          );
        }

        messageSeq += 1;
        const sentMinutes = Math.max(current.updatedAt + 1, 14 * 60 + 22);
        const sentAt = formatThreadTime(sentMinutes);
        const receipt: ReplyReceipt = {
          replyId: `r-${String(messageSeq)}`,
          sentAt,
        };

        threads.set(input.threadId, {
          ...current,
          unread: false,
          updatedAt: sentMinutes,
          revision: current.revision + 1,
          messages: [
            ...current.messages,
            {
              id: receipt.replyId,
              author: "You (Support)",
              role: "agent",
              body: input.body,
              at: sentAt,
            },
          ],
        });

        acceptedByKey.set(idempotencyKey, receipt);
        const uniqueDeliveries = snapshot.uniqueDeliveries + 1;

        if (snapshot.simulateFailure) {
          update({
            totalRequests,
            uniqueDeliveries,
            lastIdempotencyKey: idempotencyKey,
            lastOutcome: `Server accepted ${receipt.replyId} under ${idempotencyKey}, then response dropped`,
          });

          return yield* Effect.fail(
            new ReplyNetworkError({ why: "503 Gateway Timeout (response lost)" }),
          );
        }

        update({
          totalRequests,
          uniqueDeliveries,
          lastIdempotencyKey: idempotencyKey,
          lastOutcome: `Delivered ${receipt.replyId} (${idempotencyKey})`,
        });

        return receipt;
      }),
  };
};

export const liveNetworkSimulator = createLiveNetworkSimulator();

export const SupportLive = Layer.succeed(SupportApi, {
  listThreads: () => liveNetworkSimulator.listThreads(),
  getThread: ({ id }) => liveNetworkSimulator.getThread(id),
  markRead: ({ threadId }) => liveNetworkSimulator.markRead(threadId),
  toggleStar: ({ threadId }) => liveNetworkSimulator.toggleStar(threadId),
  archiveThread: ({ threadId }) => liveNetworkSimulator.archiveThread(threadId),
  restoreThread: ({ threadId }) => liveNetworkSimulator.restoreThread(threadId),
  snoozeThread: ({ threadId, until }) => liveNetworkSimulator.snoozeThread(threadId, until),
  escalateThread: ({ threadId }) => liveNetworkSimulator.escalateThread(threadId),
  sendReply: (input, { idempotencyKey }) =>
    liveNetworkSimulator.handleSendReply(input, idempotencyKey),
});

const DeliveryRecord = Schema.Struct({
  threadId: Schema.String,
  replyId: Schema.String,
  body: Schema.String,
});

const ServerTruth = Schema.Struct({
  threads: Schema.Record(Schema.String, Thread.Record),
  deliveries: Schema.Array(DeliveryRecord),
  nextSeq: Schema.Number,
});

type ServerTruth = typeof ServerTruth.Type;

const initialTruthThreads: Record<string, ThreadRecord> = Object.fromEntries(
  INITIAL_THREADS.map((t) => [t.id, t]),
);

const updateTruthThread = (
  truth: ServerTruth,
  threadId: string,
  fn: (thread: ThreadRecord) => ThreadRecord,
) => {
  const current = truth.threads[threadId];

  if (current === undefined) {
    return {
      truth,
      exit: Exit.fail(new ThreadGone({ id: threadId })),
    };
  }

  const updated: ThreadRecord = { ...fn(current), revision: current.revision + 1 };

  return {
    truth: {
      ...truth,
      threads: { ...truth.threads, [threadId]: updated },
    },
    exit: Exit.succeed(updated),
  };
};

export const SupportServer = Fake.server("SupportServer", {
  truth: ServerTruth,
  initial: {
    threads: initialTruthThreads,
    deliveries: [],
    nextSeq: 100,
  },
  endpoints: {
    listThreads: Fake.call({
      request: {},
      success: Schema.Array(Thread.Record),
      failure: Schema.Never,
      handle: (truth: ServerTruth) => ({
        truth,
        exit: Exit.succeed(Object.values(truth.threads)),
      }),
    }),
    getThread: Fake.call({
      request: { id: Schema.String },
      success: Thread.Record,
      failure: ThreadGone,
      handle: (truth: ServerTruth, { id }) => {
        const thread = truth.threads[id];

        return {
          truth,
          exit: thread === undefined ? Exit.fail(new ThreadGone({ id })) : Exit.succeed(thread),
        };
      },
    }),
    markRead: Fake.call({
      request: { threadId: Schema.String },
      success: Thread.Record,
      failure: ThreadGone,
      handle: (truth: ServerTruth, { threadId }) =>
        updateTruthThread(truth, threadId, (t) => ({ ...t, unread: false })),
    }),
    toggleStar: Fake.call({
      request: { threadId: Schema.String },
      success: Thread.Record,
      failure: ThreadGone,
      handle: (truth: ServerTruth, { threadId }) =>
        updateTruthThread(truth, threadId, (t) => ({ ...t, starred: !t.starred })),
    }),
    archiveThread: Fake.call({
      request: { threadId: Schema.String },
      success: Thread.Record,
      failure: ThreadGone,
      handle: (truth: ServerTruth, { threadId }) =>
        updateTruthThread(truth, threadId, (t) => ({
          ...t,
          archived: true,
          snoozedUntil: null,
          unread: false,
        })),
    }),
    restoreThread: Fake.call({
      request: { threadId: Schema.String },
      success: Thread.Record,
      failure: ThreadGone,
      handle: (truth: ServerTruth, { threadId }) =>
        updateTruthThread(truth, threadId, (t) => ({ ...t, archived: false })),
    }),
    snoozeThread: Fake.call({
      request: { threadId: Schema.String, until: Schema.String },
      success: Thread.Record,
      failure: ThreadGone,
      handle: (truth: ServerTruth, { threadId, until }) =>
        updateTruthThread(truth, threadId, (t) => ({ ...t, snoozedUntil: until })),
    }),
    escalateThread: Fake.call({
      request: { threadId: Schema.String },
      success: Thread.Record,
      failure: ThreadGone,
      handle: (truth: ServerTruth, { threadId }) =>
        updateTruthThread(truth, threadId, (t) => ({ ...t, escalated: true })),
    }),
    sendReply: Fake.call({
      idempotencyKey: "key",
      request: {
        threadId: Schema.String,
        body: Schema.String,
        key: Schema.String,
      },
      success: ReplyReceipt,
      failure: Schema.Union([ReplyRejected, ThreadGone]),
      handle: (truth: ServerTruth, { threadId, body }) => {
        const current = truth.threads[threadId];

        if (current === undefined) {
          return {
            truth,
            exit: Exit.fail(new ThreadGone({ id: threadId })),
          };
        }

        if (current.archived) {
          return {
            truth,
            exit: Exit.fail(new ReplyRejected({ why: "Thread is archived on server" })),
          };
        }

        const nextSeq = truth.nextSeq + 1;
        const replyId = `r-${String(nextSeq)}`;
        const sentMinutes = Math.max(current.updatedAt + 1, 14 * 60 + 22);
        const sentAt = formatThreadTime(sentMinutes);
        const updated: ThreadRecord = {
          ...current,
          unread: false,
          updatedAt: sentMinutes,
          revision: current.revision + 1,
          messages: [
            ...current.messages,
            {
              id: replyId,
              author: "You (Support)",
              role: "agent",
              body,
              at: sentAt,
            },
          ],
        };

        return {
          truth: {
            nextSeq,
            threads: { ...truth.threads, [threadId]: updated },
            deliveries: [...truth.deliveries, { threadId, replyId, body }],
          },
          exit: Exit.succeed({ replyId, sentAt }),
        };
      },
    }),
  },
  lost: () => new ReplyNetworkError({ why: "503 Connection dropped before response" }),
});

export const SupportFake = Layer.effect(
  SupportApi,
  Effect.map(SupportServer, (server) => ({
    listThreads: () => server.listThreads({}),
    getThread: (input) => server.getThread(input),
    markRead: (input) => server.markRead(input),
    toggleStar: (input) => server.toggleStar(input),
    archiveThread: (input) => server.archiveThread(input),
    restoreThread: (input) => server.restoreThread(input),
    snoozeThread: (input) => server.snoozeThread(input),
    escalateThread: (input) => server.escalateThread(input),
    sendReply: (input, { idempotencyKey }) =>
      server.sendReply({ ...input, key: idempotencyKey }),
  })),
);

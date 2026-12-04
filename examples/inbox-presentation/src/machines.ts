import { Effect, Layer, Predicate, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "flow-state";
import { layerIndexedDb, layerMemory } from "flow-state/persistence";
import { SupportApi, SupportLive } from "./services.ts";

export const FilterKind = Schema.Literals(["open", "starred", "snoozed", "archived", "all"]);
export type FilterKind = typeof FilterKind.Type;

export const MessageItem = Schema.Struct({
  id: Schema.String,
  author: Schema.String,
  role: Schema.Literals(["customer", "agent"]),
  body: Schema.String,
  at: Schema.String,
});

export type MessageItem = typeof MessageItem.Type;

export const ReplyDelivery = Schema.TaggedUnion({
  Idle: {},
  Sending: { body: Schema.String, retries: Schema.Number },
  Failed: {
    body: Schema.String,
    attemptId: Schema.String,
    reason: Schema.String,
    retries: Schema.Number,
  },
});

export type ReplyDelivery = typeof ReplyDelivery.Type;

export const ThreadItem = Schema.Struct({
  id: Schema.String,
  customer: Schema.String,
  email: Schema.String,
  company: Schema.String,
  subject: Schema.String,
  priority: Schema.Literals(["urgent", "high", "normal"]),
  unread: Schema.Boolean,
  starred: Schema.Boolean,
  archived: Schema.Boolean,
  escalated: Schema.Boolean,
  snoozedUntil: Schema.String,
  updatedAt: Schema.String,
  messages: Schema.Array(MessageItem),
  draft: Schema.String,
  replyDelivery: ReplyDelivery,
});

export type ThreadItem = typeof ThreadItem.Type;

const idleDelivery = ReplyDelivery.cases.Idle.make({});

export const INITIAL_THREADS: ReadonlyArray<ThreadItem> = [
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
    snoozedUntil: "",
    updatedAt: "14:18",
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
    draft: "",
    replyDelivery: idleDelivery,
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
    snoozedUntil: "",
    updatedAt: "13:52",
    messages: [
      {
        id: "m-4",
        author: "Jonas Weber",
        role: "customer",
        body: "Our updated DE-812944120 VAT ID was added to workspace billing settings, yet this month's PDF receipt regenerated without it.",
        at: "13:52",
      },
    ],
    draft: "",
    replyDelivery: idleDelivery,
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
    snoozedUntil: "",
    updatedAt: "12:30",
    messages: [
      {
        id: "m-5",
        author: "Priya Nair",
        role: "customer",
        body: "We're rotating our Okta signing certificate on Friday at 09:00 UTC. Should we upload the new XML metadata ahead of the cutover?",
        at: "12:30",
      },
    ],
    draft: "",
    replyDelivery: idleDelivery,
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
    snoozedUntil: "",
    updatedAt: "11:15",
    messages: [
      {
        id: "m-6",
        author: "Elena Rostova",
        role: "customer",
        body: "Quick question on how mid-cycle billing proration calculates when 18 seats are added two weeks before annual renewal.",
        at: "11:15",
      },
    ],
    draft: "",
    replyDelivery: idleDelivery,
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
    snoozedUntil: "",
    updatedAt: "10:08",
    messages: [
      {
        id: "m-7",
        author: "Marcus Vance",
        role: "customer",
        body: "Our EU webhook consumer briefly hit rate limits and queued ~4,000 events. Can we inspect retry backoff or pause replay for 10 minutes?",
        at: "10:08",
      },
    ],
    draft: "",
    replyDelivery: idleDelivery,
  },
];

export const sendReply = transaction({
  id: "SupportDesk/sendReply",
  input: { threadId: Schema.String, body: Schema.String },
  key: ["threadId"],
  concurrency: "reject",
  services: [SupportApi],
  commit: (input, { attempt }) =>
    SupportApi.use((api) => api.sendReply(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("ReplyNetworkError", (error) => Outcome.unknown(error)),
    ),
});

export const Menu = definition({
  id: "SupportDesk/Menu",
  states: ["CLOSED", "OPEN"],
  events: {
    Open: { threadId: Schema.String },
    Close: { threadId: Schema.String, reason: Schema.String },
    Snooze: { threadId: Schema.String, until: Schema.String },
    Escalate: { threadId: Schema.String },
  },
  memory: {
    openFor: Flow.initial(Schema.String, ""),
    lastReason: Flow.initial(Schema.String, ""),
    snoozed: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    escalated: Flow.initial(Schema.Array(Schema.String), []),
  },
});

export const MenuMachine = machine(Menu, ({ S }) => ({
  default: S.CLOSED,
  states: {
    CLOSED: {
      on: {
        Open: {
          target: S.OPEN,
          updateMemory: ({ event }) => ({ openFor: event.threadId, lastReason: "" }),
        },
      },
    },
    OPEN: {
      on: {
        Open: {
          updateMemory: ({ event }) => ({ openFor: event.threadId, lastReason: "" }),
        },
        Close: {
          target: S.CLOSED,
          guard: [({ event, memory }) => event.threadId === memory.openFor || deny("OtherRow")],
          updateMemory: ({ event }) => ({ openFor: "", lastReason: event.reason }),
        },
        Snooze: {
          target: S.CLOSED,
          guard: [({ event, memory }) => event.threadId === memory.openFor || deny("OtherRow")],
          updateMemory: ({ event, memory }) => ({
            openFor: "",
            lastReason: "item-press",
            snoozed: { ...memory.snoozed, [event.threadId]: event.until },
          }),
        },
        Escalate: {
          target: S.CLOSED,
          guard: [({ event, memory }) => event.threadId === memory.openFor || deny("OtherRow")],
          updateMemory: ({ event, memory }) => ({
            openFor: "",
            lastReason: "item-press",
            escalated: memory.escalated.includes(event.threadId)
              ? memory.escalated
              : [...memory.escalated, event.threadId],
          }),
        },
      },
    },
  },
}));

const unknownReason = (u: Flow.Unknown) =>
  u._tag === "Outcome" &&
  Predicate.hasProperty(u.error, "why") &&
  Predicate.isString(u.error.why)
    ? u.error.why
    : u._tag;

export const Inbox = definition({
  id: "SupportDesk/Inbox",
  persist: true,
  states: ["READY"],
  events: {
    QueryChanged: { query: Schema.String },
    FilterChanged: { filter: FilterKind },
    SelectThread: { threadId: Schema.String },
    ToggleStar: { threadId: Schema.String },
    Archive: { threadId: Schema.String },
    Restore: { threadId: Schema.String },
    DraftChanged: { threadId: Schema.String, body: Schema.String },
    SendReply: { threadId: Schema.String, body: Schema.String },
    RetryReply: { threadId: Schema.String },
    DiscardReply: { threadId: Schema.String },
  },
  internalEvents: {
    ReplySent: {
      threadId: Schema.String,
      replyId: Schema.String,
      body: Schema.String,
      sentAt: Schema.String,
    },
    ReplyNotSent: { threadId: Schema.String, why: Schema.String },
    ReplyUnsure: Flow.uncertain({
      threadId: Schema.String,
      attemptId: Schema.String,
      reason: Schema.String,
    }),
  },
  memory: {
    threads: Flow.initial(Schema.Array(ThreadItem), INITIAL_THREADS),
    selectedId: Flow.initial(Schema.String, "t-101"),
    query: Flow.initial(Schema.String, ""),
    filter: Flow.initial(FilterKind, "open"),
  },
  operations: ({ E }) => ({
    sendReply: sendReply.outcomes({
      success: E.ReplySent.from((done, { input }) => ({
        threadId: input.threadId,
        replyId: done.replyId,
        body: input.body,
        sentAt: done.sentAt,
      })),
      failure: {},
      notSent: E.ReplyNotSent.from((reason, { input }) => ({
        threadId: input.threadId,
        why: reason._tag,
      })),
      unknown: E.ReplyUnsure.from((u, { input, attempt }) => ({
        threadId: input.threadId,
        attemptId: attempt.id,
        reason: unknownReason(u),
      })),
    }),
  }),
});

const findThread = (threads: ReadonlyArray<ThreadItem>, threadId: string) =>
  threads.find((t) => t.id === threadId);

const mapThread = (
  threads: ReadonlyArray<ThreadItem>,
  threadId: string,
  update: (thread: ThreadItem) => ThreadItem,
) => threads.map((t) => (t.id === threadId ? update(t) : t));

export const matchesThreadFilter = (thread: ThreadItem, filter: FilterKind, query: string) => {
  const inFilter =
    filter === "all"
      ? true
      : filter === "archived"
        ? thread.archived
        : filter === "starred"
          ? !thread.archived && thread.starred
          : filter === "snoozed"
            ? !thread.archived && thread.snoozedUntil !== ""
            : !thread.archived;

  if (!inFilter) return false;

  const trimmed = query.trim().toLowerCase();

  if (trimmed === "") return true;

  return (
    thread.customer.toLowerCase().includes(trimmed) ||
    thread.company.toLowerCase().includes(trimmed) ||
    thread.subject.toLowerCase().includes(trimmed) ||
    thread.messages.some((m) => m.body.toLowerCase().includes(trimmed))
  );
};

const firstVisibleId = (threads: ReadonlyArray<ThreadItem>, filter: FilterKind, query: string) =>
  threads.find((t) => matchesThreadFilter(t, filter, query))?.id ?? "";

export const InboxMachine = machine(Inbox, ({ S, O }) => ({
  default: S.READY,
  on: {
    QueryChanged: {
      updateMemory: ({ event }) => ({ query: event.query }),
    },
    FilterChanged: {
      updateMemory: ({ memory, event }) => {
        const visible = memory.threads.filter((t) =>
          matchesThreadFilter(t, event.filter, memory.query),
        );
        const keepsSelection = visible.some((t) => t.id === memory.selectedId);

        return {
          filter: event.filter,
          selectedId: keepsSelection ? memory.selectedId : (visible[0]?.id ?? ""),
        };
      },
    },
    SelectThread: {
      guard: [({ memory, event }) => findThread(memory.threads, event.threadId) !== undefined || deny("UnknownThread")],
      updateMemory: ({ memory, event }) => ({
        selectedId: event.threadId,
        threads: mapThread(memory.threads, event.threadId, (t) => ({ ...t, unread: false })),
      }),
    },
    ToggleStar: {
      guard: [({ memory, event }) => findThread(memory.threads, event.threadId) !== undefined || deny("UnknownThread")],
      updateMemory: ({ memory, event }) => ({
        threads: mapThread(memory.threads, event.threadId, (t) => ({ ...t, starred: !t.starred })),
      }),
    },
    Archive: {
      guard: [
        ({ memory, event }) => {
          const thread = findThread(memory.threads, event.threadId);

          return (thread !== undefined && !thread.archived) || deny("AlreadyArchived");
        },
      ],
      updateMemory: ({ memory, event }) => {
        const nextThreads = mapThread(memory.threads, event.threadId, (t) => ({
          ...t,
          archived: true,
          snoozedUntil: "",
          unread: false,
        }));
        const nextVisible = nextThreads.filter((t) =>
          matchesThreadFilter(t, memory.filter, memory.query),
        );
        const stillVisible = nextVisible.some((t) => t.id === memory.selectedId);

        return {
          threads: nextThreads,
          selectedId: stillVisible
            ? memory.selectedId
            : firstVisibleId(nextThreads, memory.filter, memory.query),
        };
      },
    },
    Restore: {
      guard: [
        ({ memory, event }) => {
          const thread = findThread(memory.threads, event.threadId);

          return (thread !== undefined && thread.archived) || deny("NotArchived");
        },
      ],
      updateMemory: ({ memory, event }) => {
        const nextThreads = mapThread(memory.threads, event.threadId, (t) => ({
          ...t,
          archived: false,
        }));

        return {
          threads: nextThreads,
          selectedId: event.threadId,
        };
      },
    },
    DraftChanged: {
      guard: [({ memory, event }) => findThread(memory.threads, event.threadId) !== undefined || deny("UnknownThread")],
      updateMemory: ({ memory, event }) => ({
        threads: mapThread(memory.threads, event.threadId, (t) => ({ ...t, draft: event.body })),
      }),
    },
    SendReply: {
      guard: [
        ({ event }) => event.body.trim().length > 0 || deny("EmptyReply"),
        ({ memory, event }) => {
          const thread = findThread(memory.threads, event.threadId);

          return (
            (thread !== undefined && ReplyDelivery.guards.Idle(thread.replyDelivery)) ||
            deny("ReplyBusy")
          );
        },
      ],
      updateMemory: ({ memory, event }) => ({
        threads: mapThread(memory.threads, event.threadId, (t) => ({
          ...t,
          draft: "",
          unread: false,
          replyDelivery: ReplyDelivery.cases.Sending.make({
            body: event.body.trim(),
            retries: 0,
          }),
        })),
      }),
      actions: [
        O.sendReply.commit(({ event }) => ({
          threadId: event.threadId,
          body: event.body.trim(),
        })),
      ],
    },
    RetryReply: [
      {
        guard: [
          ({ memory, event }) => {
            const thread = findThread(memory.threads, event.threadId);

            return (
              (thread !== undefined && ReplyDelivery.guards.Failed(thread.replyDelivery)) ||
              deny("NoFailedReply")
            );
          },
          O.sendReply.retryable(({ event }) => ({ threadId: event.threadId }), { times: 3 }),
        ],
        updateMemory: ({ memory, event }) => ({
          threads: mapThread(memory.threads, event.threadId, (t) =>
            ReplyDelivery.guards.Failed(t.replyDelivery)
              ? {
                  ...t,
                  replyDelivery: ReplyDelivery.cases.Sending.make({
                    body: t.replyDelivery.body,
                    retries: t.replyDelivery.retries + 1,
                  }),
                }
              : t,
          ),
        }),
        actions: [O.sendReply.retry(({ event }) => ({ threadId: event.threadId }))],
      },
      {
        guard: [
          ({ memory, event }) => {
            const thread = findThread(memory.threads, event.threadId);

            return (
              (thread !== undefined && ReplyDelivery.guards.Failed(thread.replyDelivery)) ||
              deny("NoFailedReply")
            );
          },
        ],
        updateMemory: ({ memory, event }) => ({
          threads: mapThread(memory.threads, event.threadId, (t) =>
            ReplyDelivery.guards.Failed(t.replyDelivery)
              ? {
                  ...t,
                  draft: t.replyDelivery.body,
                  replyDelivery: idleDelivery,
                }
              : t,
          ),
        }),
        actions: [O.sendReply.cancel(({ event }) => ({ threadId: event.threadId }))],
      },
    ],
    DiscardReply: {
      guard: [
        ({ memory, event }) => {
          const thread = findThread(memory.threads, event.threadId);

          return (
            (thread !== undefined && ReplyDelivery.guards.Failed(thread.replyDelivery)) ||
            deny("NoFailedReply")
          );
        },
      ],
      updateMemory: ({ memory, event }) => ({
        threads: mapThread(memory.threads, event.threadId, (t) =>
          ReplyDelivery.guards.Failed(t.replyDelivery)
            ? {
                ...t,
                draft: t.replyDelivery.body,
                replyDelivery: idleDelivery,
              }
            : t,
        ),
      }),
      actions: [O.sendReply.cancel(({ event }) => ({ threadId: event.threadId }))],
    },
    ReplySent: {
      updateMemory: ({ memory, event }) => ({
        threads: mapThread(memory.threads, event.threadId, (t) => ({
          ...t,
          updatedAt: event.sentAt,
          replyDelivery: idleDelivery,
          messages: [
            ...t.messages,
            {
              id: event.replyId,
              author: "You (Support)",
              role: "agent",
              body: event.body,
              at: event.sentAt,
            },
          ],
        })),
      }),
    },
    ReplyNotSent: {
      updateMemory: ({ memory, event }) => ({
        threads: mapThread(memory.threads, event.threadId, (t) =>
          ReplyDelivery.guards.Sending(t.replyDelivery)
            ? {
                ...t,
                draft: t.replyDelivery.body,
                replyDelivery: idleDelivery,
              }
            : t,
        ),
      }),
    },
    ReplyUnsure: {
      updateMemory: ({ memory, event }) => ({
        threads: mapThread(memory.threads, event.threadId, (t) =>
          ReplyDelivery.guards.Sending(t.replyDelivery)
            ? {
                ...t,
                replyDelivery: ReplyDelivery.cases.Failed.make({
                  body: t.replyDelivery.body,
                  attemptId: event.attemptId,
                  reason: event.reason,
                  retries: t.replyDelivery.retries,
                }),
              }
            : t,
        ),
      }),
    },
  },
}));

export const withMenuTriage = (
  threads: ReadonlyArray<ThreadItem>,
  snoozed: Readonly<Record<string, string>>,
  escalated: ReadonlyArray<string>,
): ReadonlyArray<ThreadItem> =>
  threads.map((t) => ({
    ...t,
    snoozedUntil: snoozed[t.id] ?? t.snoozedUntil,
    escalated: t.escalated || escalated.includes(t.id),
  }));

export const menuRef = actorRef(MenuMachine, "main");
export const inboxRef = actorRef(InboxMachine, "main");

export const supportApp = app({
  id: "support-desk",
  machines: {
    menu: MenuMachine,
    inbox: InboxMachine,
  },
});

const browserStore = Predicate.hasProperty(globalThis, "indexedDB")
  ? layerIndexedDb({ database: "flow-state-support-inbox-v3" })
  : layerMemory();

export const liveSetup = runtimeSetup({
  app: supportApp,
  services: Layer.merge(SupportLive, browserStore),
  scope: "support-desk",
  persistence: { captureMs: 0 },
});

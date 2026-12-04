import { Effect, Layer, Option, Predicate, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  deny,
  domain,
  Flow,
  machine,
  Outcome,
  read,
  resource,
  runtimeSetup,
  transaction,
  write,
} from "flow-state";
import { layerIndexedDb, layerMemory } from "flow-state/persistence";
import {
  ReplyReceipt,
  SupportApi,
  SupportLive,
  Thread,
  type ThreadRecord,
} from "./services.ts";

export const FilterKind = Schema.Literals(["open", "starred", "snoozed", "archived", "all"]);
export type FilterKind = typeof FilterKind.Type;

export const listThreads = resource({
  id: "SupportDesk/listThreads",
  input: {},
  output: Schema.Array(Thread.Record),
  key: [],
  services: [SupportApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: () => SupportApi.use((api) => api.listThreads()),
});

export const getThread = resource({
  id: "SupportDesk/getThread",
  input: { id: Schema.String },
  output: Thread.Record,
  key: ["id"],
  services: [SupportApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => SupportApi.use((api) => api.getThread(input)),
});

export const markRead = transaction({
  id: "SupportDesk/markRead",
  input: { threadId: Schema.String },
  output: Thread.Record,
  key: ["threadId"],
  concurrency: "latest",
  services: [SupportApi],
  commit: (input) =>
    SupportApi.use((api) => api.markRead(input)).pipe(
      Effect.catchTag("ReplyNetworkError", (error) => Outcome.unknown(error)),
    ),
});

export const toggleStar = transaction({
  id: "SupportDesk/toggleStar",
  input: { threadId: Schema.String },
  output: Thread.Record,
  key: ["threadId"],
  concurrency: "serialize",
  services: [SupportApi],
  commit: (input) =>
    SupportApi.use((api) => api.toggleStar(input)).pipe(
      Effect.catchTag("ReplyNetworkError", (error) => Outcome.unknown(error)),
    ),
});

export const archiveThread = transaction({
  id: "SupportDesk/archiveThread",
  input: { threadId: Schema.String },
  output: Thread.Record,
  key: ["threadId"],
  concurrency: "latest",
  services: [SupportApi],
  commit: (input) =>
    SupportApi.use((api) => api.archiveThread(input)).pipe(
      Effect.catchTag("ReplyNetworkError", (error) => Outcome.unknown(error)),
    ),
});

export const restoreThread = transaction({
  id: "SupportDesk/restoreThread",
  input: { threadId: Schema.String },
  output: Thread.Record,
  key: ["threadId"],
  concurrency: "latest",
  services: [SupportApi],
  commit: (input) =>
    SupportApi.use((api) => api.restoreThread(input)).pipe(
      Effect.catchTag("ReplyNetworkError", (error) => Outcome.unknown(error)),
    ),
});

export const snoozeThread = transaction({
  id: "SupportDesk/snoozeThread",
  input: { threadId: Schema.String, until: Schema.String },
  output: Thread.Record,
  key: ["threadId"],
  concurrency: "latest",
  services: [SupportApi],
  commit: (input) =>
    SupportApi.use((api) => api.snoozeThread(input)).pipe(
      Effect.catchTag("ReplyNetworkError", (error) => Outcome.unknown(error)),
    ),
});

export const escalateThread = transaction({
  id: "SupportDesk/escalateThread",
  input: { threadId: Schema.String },
  output: Thread.Record,
  key: ["threadId"],
  concurrency: "latest",
  services: [SupportApi],
  commit: (input) =>
    SupportApi.use((api) => api.escalateThread(input)).pipe(
      Effect.catchTag("ReplyNetworkError", (error) => Outcome.unknown(error)),
    ),
});

export const sendReply = transaction({
  id: "SupportDesk/sendReply",
  input: { threadId: Schema.String, body: Schema.String },
  output: ReplyReceipt,
  key: ["threadId"],
  concurrency: "reject",
  services: [SupportApi],
  commit: (input, { attempt }) =>
    SupportApi.use((api) => api.sendReply(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("ReplyNetworkError", (error) => Outcome.unknown(error)),
    ),
});

export const threadOrder = Thread.order((t, { desc, asc }) => [desc(t.updatedAt), asc(t.id)]);

export const SupportDesk = domain("SupportDesk", {
  threads: read(listThreads)
    .list(Thread, ({ output }) => output)
    .orderBy(threadOrder),
  thread: read(getThread)
    .one(Thread)
    .byKey(({ input }) => ({ id: input.id }))
    .gone("ThreadGone"),
  markRead: write(markRead)
    .one(Thread)
    .predicts(({ input }) => Thread.patch({ id: input.threadId }, { unread: false })),
  toggleStar: write(toggleStar)
    .one(Thread)
    .predicts(({ input }) =>
      Thread.patch({ id: input.threadId }, { starred: (beneath) => !beneath.starred }),
    ),
  archive: write(archiveThread)
    .one(Thread)
    .predicts(({ input }) =>
      Thread.patch(
        { id: input.threadId },
        { archived: true, snoozedUntil: null, unread: false },
      ),
    ),
  restore: write(restoreThread)
    .one(Thread)
    .predicts(({ input }) => Thread.patch({ id: input.threadId }, { archived: false })),
  snooze: write(snoozeThread)
    .one(Thread)
    .predicts(({ input }) => Thread.patch({ id: input.threadId }, { snoozedUntil: input.until })),
  escalate: write(escalateThread)
    .one(Thread)
    .predicts(({ input }) => Thread.patch({ id: input.threadId }, { escalated: true })),
});

export type ThreadView = NonNullable<ReturnType<typeof SupportDesk.threads.get>>["pages"][number][number];

export const matchesThreadFilter = (
  thread: Pick<
    ThreadRecord,
    "archived" | "starred" | "snoozedUntil" | "customer" | "company" | "subject" | "messages"
  >,
  filter: FilterKind,
  query: string,
) => {
  const inFilter =
    filter === "all"
      ? true
      : filter === "archived"
        ? thread.archived
        : filter === "starred"
          ? !thread.archived && thread.starred
          : filter === "snoozed"
            ? !thread.archived && thread.snoozedUntil !== null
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

export const Inbox = definition({
  id: "SupportDesk/Inbox",
  persist: true,
  states: ["SHOWN"],
  events: {
    QueryChanged: { query: Schema.String },
    FilterChanged: { filter: FilterKind },
    SelectThread: { threadId: Schema.String },
    ToggleStar: { threadId: Schema.String },
    Archive: { threadId: Schema.String },
    Restore: { threadId: Schema.String },
  },
  memory: {
    selected: Flow.initial(Schema.Option(Schema.String), Option.some("t-101")),
    query: Flow.initial(Schema.String, ""),
    filter: Flow.initial(FilterKind, "open"),
  },
  operations: () => ({
    Desk: SupportDesk.outcomes({
      markRead: { success: Flow.ignore, failure: { ThreadGone: Flow.ignore }, unknown: Flow.ignore },
      toggleStar: { success: Flow.ignore, failure: { ThreadGone: Flow.ignore }, unknown: Flow.ignore },
      archive: { success: Flow.ignore, failure: { ThreadGone: Flow.ignore }, unknown: Flow.ignore },
      restore: { success: Flow.ignore, failure: { ThreadGone: Flow.ignore }, unknown: Flow.ignore },
    }),
  }),
});

export const InboxMachine = machine(Inbox, ({ S, O }) => ({
  default: S.SHOWN,
  states: {
    SHOWN: {
      activities: [O.Desk.threads.subscribe(() => ({}))],
      on: {
        QueryChanged: {
          updateMemory: ({ event }) => ({ query: event.query }),
        },
        FilterChanged: {
          updateMemory: ({ event }) => ({ filter: event.filter }),
        },
        SelectThread: {
          updateMemory: ({ event }) => ({ selected: Option.some(event.threadId) }),
          actions: [O.Desk.markRead.commit(({ event }) => ({ threadId: event.threadId }))],
        },
        ToggleStar: {
          actions: [O.Desk.toggleStar.commit(({ event }) => ({ threadId: event.threadId }))],
        },
        Archive: {
          updateMemory: ({ memory, event }) => ({
            selected: Option.filter(memory.selected, (id) => id !== event.threadId),
          }),
          actions: [O.Desk.archive.commit(({ event }) => ({ threadId: event.threadId }))],
        },
        Restore: {
          updateMemory: ({ event }) => ({ selected: Option.some(event.threadId) }),
          actions: [O.Desk.restore.commit(({ event }) => ({ threadId: event.threadId }))],
        },
      },
    },
  },
})).rules(({ E, turn }) => ({
  turns: {
    SelectSetsSelected: turn({
      on: E.SelectThread,
      check: ({ after, event }) => Option.contains(after.memory.selected, event.threadId),
    }),
    ArchiveDropsSelectedIfTarget: turn({
      on: E.Archive,
      check: ({ before, after, event }) =>
        Option.contains(before.memory.selected, event.threadId)
          ? Option.isNone(after.memory.selected)
          : Option.isSome(after.memory.selected) === Option.isSome(before.memory.selected),
    }),
    RestoreSelectsThread: turn({
      on: E.Restore,
      check: ({ after, event }) => Option.contains(after.memory.selected, event.threadId),
    }),
  },
}));

const unknownReason = (u: Flow.Unknown) =>
  u._tag === "Outcome" &&
  Predicate.hasProperty(u.error, "why") &&
  Predicate.isString(u.error.why)
    ? u.error.why
    : u._tag;

export const ReplyComposer = definition({
  id: "SupportDesk/ReplyComposer",
  persist: true,
  states: [{ OPEN: ["IDLE", "SENDING", "UNCERTAIN"] }, "GONE"],
  events: {
    DraftChanged: { body: Schema.String },
    SendReply: {},
    RetryReply: {},
    DiscardReply: {},
  },
  internalEvents: {
    ReplySent: { replyId: Schema.String, sentAt: Schema.String },
    ReplyRefused: { reason: Schema.String },
    ReplyUnsure: Flow.uncertain({ attemptId: Schema.String, reason: Schema.String }),
    ThreadRemoved: {},
  },
  emits: {
    Notice: { kind: Schema.Literals(["sent", "refused", "uncertain"]), text: Schema.String },
  },
  memory: {
    threadId: Flow.input(Schema.String),
    draft: Flow.initial(Schema.String, ""),
    pendingBody: Flow.initial(Schema.Option(Schema.String), Option.none()),
    failureReason: Flow.initial(Schema.Option(Schema.String), Option.none()),
  },
  operations: ({ E }) => ({
    Desk: SupportDesk.outcomes({
      thread: {
        value: Flow.ignore,
        failure: { ThreadGone: E.ThreadRemoved, ReplyNetworkError: Flow.ignore },
      },
    }),
    sendReply: sendReply.outcomes({
      success: E.ReplySent.from((done) => ({ replyId: done.replyId, sentAt: done.sentAt })),
      failure: {
        ReplyRejected: E.ReplyRefused.from((err) => ({ reason: err.why })),
        ThreadGone: E.ThreadRemoved.from(() => ({})),
      },
      notSent: E.ReplyRefused.from((reason) => ({ reason: reason._tag })),
      unknown: E.ReplyUnsure.from((u, { attempt }) => ({
        attemptId: attempt.id,
        reason: unknownReason(u),
      })),
    }),
  }),
});

export const ReplyComposerMachine = machine(ReplyComposer, ({ S, O, emits }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      default: S.OPEN.IDLE,
      activities: [O.Desk.thread.subscribe(({ memory }) => ({ id: memory.threadId }))],
      on: {
        ThreadRemoved: {
          target: S.GONE,
          actions: [O.sendReply.cancel(({ memory }) => ({ threadId: memory.threadId }))],
          updateMemory: ({ memory }) => ({
            draft: Option.getOrElse(memory.pendingBody, () => memory.draft),
            pendingBody: Option.none(),
            failureReason: Option.none(),
          }),
        },
      },
      states: {
        IDLE: {
          on: {
            DraftChanged: {
              updateMemory: ({ event }) => ({
                draft: event.body,
                failureReason: Option.none(),
              }),
            },
            SendReply: {
              guard: [({ memory }) => memory.draft.trim().length > 0 || deny("EmptyReply")],
              target: S.OPEN.SENDING,
              updateMemory: ({ memory }) => ({
                draft: "",
                pendingBody: Option.some(memory.draft.trim()),
                failureReason: Option.none(),
              }),
              actions: [
                O.sendReply.commit(({ memory }) => ({
                  threadId: memory.threadId,
                  body: Option.getOrElse(memory.pendingBody, () => ""),
                })),
              ],
            },
          },
        },
        SENDING: {
          on: {
            ReplySent: {
              target: S.OPEN.IDLE,
              updateMemory: () => ({ pendingBody: Option.none(), failureReason: Option.none() }),
              actions: [O.Desk.thread.refetch],
              emit: [emits.Notice.from(() => ({ kind: "sent", text: "Reply sent" }))],
            },
            ReplyRefused: {
              target: S.OPEN.IDLE,
              updateMemory: ({ memory, event }) => ({
                draft: Option.getOrElse(memory.pendingBody, () => ""),
                pendingBody: Option.none(),
                failureReason: Option.some(event.reason),
              }),
              emit: [emits.Notice.from(({ event }) => ({ kind: "refused", text: event.reason }))],
            },
            ReplyUnsure: {
              target: S.OPEN.UNCERTAIN,
              updateMemory: ({ event }) => ({ failureReason: Option.some(event.reason) }),
              emit: [emits.Notice.from(({ event }) => ({ kind: "uncertain", text: event.reason }))],
            },
          },
        },
        UNCERTAIN: {
          on: {
            RetryReply: [
              {
                guard: [
                  O.sendReply.retryable(({ memory }) => ({ threadId: memory.threadId }), {
                    times: 3,
                  }),
                ],
                target: S.OPEN.SENDING,
                updateMemory: () => ({ failureReason: Option.none() }),
                actions: [O.sendReply.retry(({ memory }) => ({ threadId: memory.threadId }))],
              },
              {
                target: S.OPEN.IDLE,
                updateMemory: ({ memory }) => ({
                  draft: Option.getOrElse(memory.pendingBody, () => ""),
                  pendingBody: Option.none(),
                  failureReason: Option.some("Retry limit reached — draft restored"),
                }),
                actions: [O.sendReply.cancel(({ memory }) => ({ threadId: memory.threadId }))],
              },
            ],
            DiscardReply: {
              target: S.OPEN.IDLE,
              updateMemory: ({ memory }) => ({
                draft: Option.getOrElse(memory.pendingBody, () => ""),
                pendingBody: Option.none(),
                failureReason: Option.none(),
              }),
              actions: [O.sendReply.cancel(({ memory }) => ({ threadId: memory.threadId }))],
            },
          },
        },
      },
    },
    GONE: {
      on: {
        ReplySent: {},
        ReplyRefused: {},
        ReplyUnsure: {},
        ThreadRemoved: {},
      },
    },
  },
})).rules(({ S, E, turn }) => ({
  invariants: {
    PendingOnlyWhileSendingOrUncertain: ({ state, memory }) =>
      state === "OPEN.SENDING" || state === "OPEN.UNCERTAIN"
        ? Option.isSome(memory.pendingBody)
        : Option.isNone(memory.pendingBody),
    DraftEmptyWhileSendingOrUncertain: ({ state, memory }) =>
      state === "OPEN.SENDING" || state === "OPEN.UNCERTAIN" ? memory.draft === "" : true,
    UncertainHasReason: {
      in: S.OPEN.UNCERTAIN,
      check: ({ memory }) => Option.isSome(memory.failureReason),
    },
    SendingHasNoFailureReason: {
      in: S.OPEN.SENDING,
      check: ({ memory }) => Option.isNone(memory.failureReason),
    },
  },
  turns: {
    SendStagesPendingBeforeClearingDraft: turn({
      on: E.SendReply,
      check: ({ before, after }) =>
        after.state === "OPEN.SENDING" &&
        after.memory.draft === "" &&
        Option.contains(after.memory.pendingBody, before.memory.draft.trim()),
    }),
    DiscardRestoresDraft: turn({
      on: E.DiscardReply,
      check: ({ before, after }) =>
        after.state === "OPEN.IDLE" &&
        Option.isNone(after.memory.pendingBody) &&
        Option.match(before.memory.pendingBody, {
          onNone: () => true,
          onSome: (body) => after.memory.draft === body,
        }),
    }),
    ThreadRemovedEndsInGone: turn({
      on: E.ThreadRemoved,
      check: ({ after }) => after.state === "GONE" && Option.isNone(after.memory.pendingBody),
    }),
  },
  terminals: [S.GONE],
}));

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
    openFor: Flow.initial(Schema.Option(Schema.String), Option.none()),
  },
  operations: () => ({
    Desk: SupportDesk.outcomes({
      snooze: { success: Flow.ignore, failure: { ThreadGone: Flow.ignore }, unknown: Flow.ignore },
      escalate: { success: Flow.ignore, failure: { ThreadGone: Flow.ignore }, unknown: Flow.ignore },
    }),
  }),
});

export const MenuMachine = machine(Menu, ({ S, O }) => ({
  default: S.CLOSED,
  states: {
    CLOSED: {
      on: {
        Open: {
          target: S.OPEN,
          updateMemory: ({ event }) => ({ openFor: Option.some(event.threadId) }),
        },
      },
    },
    OPEN: {
      on: {
        Open: {
          updateMemory: ({ event }) => ({ openFor: Option.some(event.threadId) }),
        },
        Close: {
          target: S.CLOSED,
          guard: [({ event, memory }) => Option.contains(memory.openFor, event.threadId) || deny("OtherRow")],
          updateMemory: () => ({ openFor: Option.none() }),
        },
        Snooze: {
          target: S.CLOSED,
          guard: [
            ({ event, memory }) =>
              Option.contains(memory.openFor, event.threadId) || deny("OtherRow"),
            ({ event }) => event.until.trim().length > 0 || deny("EmptyUntil"),
          ],
          actions: [
            O.Desk.snooze.commit(({ event }) => ({
              threadId: event.threadId,
              until: event.until,
            })),
          ],
          updateMemory: () => ({ openFor: Option.none() }),
        },
        Escalate: {
          target: S.CLOSED,
          guard: [
            ({ event, memory }) =>
              Option.contains(memory.openFor, event.threadId) || deny("OtherRow"),
          ],
          actions: [
            O.Desk.escalate.commit(({ event }) => ({
              threadId: event.threadId,
            })),
          ],
          updateMemory: () => ({ openFor: Option.none() }),
        },
      },
    },
  },
})).rules(({ E, turn }) => ({
  invariants: {
    OpenHasTarget: ({ state, memory }) =>
      state === "OPEN" ? Option.isSome(memory.openFor) : Option.isNone(memory.openFor),
  },
  turns: {
    SnoozeClosesMenu: turn({
      on: E.Snooze,
      check: ({ after }) => after.state === "CLOSED" && Option.isNone(after.memory.openFor),
    }),
    EscalateClosesMenu: turn({
      on: E.Escalate,
      check: ({ after }) => after.state === "CLOSED" && Option.isNone(after.memory.openFor),
    }),
  },
}));

export const menuRef = actorRef(MenuMachine, "main");
export const inboxRef = actorRef(InboxMachine, "main");
export const composerOf = (threadId: string) => actorRef(ReplyComposerMachine, { threadId });

export const supportApp = app({
  id: "support-desk",
  machines: {
    menu: MenuMachine,
    inbox: InboxMachine,
    composer: ReplyComposerMachine,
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

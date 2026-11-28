import { Effect, Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import {
  actorRef,
  app,
  definition,
  domain,
  eq,
  Flow,
  listen,
  machine,
  Outcome,
  read,
  resource,
  runtimeSetup,
  transaction,
  write,
} from "../../../src/index.ts";
import { ChatLive } from "../adapters/chat.ts";
import { UploadsLive } from "../adapters/uploads.ts";
import { chatApp, me } from "../app.ts";
import { Account } from "../machines/account.ts";
import { ChatStreamsLive, chatMessagesStream } from "../streams/adapters.ts";
import {
  ChatMessage,
  HistoryAt,
  HistoryPage,
  messageOrder,
  ThreadMessagesApi,
  ThreadSummary,
} from "./messages.ts";
import { MessagesLive } from "./messages-adapter.ts";

/**
 * A thread's history, one page per cursor, newest first.
 */
export const historyPage = resource({
  id: "Chat/historyPage",
  input: HistoryAt.fields,
  output: HistoryPage,
  key: ["thread", "before"],
  services: [ThreadMessagesApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => ThreadMessagesApi.use((api) => api.page(input)),
});

/**
 * One message, read when a reply quotes it.
 */
export const messageById = resource({
  id: "Chat/message",
  input: { id: Schema.String },
  output: ChatMessage.Record,
  key: ["id"],
  services: [ThreadMessagesApi],
  staleTime: "1 minute",
  gcTime: "5 minutes",
  lookup: (input) => ThreadMessagesApi.use((api) => api.message(input)),
});

/**
 * The account's threads, ranked by the server.
 */
export const inbox = resource({
  id: "Chat/inbox",
  input: { account: Schema.String },
  output: Schema.Array(ThreadSummary.Record),
  key: ["account"],
  services: [ThreadMessagesApi],
  staleTime: "10 seconds",
  gcTime: "1 minute",
  lookup: (input) => ThreadMessagesApi.use((api) => api.inbox(input)),
});

/**
 * Edits a message's text; a newer edit of the same message replaces one still queued. The server
 * refuses an edit sent over a version it has passed. A lost answer is unknown.
 */
export const editMessage = transaction({
  id: "Chat/editMessage",
  input: { thread: Schema.String, messageId: Schema.String, text: Schema.String },
  output: ChatMessage.Record,
  key: ["thread", "messageId"],
  concurrency: "latest",
  guarded: true,
  services: [ThreadMessagesApi],
  commit: (input, { attempt, basedOn }) =>
    ThreadMessagesApi.use((api) =>
      api.edit(input, { idempotencyKey: attempt.id, ifMatch: basedOn }),
    ).pipe(Effect.catchTag("NoResponse", (e) => Outcome.unknown(e))),
});

/**
 * Marks a thread read; its marks go one at a time. A lost answer is unknown.
 */
export const markRead = transaction({
  id: "Chat/markRead",
  input: { thread: Schema.String },
  output: ThreadSummary.Record,
  key: ["thread"],
  concurrency: "serialize",
  services: [ThreadMessagesApi],
  commit: (input) =>
    ThreadMessagesApi.use((api) => api.markRead(input)).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

/**
 * What chat's message operations mean for shared data: history pages oldest first, one message
 * (gone once deleted), the ranked inbox, an edit predicted on the message, a read mark predicted on
 * the thread's summary, and the thread's pushed messages applied to the messages they name.
 */
export const ChatMessages = domain("Chat", {
  history: read(historyPage)
    .list(ChatMessage, ({ output }) => output.messages)
    .where(({ record, input }) => eq(record.thread, input.thread))
    .orderBy(messageOrder)
    .pagedBy("before", ({ output }) => output.before),
  message: read(messageById)
    .one(ChatMessage)
    .byKey(({ input }) => ({ id: input.id }))
    .gone("Gone"),
  inbox: read(inbox)
    .list(ThreadSummary, ({ output }) => output)
    .ignoring(["account"])
    .unaffectedBy(["unread"]),
  editMessage: write(editMessage)
    .one(ChatMessage)
    .predicts(({ input }) => ChatMessage.patch({ id: input.messageId }, { text: input.text })),
  markRead: write(markRead)
    .one(ThreadSummary)
    .predicts(({ input }) => ThreadSummary.patch({ thread: input.thread }, { unread: 0 })),
  pushed: listen(chatMessagesStream)
    .as([ChatMessage], (frame) =>
      ChatMessage.delta(
        { id: frame.id },
        { author: frame.author, text: frame.text, version: frame.seq },
      ),
    )
    .covers(({ record, input }) => eq(record.thread, input.thread)),
});

/**
 * The messages view of one thread: its history page by page, the pushed messages kept in it, a
 * quoted message read, the thread marked read on open, and an edit.
 */
export const MessageList = definition({
  id: "Chat/MessageList",
  states: ["OPEN"],
  events: {
    Open: {},
    Older: {},
    Quote: { messageId: Schema.String },
    Edit: { messageId: Schema.String, text: Schema.String },
    RetryEdit: { messageId: Schema.String },
    LeaveEdit: { messageId: Schema.String },
  },
  internalEvents: {
    Quoted: { text: Schema.String },
    QuoteGone: {},
    Edited: { messageId: Schema.String },
    EditStale: { messageId: Schema.String },
    EditUnsure: Flow.uncertain({ messageId: Schema.String }),
    Read: {},
  },
  memory: {
    thread: Flow.input(Schema.String),
    quote: Flow.initial(Schema.String, ""),
    notice: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    Chat: ChatMessages.outcomes({
      message: {
        value: E.Quoted.from((m) => ({ text: m.text })),
        failure: { Gone: E.QuoteGone, NoResponse: Flow.ignore },
      },
      editMessage: {
        success: E.Edited.from((m) => ({ messageId: m.id })),
        failure: { Stale: E.EditStale.from((_, { input }) => ({ messageId: input.messageId })) },
        unknown: E.EditUnsure.from((_, { input }) => ({ messageId: input.messageId })),
      },
      markRead: { success: E.Read, failure: {}, unknown: Flow.ignore },
    }),
  }),
  context: { who: Flow.context(Account.M.who) },
});

/**
 * The view: while open it reads the newest history page and keeps the pushed messages; older pages
 * load on demand; opening marks the thread read; an unsure edit can be tried again or left.
 */
export const MessageListMachine = machine(MessageList, ({ S, O }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      activities: [
        O.Chat.history.subscribe(({ memory }) => ({ thread: memory.thread, before: null })),
        O.Chat.pushed.subscribe(({ memory }) => ({ thread: memory.thread })),
      ],
    },
  },
  on: {
    // Opening a thread marks it read: a machine body has no entry actions, so the view sends Open.
    Open: { actions: [O.Chat.markRead.commit(({ memory }) => ({ thread: memory.thread }))] },
    Older: { actions: [O.Chat.history.more(({ memory }) => ({ thread: memory.thread }))] },
    Quote: { actions: [O.Chat.message.lookup(({ event }) => ({ id: event.messageId }))] },
    Edit: {
      actions: [
        O.Chat.editMessage.commit(({ memory, event }) => ({
          thread: memory.thread,
          messageId: event.messageId,
          text: event.text,
        })),
      ],
    },
    RetryEdit: {
      actions: [
        O.Chat.editMessage.retry(({ memory, event }) => ({
          thread: memory.thread,
          messageId: event.messageId,
        })),
      ],
    },
    LeaveEdit: {
      actions: [
        O.Chat.editMessage.cancel(({ memory, event }) => ({
          thread: memory.thread,
          messageId: event.messageId,
        })),
      ],
    },
    Quoted: { updateMemory: ({ event }) => ({ quote: event.text }) },
    QuoteGone: { updateMemory: () => ({ notice: "that message was deleted" }) },
    Edited: { updateMemory: ({ event }) => ({ notice: `${event.messageId} edited` }) },
    // A refused edit reads the message again, so the view shows what the server holds now.
    EditStale: {
      updateMemory: ({ event }) => ({ notice: `${event.messageId} changed meanwhile` }),
      actions: [O.Chat.message.lookup(({ event }) => ({ id: event.messageId }))],
    },
    EditUnsure: { updateMemory: ({ event }) => ({ notice: `not sure ${event.messageId} saved` }) },
  },
}));

/**
 * The account's inbox: its threads ranked by the server.
 */
export const Inbox = definition({
  id: "Chat/Inbox",
  states: ["SHOWN"],
  events: { Refresh: {} },
  memory: { account: Flow.input(Schema.String) },
  operations: () => ({ Chat: ChatMessages }),
  context: { who: Flow.context(Account.M.who) },
});

/**
 * The inbox view: while shown it reads the ranked inbox.
 */
export const InboxMachine = machine(Inbox, ({ S, O }) => ({
  default: S.SHOWN,
  states: {
    SHOWN: {
      activities: [O.Chat.inbox.subscribe(({ memory }) => ({ account: memory.account }))],
      on: { Refresh: { actions: [O.Chat.inbox.refetch] } },
    },
  },
}));

/**
 * The messages view of a thread.
 */
export const messagesOf = (thread: string) => actorRef(MessageListMachine, { thread });

/**
 * The inbox of this device's account.
 */
export const myInbox = actorRef(InboxMachine, { account: "me" });

/**
 * Chat with its messages as a domain: each thread's messages view and the inbox read it.
 */
export const chatMessagesApp = app({
  id: "chat",
  machines: {
    ...chatApp.machines,
    messageLists: { machine: MessageListMachine, context: { who: me } },
    inboxes: { machine: InboxMachine, context: { who: me } },
  },
});

/**
 * Chat's real setup with the messages domain: the chat services over HTTP and its streams,
 * persisted, each capture written at once.
 */
export const chatMessagesSetup = runtimeSetup({
  app: chatMessagesApp,
  services: Layer.mergeAll(
    ChatLive("https://chat.example"),
    MessagesLive("https://chat.example"),
    UploadsLive("https://uploads.chat.example"),
    ChatStreamsLive,
    layerIndexedDb(),
  ),
  scope: "chat",
  persistence: { captureMs: 0 },
});

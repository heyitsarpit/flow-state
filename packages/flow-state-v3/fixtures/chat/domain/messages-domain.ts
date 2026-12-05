import { Effect, Schema } from "effect";
import {
  domain,
  eq,
  listen,
  Outcome,
  read,
  resource,
  transaction,
  write,
} from "../../../src/index.ts";
import { deleteMessage, send } from "../operations/writes.ts";
import { chatMessagesStream } from "../streams/adapters.ts";
import {
  ChatMessage,
  HistoryAt,
  HistoryPage,
  messageOrder,
  ThreadMessagesApi,
  ThreadSummary,
} from "./messages.ts";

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
 * (gone once deleted), the ranked inbox, a post that answers with its message and predicts nothing
 * (a pending post is the thread's own draft, shown apart), a delete confirmed as the message's
 * tombstone, an edit predicted on the message, a read mark predicted on the thread's summary, and
 * the thread's pushed messages applied to the messages they name.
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
  send: write(send).one(ChatMessage),
  deleteMessage: write(deleteMessage).confirms(({ input }) =>
    ChatMessage.delete({ id: input.messageId }),
  ),
  editMessage: write(editMessage)
    .one(ChatMessage)
    .predicts(({ input }) => ChatMessage.patch({ id: input.messageId }, { text: input.text })),
  markRead: write(markRead)
    .one(ThreadSummary)
    .predicts(({ input }) => ThreadSummary.patch({ thread: input.thread }, { unread: 0 })),
  pushed: listen(chatMessagesStream)
    .as([ChatMessage], (frame) => {
      // A pushed message that names none is malformed: its whole batch is refused.
      if (frame.id === "") throw new Error("a pushed message names no message");

      return ChatMessage.delta(
        { id: frame.id },
        { author: frame.author, text: frame.text, version: frame.seq },
      );
    })
    .covers(({ record, input }) => eq(record.thread, input.thread)),
});

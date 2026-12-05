import { Context, type Effect, type Option, Schema } from "effect";
import { entity } from "../../../src/index.ts";
import type { Gone, NoResponse, Removed } from "../services.ts";

/**
 * A message as the chat service keeps it: its thread, author, text, when it was sent, the version
 * the thread's sequence gave its last change, and the client id it was posted under (empty for one
 * posted elsewhere), which names the sender's pending draft.
 */
export const ChatMessage = entity({
  id: "Chat/Message",
  fields: {
    id: Schema.String,
    thread: Schema.String,
    author: Schema.String,
    text: Schema.String,
    sentAt: Schema.Number,
    version: Schema.Number,
    clientId: Schema.String,
  },
  primaryKey: "id",
  version: "version",
});

/**
 * A thread as the inbox lists it: its last text and how many messages are unread. The inbox keeps
 * no version.
 */
export const ThreadSummary = entity({
  id: "Chat/ThreadSummary",
  fields: { thread: Schema.String, lastText: Schema.String, unread: Schema.Number },
  primaryKey: "thread",
});

/**
 * A thread's messages oldest first: by when each was sent, then by id.
 */
export const messageOrder = ChatMessage.order((message, { asc }) => [
  asc(message.sentAt),
  asc(message.id),
]);

/**
 * One page of a thread's history and the cursor of the older page, none past the first message.
 */
export const HistoryPage = Schema.Struct({
  messages: Schema.Array(ChatMessage.Record),
  before: Schema.NullOr(Schema.String),
});

/**
 * Where a history page ends: a thread and the cursor the newer page gave, none for the newest.
 */
export const HistoryAt = Schema.Struct({
  thread: Schema.String,
  before: Schema.NullOr(Schema.String),
});

/**
 * The message changed since the version the edit was sent with.
 */
export class Stale extends Schema.TaggedError<Stale>()("Stale", { version: Schema.Number }) {}

/**
 * The chat service's message side: history pages, one message (`Gone` once deleted), the inbox
 * ranked by the server, a post answering with the message as kept, keyed by its idempotency key, a
 * delete (`Gone` once deleted), an edit carrying the version it expects, and a thread marked read.
 */
export class ThreadMessagesApi extends Context.Service<
  ThreadMessagesApi,
  {
    readonly page: (
      input: typeof HistoryAt.Type,
    ) => Effect.Effect<typeof HistoryPage.Type, NoResponse>;
    readonly message: (input: {
      readonly id: string;
    }) => Effect.Effect<typeof ChatMessage.Record.Type, Gone | NoResponse>;
    readonly inbox: (input: {
      readonly account: string;
    }) => Effect.Effect<ReadonlyArray<typeof ThreadSummary.Record.Type>, NoResponse>;
    readonly send: (
      input: { readonly thread: string; readonly clientId: string; readonly text: string },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<typeof ChatMessage.Record.Type, NoResponse>;
    readonly remove: (
      input: { readonly thread: string; readonly messageId: string },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<typeof Removed.Type, Gone | NoResponse>;
    readonly edit: (
      input: { readonly thread: string; readonly messageId: string; readonly text: string },
      options: { readonly idempotencyKey: string; readonly ifMatch: Option.Option<number> },
    ) => Effect.Effect<typeof ChatMessage.Record.Type, Stale | NoResponse>;
    readonly markRead: (input: {
      readonly thread: string;
    }) => Effect.Effect<typeof ThreadSummary.Record.Type, NoResponse>;
  }
>()("flow-state-v3/fixtures/chat/ThreadMessagesApi") {}

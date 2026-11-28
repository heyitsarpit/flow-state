import { Effect, Exit, Layer, Option, Schema } from "effect";
import { Fake } from "../../../src/host/testing/index.ts";
import { Gone, NoResponse } from "../services.ts";
import {
  ChatMessage,
  HistoryAt,
  HistoryPage,
  Stale,
  ThreadMessagesApi,
  ThreadSummary,
} from "./messages.ts";

const MessagesTruth = Schema.Struct({
  messages: Schema.Record(Schema.String, ChatMessage.Record),
  summaries: Schema.Record(Schema.String, ThreadSummary.Record),
  seq: Schema.Number,
});

type MessagesTruth = typeof MessagesTruth.Type;

const PAGE = 20;

// A thread's messages newest first, as the history pages are cut from them; each page holds its
// messages oldest first, the history's order.
const newestFirst = (truth: MessagesTruth, thread: string) =>
  Object.values(truth.messages)
    .filter((m) => m.thread === thread)
    .toSorted((a, b) => b.sentAt - a.sentAt || Number(b.id > a.id) - Number(b.id < a.id));

// The truth after one change to a message: the sequence moves on and the message takes it.
const changed = (truth: MessagesTruth, message: typeof ChatMessage.Record.Type) => ({
  ...truth,
  seq: truth.seq + 1,
  messages: { ...truth.messages, [message.id]: { ...message, version: truth.seq + 1 } },
});

/**
 * The chat server's message side: every message with its version, each thread's summary, and the
 * sequence the versions come from. Another member's post, edit or delete is a control.
 */
export const Messages = Fake.server("Messages", {
  truth: MessagesTruth,
  initial: { messages: {}, summaries: {}, seq: 0 },
  endpoints: {
    page: Fake.call({
      request: HistoryAt.fields,
      success: HistoryPage,
      failure: Schema.Never,
      handle: (truth: MessagesTruth, { thread, before }) => {
        const all = newestFirst(truth, thread);
        const from = before === null ? 0 : Number(before);

        return {
          truth,
          exit: Exit.succeed({
            messages: all.slice(from, from + PAGE).toReversed(),
            before: from + PAGE < all.length ? String(from + PAGE) : null,
          }),
        };
      },
    }),
    message: Fake.call({
      request: { id: Schema.String },
      success: ChatMessage.Record,
      failure: Gone,
      handle: (truth: MessagesTruth, { id }) => {
        const message = truth.messages[id];

        return {
          truth,
          exit: message === undefined ? Exit.fail(new Gone()) : Exit.succeed(message),
        };
      },
    }),
    inbox: Fake.call({
      request: { account: Schema.String },
      success: Schema.Array(ThreadSummary.Record),
      failure: Schema.Never,
      handle: (truth: MessagesTruth) => ({
        truth,
        exit: Exit.succeed(Object.values(truth.summaries).toSorted((a, b) => b.unread - a.unread)),
      }),
    }),
    edit: Fake.call({
      idempotencyKey: "key",
      request: {
        thread: Schema.String,
        messageId: Schema.String,
        text: Schema.String,
        ifMatch: Schema.NullOr(Schema.Number),
        key: Schema.String,
      },
      success: ChatMessage.Record,
      failure: Stale,
      handle: (truth: MessagesTruth, { messageId, text, ifMatch }) => {
        const held = truth.messages[messageId];

        if (held === undefined || (ifMatch !== null && ifMatch !== held.version))
          return { truth, exit: Exit.fail(new Stale({ version: held?.version ?? truth.seq })) };

        const next = changed(truth, { ...held, text });

        return { truth: next, exit: Exit.succeed(next.messages[messageId] ?? held) };
      },
    }),
    markRead: Fake.call({
      request: { thread: Schema.String },
      success: ThreadSummary.Record,
      failure: Schema.Never,
      handle: (truth: MessagesTruth, { thread }) => {
        const summary = { ...(truth.summaries[thread] ?? { thread, lastText: "" }), unread: 0 };

        return {
          truth: { ...truth, summaries: { ...truth.summaries, [thread]: summary } },
          exit: Exit.succeed(summary),
        };
      },
    }),
  },
  controls: {
    post: Fake.control(
      { thread: Schema.String, id: Schema.String, author: Schema.String, text: Schema.String },
      (truth: MessagesTruth, { thread, id, author, text }) => {
        const next = changed(truth, {
          id,
          thread,
          author,
          text,
          sentAt: truth.seq + 1,
          version: 0,
        });

        const summary = truth.summaries[thread];

        return {
          ...next,
          summaries: {
            ...next.summaries,
            [thread]: { thread, lastText: text, unread: (summary?.unread ?? 0) + 1 },
          },
        };
      },
    ),
    editBy: Fake.control(
      { id: Schema.String, text: Schema.String },
      (truth: MessagesTruth, { id, text }) => {
        const held = truth.messages[id];

        return held === undefined ? truth : changed(truth, { ...held, text });
      },
    ),
    deleteBy: Fake.control({ id: Schema.String }, (truth: MessagesTruth, { id }) => ({
      ...truth,
      seq: truth.seq + 1,
      messages: Object.fromEntries(Object.entries(truth.messages).filter(([k]) => k !== id)),
    })),
  },
  lost: () => new NoResponse(),
});

/**
 * The messages port over its fake: an edit carries the version it expects, none for a message the
 * store has not seen.
 */
export const ThreadMessagesFake = Layer.effect(
  ThreadMessagesApi,
  Effect.map(Messages, (messages) =>
    ThreadMessagesApi.of({
      page: (input) => messages.page(input),
      message: (input) => messages.message(input),
      inbox: (input) => messages.inbox(input),
      edit: (input, { idempotencyKey, ifMatch }) =>
        messages.edit({ ...input, key: idempotencyKey, ifMatch: Option.getOrNull(ifMatch) }),
      markRead: (input) => messages.markRead(input),
    }),
  ),
);

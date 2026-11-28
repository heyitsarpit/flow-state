import { Effect, Exit, Layer, Option, Schema } from "effect";
import { Fake } from "../../../src/host/testing/index.ts";
import { Gone, NoResponse, Removed } from "../services.ts";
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
  // Each post's idempotency key and the message it made, so a post tried again is the same one.
  sent: Schema.Record(Schema.String, Schema.String),
  undoLinks: Schema.Boolean,
  pagesDown: Schema.Boolean,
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
 * The chat server's message side: every message with its version, each thread's summary, the
 * sequence the versions and post times come from, the messages each post key made, whether delete
 * answers carry a working undo link and whether the history store is down, so a page read dies.
 * Another member's post, edit or delete is a control; this device's user is `ada`.
 */
export const Messages = Fake.server("Messages", {
  truth: MessagesTruth,
  initial: { messages: {}, summaries: {}, seq: 0, sent: {}, undoLinks: true, pagesDown: false },
  endpoints: {
    page: Fake.call({
      request: HistoryAt.fields,
      success: HistoryPage,
      failure: Schema.Never,
      handle: (truth: MessagesTruth, { thread, before }) => {
        const all = newestFirst(truth, thread);
        const from = before === null ? 0 : Number(before);

        if (truth.pagesDown)
          return { truth, exit: Exit.die(new Error("the history store crashed")) };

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
    send: Fake.call({
      idempotencyKey: "key",
      request: {
        thread: Schema.String,
        clientId: Schema.String,
        text: Schema.String,
        key: Schema.String,
      },
      success: ChatMessage.Record,
      failure: Schema.Never,
      handle: (truth: MessagesTruth, { thread, clientId, text, key }) => {
        const known = truth.messages[truth.sent[key] ?? ""];

        if (known !== undefined) return { truth, exit: Exit.succeed(known) };

        const id = `m-${String(truth.seq + 1)}`;

        const message = {
          id,
          thread,
          author: "ada",
          text,
          sentAt: truth.seq + 1,
          version: truth.seq + 1,
          clientId,
        };

        const next = changed(truth, message);

        return {
          truth: { ...next, sent: { ...next.sent, [key]: id } },
          exit: Exit.succeed(message),
        };
      },
    }),
    remove: Fake.call({
      idempotencyKey: "key",
      request: { thread: Schema.String, messageId: Schema.String, key: Schema.String },
      success: Removed,
      failure: Gone,
      handle: (truth: MessagesTruth, { messageId }) => {
        if (truth.messages[messageId] === undefined) return { truth, exit: Exit.fail(new Gone()) };

        return {
          truth: {
            ...truth,
            seq: truth.seq + 1,
            messages: Object.fromEntries(
              Object.entries(truth.messages).filter(([k]) => k !== messageId),
            ),
          },
          exit: Exit.succeed({
            messageId,
            undo: truth.undoLinks ? `https://chat.example/undo/${messageId}` : "undo unavailable",
          }),
        };
      },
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
          clientId: "",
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
    undoLinks: Fake.control({ working: Schema.Boolean }, (truth: MessagesTruth, { working }) => ({
      ...truth,
      undoLinks: working,
    })),
    pagesDown: Fake.control({ down: Schema.Boolean }, (truth: MessagesTruth, { down }) => ({
      ...truth,
      pagesDown: down,
    })),
    deleteBy: Fake.control({ id: Schema.String }, (truth: MessagesTruth, { id }) => ({
      ...truth,
      seq: truth.seq + 1,
      messages: Object.fromEntries(Object.entries(truth.messages).filter(([k]) => k !== id)),
    })),
  },
  lost: () => new NoResponse(),
});

// The messages port over its fake; `steadfast`, a network that will not stop a page read once
// sent: interrupted, it still runs to its answer, as a fetch whose abort the server never sees.
const threadMessagesApi = (steadfast: boolean) =>
  Effect.map(Messages, (messages) =>
    ThreadMessagesApi.of({
      page: (input) =>
        steadfast ? Effect.uninterruptible(messages.page(input)) : messages.page(input),
      message: (input) => messages.message(input),
      inbox: (input) => messages.inbox(input),
      edit: (input, { idempotencyKey, ifMatch }) =>
        messages.edit({ ...input, key: idempotencyKey, ifMatch: Option.getOrNull(ifMatch) }),
      markRead: (input) => messages.markRead(input),
      send: (input, { idempotencyKey }) => messages.send({ ...input, key: idempotencyKey }),
      remove: (input, { idempotencyKey }) => messages.remove({ ...input, key: idempotencyKey }),
    }),
  );

/**
 * The messages port over its fake: an edit carries the version it expects, none for a message the
 * store has not seen.
 */
export const ThreadMessagesFake = Layer.effect(ThreadMessagesApi, threadMessagesApi(false));

/**
 * The messages port over a network that will not stop a page read once sent.
 */
export const ThreadMessagesFakeSteadfast = Layer.effect(ThreadMessagesApi, threadMessagesApi(true));

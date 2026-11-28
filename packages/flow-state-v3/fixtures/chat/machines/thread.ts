import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { ask } from "../operations/writes.ts";
import { chatMessagesStream, StreamedChatMessage } from "../streams/adapters.ts";
import { chatReplyStream, ReplyChunk } from "../streams/reply-stream.ts";
import { Account } from "./account.ts";
import { Composer } from "./composer.ts";
import { ChatMessages } from "../domain/messages-domain.ts";

// A message the user sent that the server has not answered yet.
const Pending = Schema.Struct({
  clientId: Schema.String,
  author: Schema.String,
  text: Schema.String,
});

/**
 * One chat thread, named by its id: its history is the messages domain's; the messages the user
 * sent that the server has not answered yet are kept here, each under its client id, and shown
 * apart from the history; the undo links of deleted messages, the assistant's last answer, the
 * chunks of a streamed reply, the gaps its pushed messages missed, and a notice.
 */
export const Thread = definition({
  id: "Chat/Thread",
  persist: true,
  states: ["JOINING", "READY"],
  events: {
    Join: {},
    Refresh: {},
    Posted: {},
    Leave: {},
    Send: { clientId: Schema.String, text: Schema.String },
    Resend: {},
    Unsend: {},
    Delete: { messageId: Schema.String },
    LetGo: { messageId: Schema.String },
    Ask: { question: Schema.String },
    Reply: { to: Schema.String },
    Type: { text: Schema.String },
    Attach: { ref: Schema.String, chunks: Schema.Number },
    Detach: { ref: Schema.String },
    StopAll: {},
    RetryAll: {},
    Discard: {},
    Open: {},
    Older: {},
    Quote: { messageId: Schema.String },
    Edit: { messageId: Schema.String, text: Schema.String },
    RetryEdit: { messageId: Schema.String },
    LeaveEdit: { messageId: Schema.String },
    ToggleShadowMessages: {},
    AskReply: { runId: Schema.String, prompt: Schema.String },
    StopReply: {},
    SetPoison: { active: Schema.Boolean },
  },
  internalEvents: {
    Joined: { clientIds: Schema.Array(Schema.String) },
    JoinFailed: {},
    Sent: { clientId: Schema.String },
    SendUnsure: Flow.uncertain({}),
    Deleted: { messageId: Schema.String, undo: Schema.String },
    DeleteFailed: { messageId: Schema.String },
    DeleteUnsure: Flow.uncertain({}),
    Answered: { answer: Schema.String },
    AskRefused: { why: Schema.String },
    AskUnsure: Flow.uncertain({}),
    Quoted: { text: Schema.String },
    QuoteGone: {},
    Edited: { messageId: Schema.String },
    EditStale: { messageId: Schema.String },
    EditUnsure: Flow.uncertain({ messageId: Schema.String }),
    Read: {},
    LiveMessageArrived: { msg: StreamedChatMessage },
    MessagesGap: { kind: Schema.String },
    MessagesFailed: { why: Schema.String },
    ReplyChunkReceived: { chunk: ReplyChunk },
    ReplyGap: { kind: Schema.String },
    ReplyFailed: { why: Schema.String },
  },
  memory: {
    thread: Flow.input(Schema.String),
    // The messages sent and not answered yet, oldest first: shown apart from the history.
    pending: Flow.initial(Schema.Array(Pending), []),
    undo: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    answer: Flow.initial(Schema.String, ""),
    notice: Flow.initial(Schema.String, ""),
    replyTo: Flow.initial(Schema.String, ""),
    drafts: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    quote: Flow.initial(Schema.String, ""),
    // Whether an audit copy of the pushed messages is heard beside them.
    shadowMessages: Flow.initial(Schema.Boolean, false),
    activeRunId: Flow.initial(Schema.String, ""),
    activePrompt: Flow.initial(Schema.String, ""),
    // The streamed reply's chunks while it streams, and its text, kept once the stream is left.
    chunks: Flow.initial(Schema.Array(ReplyChunk), []),
    reply: Flow.initial(Schema.String, ""),
    // Whether a pushed message reading POISON is refused in its turn.
    poisonNext: Flow.initial(Schema.Boolean, false),
    gaps: Flow.initial(Schema.Array(Schema.String), []),
  },
  traits: { composer: Composer.resetOn(Schema.String) },
  context: { author: Flow.context(Account.M.who) },
  operations: ({ E }) => ({
    ask: ask.outcomes({
      success: E.Answered.from((v) => ({ answer: v.answer })),
      failure: { Busy: E.AskRefused.from(() => ({ why: "busy" })) },
      notSent: E.AskRefused.from((n) => ({ why: n.why })),
      unknown: E.AskUnsure,
    }),
    Chat: ChatMessages.outcomes({
      history: {
        value: E.Joined.from((page) => ({ clientIds: page.messages.map((m) => m.clientId) })),
        failure: { NoResponse: E.JoinFailed, Defect: E.JoinFailed, Interrupted: E.JoinFailed },
      },
      send: {
        success: E.Sent.from((_, { input }) => ({ clientId: input.clientId })),
        failure: {},
        unknown: E.SendUnsure,
      },
      deleteMessage: {
        // The undo link is kept as its path; a link the server garbled throws, as `URL` does.
        success: E.Deleted.from((v) => ({
          messageId: v.messageId,
          undo: new URL(v.undo).pathname,
        })),
        failure: { Gone: E.DeleteFailed.from((_, { key }) => ({ messageId: key.messageId })) },
        unknown: E.DeleteUnsure,
      },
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
    auditMessages: chatMessagesStream.outcomes({
      fills: false,
      value: E.LiveMessageArrived.from((msg) => ({ msg })),
      missed: {
        Unproven: E.MessagesGap.from(() => ({ kind: "audit-Unproven" })),
        Lost: E.MessagesGap.from(() => ({ kind: "audit-Lost" })),
        Reset: E.MessagesGap.from(() => ({ kind: "audit-Reset" })),
      },
      failure: {
        ChatStreamError: E.MessagesFailed.from((e) => ({ why: `audit:${e.message}` })),
        Closed: E.MessagesFailed.from(() => ({ why: "audit-Closed" })),
        Silent: E.MessagesFailed.from(() => ({ why: "audit-Silent" })),
        Flapping: E.MessagesFailed.from(() => ({ why: "audit-Flapping" })),
        Defect: E.MessagesFailed.from(() => ({ why: "audit-Defect" })),
        Interrupted: E.MessagesFailed.from(() => ({ why: "audit-Interrupted" })),
      },
    }),
    reply: chatReplyStream.outcomes({
      fills: "chunks",
      value: E.ReplyChunkReceived.from((chunk) => ({ chunk })),
      missed: {
        Unproven: E.ReplyGap.from(() => ({ kind: "Unproven" })),
        Lost: E.ReplyGap.from(() => ({ kind: "Lost" })),
        Reset: E.ReplyGap.from(() => ({ kind: "Reset" })),
      },
      failure: {
        ChatStreamError: E.ReplyFailed.from((e) => ({ why: `${e.message}` })),
        Closed: E.ReplyFailed.from(() => ({ why: "Closed" })),
        Silent: E.ReplyFailed.from(() => ({ why: "Silent" })),
        Flapping: E.ReplyFailed.from(() => ({ why: "Flapping" })),
        Defect: E.ReplyFailed.from(() => ({ why: "Defect" })),
        Interrupted: E.ReplyFailed.from(() => ({ why: "Interrupted" })),
      },
    }),
  }),
});

const byThread = ({ memory }: { readonly memory: typeof Thread.Memory.Type }) => ({
  thread: memory.thread,
});

// A page holding a draft's client id has the server's message for it: the draft is retired, so
// the message never shows twice, whether the answer lands before or after a rejoin.
const retire = ({
  memory,
  event,
}: {
  readonly memory: typeof Thread.Memory.Type;
  readonly event: typeof Thread.E.Joined.Type;
}) => ({ pending: memory.pending.filter((p) => !event.clientIds.includes(p.clientId)) });

// The history's newest page, from which its older pages follow.
const newest = ({ memory }: { readonly memory: typeof Thread.Memory.Type }) => ({
  thread: memory.thread,
  before: null,
});

/**
 * Joining reads the thread's newest history page, again on each join; its pages and the pushed
 * messages come from the messages domain while the thread lives. Once joined, a send keeps the
 * message as pending and posts it; its answer installs the message, which the history then holds,
 * and it leaves pending. A resend tries an unsure send again at most twice, a delete is confirmed by
 * the message's tombstone, letting go stops waiting on a delete, and a question goes to the
 * assistant. One composer writes the next message, for the message it replies to: replying
 * elsewhere starts another, and the one left hands its text back as that reply's draft. `resetOn`
 * gives the value the composer for a reply (or the thread itself, `""`) is reset by.
 */
export const threadMachineOf = (resetOn: (replyTo: string) => string) =>
  machine(Thread, ({ S, E, O }) => ({
    default: S.JOINING,
    traits: {
      composer: {
        input: ({ memory }) => ({
          replyTo: memory.replyTo,
          text: memory.drafts[memory.replyTo] ?? "",
        }),
        resetOn: ({ memory }) => resetOn(memory.replyTo),
        callbacks: {
          onDraft: {
            updateMemory: ({ memory, payload }) => ({
              drafts: { ...memory.drafts, [payload.replyTo]: payload.text },
            }),
          },
        },
      },
    },
    on: {
      // Opening a thread marks it read: a machine body has no entry actions, so the view sends Open.
      Open: { actions: [O.Chat.markRead.commit(byThread)] },
      Older: { actions: [O.Chat.history.more(byThread)] },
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
      EditUnsure: {
        updateMemory: ({ event }) => ({ notice: `not sure ${event.messageId} saved` }),
      },
      Reply: { updateMemory: ({ event }) => ({ replyTo: event.to }) },
      Type: { raise: [E.composer.Type.from(({ event }) => ({ text: event.text }))] },
      Attach: {
        raise: [E.composer.Attach.from(({ event }) => ({ ref: event.ref, chunks: event.chunks }))],
      },
      Detach: { raise: [E.composer.Detach.from(({ event }) => ({ ref: event.ref }))] },
      StopAll: { raise: [E.composer.StopAll] },
      RetryAll: { raise: [E.composer.RetryAll] },
      Discard: { raise: [E.composer.Discard] },
      Join: { actions: [O.Chat.history.lookup(newest)] },
      // The server's push that someone posted: the history is stale, read again by whoever waits.
      Posted: { actions: [O.Chat.history.invalidate(newest)] },
      Refresh: { actions: [O.Chat.history.refetch] },
      ToggleShadowMessages: {
        updateMemory: ({ memory }) => ({ shadowMessages: !memory.shadowMessages }),
      },
      AskReply: {
        updateMemory: ({ event }) => ({
          activeRunId: event.runId,
          activePrompt: event.prompt,
          chunks: [],
          reply: "",
        }),
      },
      StopReply: { updateMemory: () => ({ activeRunId: "", activePrompt: "" }) },
      SetPoison: { updateMemory: ({ event }) => ({ poisonNext: event.active }) },
      // A pushed message is checked in its turn: one reading POISON is refused while asked to.
      LiveMessageArrived: {
        updateMemory: ({ event, memory }) => {
          if (memory.poisonNext && event.msg.text === "POISON")
            throw new Error("poison message rejected in turn");

          return {};
        },
      },
      MessagesGap: {
        updateMemory: ({ event, memory }) => ({
          gaps: [...memory.gaps, event.kind],
          notice: `msg-gap:${event.kind}`,
        }),
      },
      MessagesFailed: { updateMemory: ({ event }) => ({ notice: `msg-fail:${event.why}` }) },
      ReplyChunkReceived: {
        updateMemory: ({ event, memory }) => ({
          reply:
            event.chunk.kind === "text-delta"
              ? `${memory.reply}${event.chunk.delta}`
              : memory.reply,
        }),
      },
      ReplyGap: { updateMemory: ({ event }) => ({ notice: `reply-gap:${event.kind}` }) },
      ReplyFailed: {
        updateMemory: ({ event }) => ({ activeRunId: "", notice: `reply-fail:${event.why}` }),
      },
      JoinFailed: { updateMemory: () => ({ notice: "offline" }) },
    },
    states: {
      JOINING: { on: { Joined: { target: S.READY, updateMemory: retire } } },
      READY: {
        activities: [
          O.Chat.history.subscribe(newest),
          O.auditMessages.subscribe(byThread, { when: ({ memory }) => memory.shadowMessages }),
          O.Chat.pushed.subscribe(byThread),
          O.reply.subscribe(
            ({ memory }) => ({
              thread: memory.thread,
              runId: memory.activeRunId,
              prompt: memory.activePrompt,
            }),
            { when: ({ memory }) => memory.activeRunId !== "" },
          ),
        ],
        on: {
          // Each later landing of the history page, a repair's included, retires the drafts it holds.
          Joined: { updateMemory: retire },
          Send: {
            guard: [({ context }) => (context.author ?? "") !== "" || deny("SignedOut")],
            updateMemory: ({ memory, event, context }) => ({
              pending: [
                ...memory.pending,
                { clientId: event.clientId, author: context.author ?? "", text: event.text },
              ],
            }),
            actions: [
              O.Chat.send.commit(({ memory, event }) => ({
                thread: memory.thread,
                clientId: event.clientId,
                text: event.text,
              })),
            ],
          },
          Sent: {
            updateMemory: ({ memory, event }) => ({
              pending: memory.pending.filter((p) => p.clientId !== event.clientId),
            }),
          },
          SendUnsure: { updateMemory: () => ({ notice: "not sure it sent" }) },
          Resend: [
            {
              guard: [O.Chat.send.retryable(byThread, { times: 2 })],
              updateMemory: () => ({ notice: "" }),
              actions: [O.Chat.send.retry(byThread)],
            },
            { updateMemory: () => ({ notice: "gave up resending" }) },
          ],
          // Leaving forgets the thread's history, so the next open reads it again.
          Leave: { target: S.JOINING, actions: [O.Chat.history.clear(newest)] },
          Unsend: {
            updateMemory: () => ({ pending: [] }),
            actions: [O.Chat.send.cancel(byThread)],
          },
          Delete: {
            actions: [
              O.Chat.deleteMessage.commit(({ memory, event }) => ({
                thread: memory.thread,
                messageId: event.messageId,
              })),
            ],
          },
          Deleted: {
            updateMemory: ({ memory, event }) => ({
              undo: { ...memory.undo, [event.messageId]: event.undo },
            }),
          },
          DeleteFailed: {
            updateMemory: ({ event }) => ({ notice: `${event.messageId} was gone` }),
          },
          DeleteUnsure: { updateMemory: () => ({ notice: "not sure it was deleted" }) },
          LetGo: {
            actions: [
              O.Chat.deleteMessage.cancel(({ memory, event }) => ({
                thread: memory.thread,
                messageId: event.messageId,
              })),
            ],
          },
          Ask: {
            actions: [
              O.ask.commit(({ memory, event }) => ({
                thread: memory.thread,
                question: event.question,
              })),
            ],
          },
          Answered: { updateMemory: ({ event }) => ({ answer: event.answer }) },
          AskRefused: { updateMemory: ({ event }) => ({ notice: `assistant ${event.why}` }) },
          AskUnsure: { updateMemory: () => ({ notice: "the assistant may have answered" }) },
        },
      },
    },
  }));

/**
 * The chat thread: each composer reset by the reply it is for.
 */
export const ThreadMachine = threadMachineOf((replyTo) => replyTo);

import { Layer, Schema } from "effect";
import { MessagesLive } from "../domain/messages-adapter.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { Fake } from "../../../src/host/testing/index.ts";
import { ChatLive } from "../adapters/chat.ts";
import { UploadsLive } from "../adapters/uploads.ts";
import { chatGrownApp, me } from "../app.ts";
import { history } from "../operations/reads.ts";
import { ask, deleteMessage, send } from "../operations/writes.ts";
import { Message } from "../services.ts";
import { Account } from "../machines/account.ts";
import { Composer } from "../machines/composer.ts";
import {
  chatMessagesStream,
  chatPresenceStream,
  ChatStreamsLive,
  StreamedChatMessage,
} from "./adapters.ts";
import { HubWithStreamsMachine, PresenceMonitorMachine } from "./presence.ts";
import { chatReplyStream, ReplyChunk, ReplyStreamHttpLive } from "./reply-stream.ts";

export { ChatStreamError } from "./errors.ts";

export {
  ChatMessagesStreamApi,
  chatMessagesStream,
  chatPresenceStream,
  ChatStreamsLive,
  PresenceState,
  PresenceStreamApi,
  StreamedChatMessage,
} from "./adapters.ts";

export {
  ChatPresenceTrait,
  HubWithStreams,
  HubWithStreamsMachine,
  PresenceMonitor,
  PresenceMonitorMachine,
} from "./presence.ts";

export {
  chatReplyStream,
  ReplyChunk,
  ReplyStreamApi,
  ReplyStreamHttpLive,
} from "./reply-stream.ts";

/**
 * Thread definition extended with multiplexed `messages`, shadow `auditMessages`, and AI `reply` streams.
 */
export const ThreadWithStreams = definition({
  id: "Chat/ThreadWithStreams",
  persist: true,
  states: ["JOINING", "READY"],
  events: {
    Join: {},
    Leave: {},
    Ask: { question: Schema.String },
    ToggleShadowMessages: {},
    AskReply: { runId: Schema.String, prompt: Schema.String },
    StopReply: {},
    SetPoison: { active: Schema.Boolean },
    ResyncMessages: {},
  },
  internalEvents: {
    Joined: { messages: Schema.Array(Message) },
    JoinFailed: {},
    Sent: { clientId: Schema.String, id: Schema.String },
    SendUnsure: Flow.uncertain({}),
    Deleted: { messageId: Schema.String, undo: Schema.String },
    DeleteFailed: { messageId: Schema.String },
    DeleteUnsure: Flow.uncertain({}),
    Answered: { answer: Schema.String },
    AskRefused: { why: Schema.String },
    AskUnsure: Flow.uncertain({}),
    LiveMessageArrived: { msg: StreamedChatMessage },
    MessagesGap: { kind: Schema.String },
    MessagesFailed: { why: Schema.String },
    ReplyChunkReceived: { chunk: ReplyChunk },
    ReplyGap: { kind: Schema.String },
    ReplyFailed: { why: Schema.String },
  },
  memory: {
    thread: Flow.input(Schema.String),
    messages: Flow.initial(Schema.Array(Message), []),
    pending: Flow.initial(Schema.Array(Schema.String), []),
    sent: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    undo: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    assistantAnswer: Flow.initial(Schema.String, ""),
    answer: Flow.initial(Schema.String, ""),
    notice: Flow.initial(Schema.String, ""),
    shadowMessages: Flow.initial(Schema.Boolean, false),
    replyTo: Flow.initial(Schema.String, ""),
    drafts: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    activeRunId: Flow.initial(Schema.String, ""),
    activePrompt: Flow.initial(Schema.String, ""),
    chunks: Flow.initial(Schema.Array(ReplyChunk), []),
    poisonNext: Flow.initial(Schema.Boolean, false),
    gaps: Flow.initial(Schema.Array(Schema.String), []),
  },
  traits: { composer: Composer.resetOn(Schema.String) },
  context: { author: Flow.context(Account.M.who) },
  operations: ({ E }) => ({
    history: history.outcomes({
      success: E.Joined.from((v) => ({ messages: v.messages })),
      failure: { NoResponse: E.JoinFailed, Defect: E.JoinFailed, Interrupted: E.JoinFailed },
    }),
    send: send.outcomes({
      success: E.Sent.from((v, { input }) => ({ clientId: input.clientId, id: v.id })),
      failure: {},
      unknown: E.SendUnsure,
    }),
    deleteMessage: deleteMessage.outcomes({
      success: E.Deleted.from((v) => ({ messageId: v.messageId, undo: v.undo })),
      failure: { Gone: E.DeleteFailed.from((_, { key }) => ({ messageId: key.messageId })) },
      unknown: E.DeleteUnsure,
    }),
    ask: ask.outcomes({
      success: E.Answered.from((v) => ({ answer: v.answer })),
      failure: { Busy: E.AskRefused.from(() => ({ why: "busy" })) },
      notSent: E.AskRefused.from((n) => ({ why: n.why })),
      unknown: E.AskUnsure,
    }),
    messages: chatMessagesStream.outcomes({
      fills: "messages",
      value: E.LiveMessageArrived.from((msg) => ({ msg })),
      missed: {
        Unproven: E.MessagesGap.from(() => ({ kind: "Unproven" })),
        Lost: E.MessagesGap.from(() => ({ kind: "Lost" })),
        Reset: E.MessagesGap.from(() => ({ kind: "Reset" })),
      },
      failure: {
        ChatStreamError: E.MessagesFailed.from((e) => ({ why: e.message })),
        Closed: E.MessagesFailed.from(() => ({ why: "Closed" })),
        Silent: E.MessagesFailed.from(() => ({ why: "Silent" })),
        Flapping: E.MessagesFailed.from(() => ({ why: "Flapping" })),
        Defect: E.MessagesFailed.from(() => ({ why: "Defect" })),
        Interrupted: E.MessagesFailed.from(() => ({ why: "Interrupted" })),
      },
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
        ChatStreamError: E.ReplyFailed.from((e) => ({ why: e.message })),
        Closed: E.ReplyFailed.from(() => ({ why: "Closed" })),
        Silent: E.ReplyFailed.from(() => ({ why: "Silent" })),
        Flapping: E.ReplyFailed.from(() => ({ why: "Flapping" })),
        Defect: E.ReplyFailed.from(() => ({ why: "Defect" })),
        Interrupted: E.ReplyFailed.from(() => ({ why: "Interrupted" })),
      },
    }),
  }),
});

/**
 * Thread machine subscribing to multiplexed `messages`, shadow `auditMessages`, and AI `reply`, with poison-pill defect guard.
 */
export const ThreadWithStreamsMachine = machine(ThreadWithStreams, ({ S, O }) => ({
  default: S.JOINING,
  traits: {
    composer: {
      input: ({ memory }) => ({
        replyTo: memory.replyTo,
        text: memory.drafts[memory.replyTo] ?? "",
      }),
      resetOn: ({ memory }) => memory.replyTo,
      callbacks: {
        onDraft: {
          updateMemory: ({ memory, payload }) => ({
            drafts: { ...memory.drafts, [payload.replyTo]: payload.text },
          }),
        },
      },
    },
  },
  states: {
    JOINING: { on: { Join: S.READY } },
    READY: {
      activities: [
        O.messages.subscribe(({ memory }) => ({ thread: memory.thread })),
        O.auditMessages.subscribe(({ memory }) => ({ thread: memory.thread }), {
          when: ({ memory }) => memory.shadowMessages,
        }),
        O.reply.subscribe(
          ({ memory }) => ({
            thread: memory.thread,
            runId: memory.activeRunId,
            prompt: memory.activePrompt,
          }),
          { when: ({ memory }) => memory.activeRunId !== "" },
        ),
      ],
      on: { Leave: S.JOINING },
    },
  },
  on: {
    ToggleShadowMessages: {
      updateMemory: ({ memory }) => ({ shadowMessages: !memory.shadowMessages }),
    },
    Ask: {
      actions: [
        O.ask.commit(({ memory, event }) => ({
          thread: memory.thread,
          question: event.question,
        })),
      ],
    },
    Answered: { updateMemory: ({ event }) => ({ assistantAnswer: event.answer }) },
    AskRefused: { updateMemory: ({ event }) => ({ notice: `ask:${event.why}` }) },
    AskUnsure: { updateMemory: () => ({ notice: "ask-unsure" }) },
    AskReply: {
      updateMemory: ({ event }) => ({
        activeRunId: event.runId,
        activePrompt: event.prompt,
        chunks: [],
      }),
    },
    StopReply: { updateMemory: () => ({ activeRunId: "", activePrompt: "" }) },
    SetPoison: { updateMemory: ({ event }) => ({ poisonNext: event.active }) },
    ResyncMessages: {
      actions: [O.messages.refetch(({ memory }) => ({ thread: memory.thread }))],
    },
    LiveMessageArrived: {
      updateMemory: ({ event, memory }) => {
        if (memory.poisonNext && event.msg.text === "POISON") {
          throw new Error("poison message rejected in turn");
        }

        return {
          messages: [
            ...memory.messages,
            { id: event.msg.id, author: event.msg.author, text: event.msg.text },
          ],
        };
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
        chunks: [...memory.chunks, event.chunk],
        answer:
          event.chunk.kind === "text-delta"
            ? `${memory.answer}${event.chunk.delta}`
            : memory.answer,
      }),
    },
    ReplyGap: { updateMemory: ({ event }) => ({ notice: `reply-gap:${event.kind}` }) },
    ReplyFailed: {
      updateMemory: ({ event }) => ({ activeRunId: "", notice: `reply-fail:${event.why}` }),
    },
  },
}));

/**
 * Chat user actor ref.
 */
export const chatStreamsMe = me;

/**
 * Sidebar hub actor ref hosting `ChatPresenceTrait`.
 */
export const chatStreamsHub = actorRef(HubWithStreamsMachine, "hub");

/**
 * Direct-thread presence monitor actor ref.
 */
export const dmPresenceMonitor = actorRef(PresenceMonitorMachine, "dm");

/**
 * General thread actor ref for `ThreadWithStreamsMachine`.
 */
export const generalStreamThread = actorRef(ThreadWithStreamsMachine, { thread: "general" });

/**
 * Chat app extended with hub presence, multiplexed thread messages, and AI reply streams under the chat app id.
 */
export const chatStreamsApp = app({
  id: "chat",
  machines: {
    ...chatGrownApp.machines,
    streamHub: { machine: HubWithStreamsMachine, context: { who: me } },
    streamThread: { machine: ThreadWithStreamsMachine, context: { author: me } },
    presenceMonitor: PresenceMonitorMachine,
  },
});

/**
 * Runtime setup for the streams-enabled chat app.
 */
export const chatStreamsSetup = runtimeSetup({
  app: chatStreamsApp,
  services: Layer.mergeAll(
    ChatLive("https://chat.example"),
    MessagesLive("https://chat.example"),
    UploadsLive("https://uploads.chat.example"),
    ChatStreamsLive,
    ReplyStreamHttpLive("https://ai.example"),
    layerIndexedDb(),
  ),
  scope: "chat",
  persistence: { captureMs: 0 },
});

/**
 * Deterministic `Fake.stream` handles for chat messages, presence, and AI reply streams.
 */
export const fakeChatMessages = Fake.stream(chatMessagesStream);

/**
 * Deterministic `Fake.stream` handle for thread presence.
 */
export const fakeChatPresence = Fake.stream(chatPresenceStream);

/**
 * Deterministic `Fake.stream` handle for AI reply chunks.
 */
export const fakeChatReply = Fake.stream(chatReplyStream);

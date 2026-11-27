import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  runtimeSetup,
  trait,
} from "../../../src/index.ts";
import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { ChatLive } from "../adapters/chat.ts";
import { UploadsLive } from "../adapters/uploads.ts";
import { HistoryFake, MessagesFake, AssistantFake, UploadsFake } from "../server/layer.ts";
import { history } from "../operations/reads.ts";
import { ask, deleteMessage, send } from "../operations/writes.ts";
import { Message } from "../services.ts";
import { Account, AccountMachine } from "../machines/account.ts";
import { Composer } from "../machines/composer.ts";
import {
  ChatMessagesStreamApi,
  chatMessagesStream,
  chatPresenceStream,
  ChatStreamsLive,
  PresenceStreamApi,
  StreamedChatMessage,
} from "./adapters.ts";
import {
  chatReplyStream,
  ReplyChunk,
  ReplyStreamApi,
  ReplyStreamHttpLive,
} from "./reply-stream.ts";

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
  chatReplyStream,
  ReplyChunk,
  ReplyStreamApi,
  ReplyStreamHttpLive,
} from "./reply-stream.ts";

/**
 * Presence trait placed inside `HubWithStreams` (`Presence` inside `Hub`), subscribing to live typing snapshots for the active thread.
 */
export const ChatPresenceTrait = trait(
  {
    id: "Chat/Presence",
    hostEvents: {},
    internalEvents: {
      Updated: { typing: Schema.Array(Schema.String) },
      Failed: { why: Schema.String },
    },
    memory: {
      thread: Flow.input(Schema.String),
      typing: Flow.initial(Schema.Array(Schema.String), []),
      notice: Flow.initial(Schema.String, ""),
    },
    operations: ({ E }) => ({
      presence: chatPresenceStream.outcomes({
        value: E.Updated.from((p) => ({ typing: p.typing })),
        failure: {
          ChatStreamError: E.Failed.from((e) => ({ why: e.message })),
          Closed: E.Failed.from(() => ({ why: "Closed" })),
          Silent: Flow.ignore,
          Flapping: Flow.ignore,
          Defect: Flow.ignore,
          Interrupted: Flow.ignore,
        },
      }),
    }),
  },
  ({ O }) => ({
    activities: [
      O.presence.subscribe(({ memory }) => ({ thread: memory.thread }), {
        when: ({ memory }) => memory.thread !== "",
      }),
    ],
    on: {
      Updated: { updateMemory: ({ event }) => ({ typing: event.typing }) },
      Failed: { updateMemory: ({ event }) => ({ typing: [], notice: event.why }) },
    },
  }),
);

/**
 * Sidebar hub with placed `Presence` trait and active thread selection.
 */
export const HubWithStreams = definition({
  id: "Chat/HubWithStreams",
  states: ["IDLE", "OPEN"],
  events: { Open: { thread: Schema.String }, Close: {} },
  memory: { thread: Flow.initial(Schema.String, "") },
  context: { who: Flow.context(Account.M.who) },
  traits: { presence: ChatPresenceTrait },
});

/**
 * Hub machine placing `ChatPresenceTrait` once a thread is open (`IDLE` keeps `presence` unplaced).
 */
export const HubWithStreamsMachine = machine(HubWithStreams, ({ S }) => ({
  default: S.IDLE,
  traits: { presence: { input: ({ memory }) => ({ thread: memory.thread }) } },
  states: {
    IDLE: {
      on: { Open: { target: S.OPEN, updateMemory: ({ event }) => ({ thread: event.thread }) } },
    },
    OPEN: {
      on: {
        Open: { updateMemory: ({ event }) => ({ thread: event.thread }) },
        Close: { target: S.IDLE, updateMemory: () => ({ thread: "" }) },
      },
    },
  },
}));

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
    answer: Flow.initial(Schema.String, ""),
    notice: Flow.initial(Schema.String, ""),
    shadowMessages: Flow.initial(Schema.Boolean, false),
    replyTo: Flow.initial(Schema.String, ""),
    drafts: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    activeRunId: Flow.initial(Schema.String, ""),
    activePrompt: Flow.initial(Schema.String, ""),
    chunks: Flow.initial(Schema.Array(ReplyChunk), []),
    poisonNext: Flow.initial(Schema.Boolean, false),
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
      missed: { Unproven: Flow.ignore, Lost: Flow.ignore, Reset: Flow.ignore },
      failure: {
        ChatStreamError: Flow.ignore,
        Closed: Flow.ignore,
        Silent: Flow.ignore,
        Flapping: Flow.ignore,
        Defect: Flow.ignore,
        Interrupted: Flow.ignore,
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
    MessagesGap: { updateMemory: ({ event }) => ({ notice: `msg-gap:${event.kind}` }) },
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
export const chatStreamsMe = actorRef(AccountMachine, "me");

/**
 * Sidebar hub actor ref hosting `ChatPresenceTrait`.
 */
export const chatStreamsHub = actorRef(HubWithStreamsMachine, "hub");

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
    account: AccountMachine,
    hub: { machine: HubWithStreamsMachine, context: { who: chatStreamsMe } },
    thread: { machine: ThreadWithStreamsMachine, context: { author: chatStreamsMe } },
  },
});

/**
 * Runtime setup for the streams-enabled chat app.
 */
export const chatStreamsSetup = runtimeSetup({
  app: chatStreamsApp,
  services: Layer.mergeAll(
    ChatLive("https://chat.example"),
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

const chatStreamFixtures = [
  HistoryFake,
  MessagesFake,
  AssistantFake,
  UploadsFake,
  fakeChatMessages.layer(ChatMessagesStreamApi),
  fakeChatPresence.layer(PresenceStreamApi),
  fakeChatReply.layer(ReplyStreamApi),
];

/**
 * Story: retry budget exhausts to `Flapping`, resets attempt counter only after data progress, and restores on network recovery.
 */
export const chatMessagesFlappingStory = Story.app(chatStreamsSetup, {
  id: "chat/messages-flapping-restore",
  fixtures: chatStreamFixtures,
  runRules,
})
  .ensure(generalStreamThread)
  .send(generalStreamThread, ThreadWithStreams.E.Join())
  .world(Fake.network.offline())
  .advance("10 seconds")
  .checkpoint("flapping")
  .world(Fake.network.online())
  .world(fakeChatMessages.live({ thread: "general" }, { proof: "ok" }))
  .world(
    fakeChatMessages.emit(
      { thread: "general" },
      { seq: 1, id: "m-1", author: "grace", text: "back online" },
    ),
  );

/**
 * Story of wrong ending: a mid-batch `Change.Refused` halts before the offending item (`bookmark.at` stays at `#0`) without issuing `AckStreamPull`.
 */
export const chatPoisonPillRefusedStory = Story.app(chatStreamsSetup, {
  id: "chat/messages-poison-pill-refused",
  fixtures: chatStreamFixtures,
  runRules,
})
  .ensure(generalStreamThread)
  .send(generalStreamThread, ThreadWithStreams.E.Join())
  .send(generalStreamThread, ThreadWithStreams.E.SetPoison({ active: true }))
  .world(fakeChatMessages.live({ thread: "general" }, { proof: "ok" }))
  .world(
    fakeChatMessages.emit(
      { thread: "general" },
      { seq: 1, id: "m-1", author: "grace", text: "ok-1" },
      { seq: 2, id: "m-2", author: "mallory", text: "POISON" },
      { seq: 3, id: "m-3", author: "grace", text: "after-poison" },
    ),
  );

/**
 * Story: hub `Presence` places live presence with `drop.at`, `DuplicateSession` + `UnplacedStream` toggle on thread `messages`, and `ask -> reply -> reload -> resume -> stop`.
 */
export const chatPresenceAndReplyStory = Story.app(chatStreamsSetup, {
  id: "chat/presence-and-reply",
  fixtures: chatStreamFixtures,
  runRules,
})
  .ensure(chatStreamsHub)
  .ensure(generalStreamThread)
  .send(chatStreamsHub, HubWithStreams.E.Open({ thread: "general" }))
  .world(fakeChatPresence.live({ thread: "general" }, { proof: "ok" }))
  .world(fakeChatPresence.emit({ thread: "general" }, { typing: ["ada"] }))
  .advance("200 millis")
  .world(fakeChatPresence.down({ thread: "general" }))
  .checkpoint("presence-dropped")
  .send(generalStreamThread, ThreadWithStreams.E.Join())
  .send(generalStreamThread, ThreadWithStreams.E.ToggleShadowMessages())
  .checkpoint("duplicate-session")
  .send(generalStreamThread, ThreadWithStreams.E.AskReply({ runId: "run-1", prompt: "Summarize" }))
  .world(fakeChatReply.live({ thread: "general", runId: "run-1" }, { proof: "ok" }))
  .world(
    fakeChatReply.emit(
      { thread: "general", runId: "run-1" },
      { seq: 1, kind: "text-delta", delta: "Hi " },
    ),
  )
  .reload()
  .world(fakeChatReply.live({ thread: "general", runId: "run-1" }, { head: 2 }))
  .world(
    fakeChatReply.emit(
      { thread: "general", runId: "run-1" },
      { seq: 2, kind: "text-delta", delta: "there" },
    ),
  )
  .send(generalStreamThread, ThreadWithStreams.E.StopReply())
  .send(generalStreamThread, ThreadWithStreams.E.Leave())
  .checkpoint("unplaced-after-leave");

/**
 * Generated sample seed for chat multiplexed `messages`, hub `presence`, and AI `reply`.
 */
export const chatStreamsSamples = samplesOf({
  id: "chat-streams",
  story: Story.app(chatStreamsSetup, {
    id: "chat-streams/samples",
    fixtures: chatStreamFixtures,
    runRules,
  }),
  names: {
    setup: "chatStreamsSetup",
    fixtures: [
      "HistoryFake",
      "MessagesFake",
      "AssistantFake",
      "UploadsFake",
      "fakeChatMessages.layer(ChatMessagesStreamApi)",
      "fakeChatPresence.layer(PresenceStreamApi)",
      "fakeChatReply.layer(ReplyStreamApi)",
    ],
  },
  actors: { chatStreamsHub, generalStreamThread },
  servers: {},
  failures: [],
  landedFailures: [],
  values: {},
  controls: [
    fakeChatMessages.live({ thread: "general" }, { proof: "ok" }),
    fakeChatMessages.emit(
      { thread: "general" },
      { seq: 1, id: "m-1", author: "grace", text: "hi" },
    ),
    fakeChatPresence.live({ thread: "general" }, { proof: "ok" }),
    fakeChatPresence.emit({ thread: "general" }, { typing: ["grace"] }),
  ],
  steps: (story) =>
    story
      .ensure(chatStreamsHub)
      .ensure(generalStreamThread)
      .send(chatStreamsHub, HubWithStreams.E.Open({ thread: "general" }))
      .send(generalStreamThread, ThreadWithStreams.E.Join())
      .send(generalStreamThread, ThreadWithStreams.E.AskReply({ runId: "r1", prompt: "Hi" }))
      .send(generalStreamThread, ThreadWithStreams.E.StopReply()),
});

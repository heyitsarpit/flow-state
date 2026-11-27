import { Context, Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import {
  actorRef,
  app,
  definition,
  Feed,
  Flow,
  machine,
  runtimeSetup,
  stream,
} from "../../../src/index.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { ChatLive } from "../adapters/chat.ts";
import { UploadsLive } from "../adapters/uploads.ts";
import { HistoryFake, MessagesFake, AssistantFake, UploadsFake } from "../server/layer.ts";
import { history } from "../operations/reads.ts";
import { ask, deleteMessage, send } from "../operations/writes.ts";
import { Message } from "../services.ts";
import { Account } from "../machines/account.ts";
import { AccountMachine } from "../machines/account.ts";
import { Composer } from "../machines/composer.ts";
import type { ChatStreamError } from "./errors.ts";
import {
  chatReplyStream,
  ReplyChunk,
  ReplyStreamApi,
  ReplyStreamHttpLive,
} from "./reply-stream.ts";

/**
 * Failure raised by chat streams and catch-up requests.
 */
export { ChatStreamError } from "./errors.ts";

/**
 * Normalized AI reply chunk schema, port, adapter, and contract.
 */
export {
  chatReplyStream,
  ReplyChunk,
  ReplyStreamApi,
  ReplyStreamHttpLive,
} from "./reply-stream.ts";

/**
 * One streamed chat message delivered with its monotonic sequence cursor.
 */
export const StreamedChatMessage = Schema.Struct({
  seq: Schema.Number,
  id: Schema.String,
  author: Schema.String,
  text: Schema.String,
});

/**
 * Thread typing/presence snapshot pushed from the chat presence channel.
 */
export const PresenceState = Schema.Struct({
  typing: Schema.Array(Schema.String),
});

/**
 * Port streaming thread messages and catch-up pages.
 */
export class ChatMessagesStreamApi extends Context.Service<
  ChatMessagesStreamApi,
  {
    readonly subscribe: (input: {
      readonly thread: string;
      readonly from: Option.Option<number>;
    }) => Stream.Stream<typeof StreamedChatMessage.Type | Feed.Signal<number>, ChatStreamError>;
    readonly catchUp: (input: {
      readonly thread: string;
      readonly from: Option.Option<number>;
      readonly next: Option.Option<string>;
    }) => Effect.Effect<
      Feed.CatchUpResult<typeof StreamedChatMessage.Type, number>,
      ChatStreamError
    >;
  }
>()("flow-state-v3/fixtures/chat/ChatMessagesStreamApi") {}

/**
 * Port streaming latest typing presence per thread.
 */
export class PresenceStreamApi extends Context.Service<
  PresenceStreamApi,
  {
    readonly watch: (input: {
      readonly thread: string;
    }) => Stream.Stream<typeof PresenceState.Type | Feed.Signal, ChatStreamError>;
  }
>()("flow-state-v3/fixtures/chat/PresenceStreamApi") {}

/**
 * Fallback live layers for thread message and presence WebSocket/SSE streams.
 */
export const ChatStreamsLive = Layer.merge(
  Layer.succeed(ChatMessagesStreamApi, {
    subscribe: () => Stream.succeed(Feed.live({ proof: "live" })),
    catchUp: ({ from }) =>
      Effect.succeed(
        Feed.done({
          items: [],
          proof: "caught-up",
          through: Option.getOrElse(from, () => 0),
        }),
      ),
  }),
  Layer.succeed(PresenceStreamApi, {
    watch: () => Stream.succeed(Feed.live({ proof: "live" })),
  }),
);

/**
 * Positioned `"every"` stream of thread messages with catch-up, reconnect schedule, and idle detection.
 */
export const chatMessagesStream = stream({
  id: "Chat/messages",
  input: { thread: Schema.String },
  output: StreamedChatMessage,
  key: ["thread"],
  services: [ChatMessagesStreamApi],
  delivers: "every",
  position: "seq",
  reconnect: {
    while: (err) => err.reason !== "ai-error",
    schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(2), attempts: 2 },
  },
  idleTime: Duration.seconds(10),
  subscribe: (input, { from }) =>
    Stream.unwrap(
      Effect.map(ChatMessagesStreamApi, (api) =>
        api.subscribe({ thread: input.thread, from: Option.fromUndefinedOr(from) }),
      ),
    ),
  catchUp: (input, { from, next }) =>
    ChatMessagesStreamApi.use((api) =>
      api.catchUp({
        thread: input.thread,
        from: Option.fromUndefinedOr(from),
        next: Option.fromUndefinedOr(next),
      }),
    ),
});

/**
 * Latest-value typing presence stream per thread.
 */
export const chatPresenceStream = stream({
  id: "Chat/presence",
  input: { thread: Schema.String },
  output: PresenceState,
  key: ["thread"],
  services: [PresenceStreamApi],
  delivers: "latest",
  subscribe: (input) => Stream.unwrap(Effect.map(PresenceStreamApi, (api) => api.watch(input))),
});

/**
 * Thread definition extended with `messages`, `presence`, and AI `reply` streams.
 */
export const ThreadWithStreams = definition({
  id: "Chat/ThreadWithStreams",
  persist: true,
  states: ["JOINING", "READY"],
  events: {
    Join: {},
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
    PresenceUpdated: { typing: Schema.Array(Schema.String) },
    PresenceFailed: { why: Schema.String },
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
    typing: Flow.initial(Schema.Array(Schema.String), []),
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
    presence: chatPresenceStream.outcomes({
      value: E.PresenceUpdated.from((p) => ({ typing: p.typing })),
      failure: {
        ChatStreamError: E.PresenceFailed.from((e) => ({ why: e.message })),
        Closed: E.PresenceFailed.from(() => ({ why: "Closed" })),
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
 * Thread machine subscribing to `messages`, `presence`, and optional AI `reply`, plus deterministic poison-pill defect guard for mid-batch `Refused` testing.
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
        O.presence.subscribe(({ memory }) => ({ thread: memory.thread })),
        O.reply.subscribe(
          ({ memory }) => ({
            thread: memory.thread,
            runId: memory.activeRunId,
            prompt: memory.activePrompt,
          }),
          { when: ({ memory }) => memory.activeRunId !== "" },
        ),
      ],
    },
  },
  on: {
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
    PresenceUpdated: { updateMemory: ({ event }) => ({ typing: event.typing }) },
    PresenceFailed: {
      updateMemory: ({ event }) => ({ typing: [], notice: `presence:${event.why}` }),
    },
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
 * General thread actor ref for `ThreadWithStreamsMachine`.
 */
export const generalStreamThread = actorRef(ThreadWithStreamsMachine, { thread: "general" });

/**
 * Chat app extended with messages, presence, and AI reply streams.
 */
export const chatStreamsApp = app({
  id: "chat-streams",
  machines: {
    account: AccountMachine,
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
  scope: "chat-streams",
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

/**
 * Story: retry budget exhausts -> `Flapping`, resets attempt counter only after data (`Q5 A`), and restores on `Fake.network.online()`.
 */
export const chatMessagesFlappingStory = Story.app(chatStreamsSetup, {
  id: "chat/messages-flapping-restore",
  fixtures: [
    HistoryFake,
    MessagesFake,
    AssistantFake,
    UploadsFake,
    fakeChatMessages.layer(ChatMessagesStreamApi),
    fakeChatPresence.layer(PresenceStreamApi),
    fakeChatReply.layer(ReplyStreamApi),
  ],
  runRules: [],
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
 * Story of wrong ending: a mid-batch `Change.Refused` halts before the offending item (`bookmark.at` stays `#0`) without emitting `AckStreamPull` (`Streams I8`, `R12`).
 */
export const chatPoisonPillRefusedStory = Story.app(chatStreamsSetup, {
  id: "chat/messages-poison-pill-refused",
  fixtures: [
    HistoryFake,
    MessagesFake,
    AssistantFake,
    UploadsFake,
    fakeChatMessages.layer(ChatMessagesStreamApi),
    fakeChatPresence.layer(PresenceStreamApi),
    fakeChatReply.layer(ReplyStreamApi),
  ],
  runRules: [],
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

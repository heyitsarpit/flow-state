import { Layer } from "effect";
import { MessagesLive } from "../domain/messages-adapter.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../../src/index.ts";
import { Fake } from "../../../src/host/testing/index.ts";
import { ChatLive } from "../adapters/chat.ts";
import { UploadsLive } from "../adapters/uploads.ts";
import { chatGrownApp, general, hub, me } from "../app.ts";
import { chatMessagesStream, chatPresenceStream, ChatStreamsLive } from "./adapters.ts";
import { PresenceMonitorMachine } from "./presence.ts";
import { chatReplyStream, ReplyStreamHttpLive } from "./reply-stream.ts";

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

export { ChatPresenceTrait, PresenceMonitor, PresenceMonitorMachine } from "./presence.ts";

export {
  chatReplyStream,
  ReplyChunk,
  ReplyStreamApi,
  ReplyStreamHttpLive,
} from "./reply-stream.ts";

/**
 * Chat user actor ref.
 */
export const chatStreamsMe = me;

/**
 * Sidebar hub actor ref hosting `ChatPresenceTrait`.
 */
export const chatStreamsHub = hub;

/**
 * Direct-thread presence monitor actor ref.
 */
export const dmPresenceMonitor = actorRef(PresenceMonitorMachine, "dm");

/**
 * The general thread, whose pushed messages, audit copy and streamed replies the Stories drive.
 */
export const generalStreamThread = general;

/**
 * The grown chat app with the presence monitor beside it, under the chat app id.
 */
export const chatStreamsApp = app({
  id: "chat",
  machines: {
    ...chatGrownApp.machines,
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

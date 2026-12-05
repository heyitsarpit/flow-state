import { Layer } from "effect";
import { ReplyStreamHttpLive } from "./streams/reply-stream.ts";
import { ChatStreamsLive } from "./streams/adapters.ts";
import { MessagesLive } from "./domain/messages-adapter.ts";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { ChatLive } from "./adapters/chat.ts";
import { UploadsLive } from "./adapters/uploads.ts";
import { AccountMachine } from "./machines/account.ts";
import { AttachmentMachine } from "./machines/attachment.ts";
import { HubMachine } from "./machines/hub.ts";
import { ThreadMachine } from "./machines/thread.ts";

/**
 * The signed-in account.
 */
export const me = actorRef(AccountMachine, "me");

/**
 * The sidebar.
 */
export const hub = actorRef(HubMachine, "hub");

/**
 * The general thread, with its composer.
 */
export const general = actorRef(ThreadMachine, { thread: "general" });

/**
 * The chat app grown with composers: every machine of the chat fixture, under the same app id.
 */
export const chatComposerApp = app({
  id: "chat",
  machines: {
    account: AccountMachine,
    hub: { machine: HubMachine, context: { who: me } },
    thread: { machine: ThreadMachine, context: { author: me } },
    attachment: AttachmentMachine,
  },
});

/**
 * The grown app's real setup: the chat and uploads servers over HTTP, persisted, each capture
 * written at once.
 */
export const chatComposerSetup = runtimeSetup({
  app: chatComposerApp,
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

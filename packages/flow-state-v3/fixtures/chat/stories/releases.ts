import { UploadsLive } from "../adapters/uploads.ts";
import { ReplyStreamHttpLive } from "../streams/reply-stream.ts";
import { chatDomainFakes } from "../server/domain-fakes.ts";
import { ChatStreamsLive } from "../streams/adapters.ts";
import { MessagesLive } from "../domain/messages-adapter.ts";
import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { ChatLive } from "../adapters/chat.ts";
import { me } from "../app.ts";
import { Account } from "../machines/account.ts";
import { AssistantFake, UploadsFake } from "../server/layer.ts";
import { chatStory } from "./usual.ts";

/**
 * The account of a release for shared computers: who is signed in is not kept on the device.
 */
export const SessionAccount = definition({
  id: "Chat/Account",
  persist: false,
  states: ["SIGNED_OUT", "SIGNED_IN"],
  events: { SignIn: { who: Schema.String }, SignOut: {} },
  memory: { who: Flow.initial(Schema.String, "") },
});

/**
 * The shared-computer account: signing in names the user for this visit only.
 */
export const SessionAccountMachine = machine(SessionAccount, ({ S }) => ({
  default: S.SIGNED_OUT,
  states: {
    SIGNED_OUT: {
      on: {
        SignIn: { target: S.SIGNED_IN, updateMemory: ({ event }) => ({ who: event.who }) },
      },
    },
    SIGNED_IN: { on: { SignOut: { target: S.SIGNED_OUT, updateMemory: () => ({ who: "" }) } } },
  },
}));

/**
 * The shared-computer release's real setup: the chat service over HTTP, persisted for the rest of
 * the app, each capture written at once.
 */
export const sharedComputerSetup = runtimeSetup({
  app: app({ id: "chat", machines: { account: SessionAccountMachine } }),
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
 * The shared-computer release's account.
 */
export const sessionMe = actorRef(SessionAccountMachine, "me");

/**
 * The shared-computer release over the store a release left, as a Story with no steps yet.
 */
export const sharedComputerOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(sharedComputerSetup, {
    id,
    fixtures: [AssistantFake, UploadsFake, ...chatDomainFakes],
    runRules,
  })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * Ada signs in under the first release, which keeps who is signed in.
 */
export const adaKept = chatStory("chat/release-signed-in")
  .ensure(me)
  .send(me, Account.E.SignIn({ who: "ada" }))
  .checkpoint("signed in");

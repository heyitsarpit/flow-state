import { Layer } from "effect";
import { ReplyStreamHttpLive } from "../streams/reply-stream.ts";
import { chatDomainFakes } from "../server/domain-fakes.ts";
import { ChatStreamsLive } from "../streams/adapters.ts";
import { MessagesLive } from "../domain/messages-adapter.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { actorRef, app, runtimeSetup } from "../../../src/index.ts";
import { ChatLive } from "../adapters/chat.ts";
import { UploadsLive } from "../adapters/uploads.ts";
import { Account, AccountMachine } from "../machines/account.ts";
import { AttachmentMachine } from "../machines/attachment.ts";
import { HubMachine } from "../machines/hub.ts";
import { AssistantFake, UploadsFake } from "../server/layer.ts";
import { Uploads } from "../server/uploads.ts";
import { beforeComposerSetup, generalBeforeComposer } from "./before-composer.ts";
import { chatComposerSetup, general, hub, me } from "../grown-app.ts";
import { Thread } from "../machines/thread.ts";
import { ResetThread, ResetThreadMachine } from "../machines/thread-release.ts";

/**
 * The grown chat app over its port fakes: every composer Story starts here.
 */
export const composerStory = (id: string) =>
  Story.app(chatComposerSetup, {
    id,
    fixtures: [AssistantFake, UploadsFake, ...chatDomainFakes],
    runRules,
  });

/**
 * Ada signed in, in the general thread, writing a message with a photo on its way up.
 */
export const writing = (id: string) =>
  composerStory(id)
    .ensure(me)
    .send(me, Account.E.SignIn({ who: "ada" }))
    .ensure(hub)
    .ensure(general)
    .send(general, Thread.E.Join())
    .send(general, Thread.E.Type({ text: "Lunch at noon?" }))
    .world(Uploads.chunk.hold())
    .send(general, Thread.E.Attach({ ref: "photo", chunks: 2 }));

/**
 * Two attachments go up while Ada writes; the second is removed, so its upload is stopped on the
 * wire; the first finishes.
 */
export const composerUsual = writing("chat/composer-usual")
  .world(Uploads.chunk.hold())
  .send(general, Thread.E.Attach({ ref: "menu", chunks: 3 }))
  .checkpoint("attached")
  .send(general, Thread.E.Detach({ ref: "menu" }))
  .checkpoint("detached")
  .world(Uploads.chunk.release())
  .checkpoint("sent");

/**
 * Ada starts replying to a message: the thread's composer is left, so it hands its text back as
 * the thread's draft and its photo's upload is stopped; the reply's composer starts empty. Back
 * to the thread, its composer starts from the draft, and the reply's text is kept as its draft.
 */
export const composerReplied = writing("chat/composer-replied")
  .send(general, Thread.E.Reply({ to: "m-7" }))
  .checkpoint("replying")
  .send(general, Thread.E.Type({ text: "Yes, see you" }))
  .send(general, Thread.E.Reply({ to: "" }))
  .checkpoint("back");

/**
 * Stopping all stops each attachment's upload, every one of them, in the order attached.
 */
export const composerStopAll = writing("chat/composer-stop-all")
  .world(Uploads.chunk.hold())
  .send(general, Thread.E.Attach({ ref: "menu", chunks: 3 }))
  .world(Uploads.chunk.hold())
  .send(general, Thread.E.Attach({ ref: "map", chunks: 1 }))
  .send(general, Thread.E.StopAll())
  .checkpoint("stopped");

/**
 * Discarding clears the text and drops every attachment, so each upload is stopped; no draft is
 * handed back, since the composer stays.
 */
export const composerDiscarded = writing("chat/composer-discarded")
  .world(Uploads.chunk.hold())
  .send(general, Thread.E.Attach({ ref: "menu", chunks: 3 }))
  .send(general, Thread.E.Discard())
  .checkpoint("discarded");

/**
 * The thread is disposed while Ada writes: no draft is handed back, since the thread itself ends,
 * and the photo's upload, whose cancel its attachment lists, is stopped on the wire.
 */
export const composerDisposed = writing("chat/composer-disposed")
  .dispose(general)
  .checkpoint("disposed");

/**
 * A reload while the photo goes up: the composer comes back with its text and its attachment, and
 * nothing is handed back or released.
 */
export const composerReloaded = writing("chat/composer-reloaded")
  .checkpoint("writing")
  .reload()
  .checkpoint("reloaded")
  .send(general, Thread.E.Reply({ to: "m-7" }))
  .reload()
  .checkpoint("replying reloaded");

/**
 * The photo's upload is lost on the wire, so its end is unknown; retrying all sends it again, from
 * the photo's own attachment, while the menu, sent, has nothing to send again.
 */
export const photoRetried = writing("chat/photo-retried")
  .world(Uploads.chunk.lose())
  .send(general, Thread.E.Attach({ ref: "menu", chunks: 1 }))
  .checkpoint("lost")
  .send(general, Thread.E.RetryAll())
  .checkpoint("retried");

/**
 * Twelve attachments on a composer that places ten: the last two get no upload.
 */
export const composerFull = Array.from({ length: 11 }, (_, n) => `f${String(n)}`)
  .reduce(
    (story, ref) => story.send(general, Thread.E.Attach({ ref, chunks: 1 })),
    writing("chat/composer-full"),
  )
  .checkpoint("full");

/**
 * The photo is removed while on its way up, so its upload is stopped, and attached again at once:
 * the new attachment sits where the old one did and hears how the old upload ended.
 */
export const photoReattached = writing("chat/photo-reattached")
  .send(general, Thread.E.Detach({ ref: "photo" }))
  .checkpoint("detached")
  .send(general, Thread.E.Attach({ ref: "photo", chunks: 2 }))
  .checkpoint("reattached");

/**
 * The thread is disposed while a file waits for the store to take its upload, so the upload ends
 * never sent; after a reload the file is attached again at the same place and hears how the old
 * upload ended, as an attachment does without the reload.
 */
export const uploadDisposedReattached = composerStory("chat/upload-disposed-reattached")
  .ensure(me)
  .ensure(general)
  .world(Fake.storage.hold())
  .send(general, Thread.E.Attach({ ref: "b", chunks: 3 }))
  .dispose(general)
  .dispose(me)
  .world(Fake.storage.release())
  .reload()
  .ensure(me)
  .ensure(general)
  .checkpoint("booted")
  .send(general, Thread.E.Attach({ ref: "b", chunks: 1 }))
  .checkpoint("reattached");

/**
 * The thread's first release, which has no composer, over the store this release left with the
 * photo on its way up: the composer and its uploads are no longer declared.
 */
export const composerDropped = (stored: ReadonlyMap<string, string>) =>
  Story.app(beforeComposerSetup, {
    id: "chat/composer-dropped",
    fixtures: [AssistantFake, ...chatDomainFakes],
    runRules,
  })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false })
    .ensure(me)
    .ensure(generalBeforeComposer)
    .checkpoint("booted");

/**
 * The later release's setup, under the chat's app id and scope.
 */
export const chatResetSetup = runtimeSetup({
  app: app({
    id: "chat",
    machines: {
      account: AccountMachine,
      hub: { machine: HubMachine, context: { who: me } },
      thread: { machine: ResetThreadMachine, context: { author: me } },
      attachment: AttachmentMachine,
    },
  }),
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
 * The general thread under the later release.
 */
export const resetGeneral = actorRef(ResetThreadMachine, { thread: "general" });

/**
 * The earlier release saves a composer with text and a photo on its way up.
 */
export const savedWriting = writing("chat/composer-saved").checkpoint("saved");

/**
 * The later release over the store the earlier one left: the composer's reset value is taken again
 * at the boot, differs, and the composer resets before anything else reaches the thread; its text
 * is dropped, and the boot says so.
 */
export const resetAtBoot = (stored: ReadonlyMap<string, string>) =>
  Story.app(chatResetSetup, {
    id: "chat/composer-reset-at-boot",
    fixtures: [AssistantFake, UploadsFake, ...chatDomainFakes],
    runRules,
  })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false })
    .ensure(me)
    .ensure(resetGeneral)
    .checkpoint("booted")
    .send(resetGeneral, ResetThread.E.Type({ text: "Still there?" }))
    .checkpoint("typed");

/**
 * Every composer Story, by name.
 */
export const composerStories = {
  composerUsual,
  composerReplied,
  composerStopAll,
  composerDiscarded,
  composerDisposed,
  composerReloaded,
  composerFull,
  photoReattached,
  photoRetried,
  uploadDisposedReattached,
};

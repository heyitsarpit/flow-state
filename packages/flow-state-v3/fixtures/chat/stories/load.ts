import { Fake, Story } from "../../../src/host/testing/index.ts";
import { chatDomainFakes } from "../server/domain-fakes.ts";
import { runRules } from "../../rules.ts";
import { chatSetup, general, hub, me, random, threadOf } from "../app.ts";
import { Account } from "../machines/account.ts";
import { Hub } from "../machines/hub.ts";
import { Thread } from "../machines/thread.ts";
import { Messages } from "../domain/messages-server.ts";
import { AssistantFake, UploadsFake } from "../server/layer.ts";
import { longSend } from "./samples.ts";
import { chatStory, signedIn } from "./usual.ts";

/**
 * The stress run the chat samples print from seed 36: sign-outs mid-send, reloads that drop held
 * writes or land them, a forgotten thread, a refused store load and an offline spell.
 */
export const seededStress = Story.app(chatSetup, {
  id: "chat/stress-36",
  fixtures: [AssistantFake, UploadsFake, ...chatDomainFakes],
  runRules,
})
  .world(Messages.undoLinks({ working: false }))
  .ensure(me)
  .world(Fake.storage.hold())
  .ensure(hub)
  .ensure(general)
  .ensure(random)
  .send(hub, Hub.E.Open({ thread: "general" }))
  .send(hub, Hub.E.Open({ thread: "general" }))
  .hide()
  .world(Messages.undoLinks({ working: true }))
  .send(me, Account.E.SignIn({ who: "ada" }))
  .send(hub, Hub.E.Open({ thread: "random" }))
  .world(Messages.page.hold(), Messages.page.cleanup("dies"))
  .send(hub, Hub.E.Open({ thread: "general" }))
  .show()
  .send(general, Thread.E.Send({ clientId: "", text: "hello" }))
  .reload({ reattach: false })
  .hide()
  .send(random, Thread.E.Posted())
  .send(hub, Hub.E.Open({ thread: "random" }))
  .send(me, Account.E.SignOut())
  .send(me, Account.E.SignOut())
  .send(hub, Hub.E.Open({ thread: "random" }))
  .send(general, Thread.E.Join())
  .show()
  .send(general, Thread.E.Delete({ messageId: "" }))
  .send(general, longSend)
  .world(Fake.network.offline())
  .hide()
  .dispose(general, { how: "forget" })
  .world(Messages.post({ thread: "general", id: "m-grace", author: "grace", text: "lunch?" }))
  .send(general, Thread.E.LetGo({ messageId: "m-1" }))
  .freeze()
  .resume()
  .disposeRuntime()
  .reload()
  .advance("7 millis")
  .send(me, Account.E.SignOut())
  .advance("20 millis")
  .send(hub, Hub.E.Open({ thread: "random" }))
  .advance("3 millis")
  .send(hub, Hub.E.Open({ thread: "random" }))
  .send(general, Thread.E.Send({ clientId: "c-1", text: "hello" }))
  .advance("16 millis")
  .send(general, Thread.E.Unsend())
  .send(me, Account.E.SignOut())
  .send(me, Account.E.SignIn({ who: "ada" }))
  .send(hub, Hub.E.Open({ thread: "general" }))
  .send(general, Thread.E.Send({ clientId: "c-2", text: "" }))
  .send(general, longSend)
  .send(general, longSend)
  .send(random, Thread.E.Join())
  .send(general, longSend)
  .advance("5 millis")
  .send(hub, Hub.E.Open({ thread: "" }))
  .advance("2 millis")
  .send(general, Thread.E.Delete({ messageId: "m-1" }))
  .advance("17 millis")
  .send(general, Thread.E.LetGo({ messageId: "m-1" }))
  .hide()
  .send(me, Account.E.SignIn({ who: "ada" }))
  .advance("18 millis")
  .send(general, Thread.E.Leave())
  .send(hub, Hub.E.Open({ thread: "" }))
  .send(general, Thread.E.Resend())
  .send(general, Thread.E.Refresh())
  .send(me, Account.E.SignOut())
  .send(general, Thread.E.Unsend())
  .world(Fake.storage.refuseLoad())
  .reload({ reattach: false })
  .advance("4 millis")
  .send(me, Account.E.SignIn({ who: "ada" }))
  .advance("10 millis")
  .send(hub, Hub.E.Open({ thread: "general" }))
  .send(general, Thread.E.Join())
  .send(general, Thread.E.Send({ clientId: "c-1", text: "" }))
  .hide()
  .show()
  .send(general, Thread.E.Resend())
  .hide()
  .send(hub, Hub.E.Open({ thread: "general" }))
  .send(random, Thread.E.Posted())
  .send(general, Thread.E.Delete({ messageId: "m-1" }))
  .send(hub, Hub.E.Open({ thread: "general" }))
  .send(me, Account.E.SignOut())
  .advance("20 millis")
  .send(general, Thread.E.Posted())
  .send(general, Thread.E.Resend())
  .show()
  .send(me, Account.E.SignIn({ who: "ada" }))
  .advance("15 millis")
  .send(me, Account.E.SignIn({ who: "ada" }))
  .send(general, Thread.E.Ask({ question: "when is standup" }))
  .send(general, longSend)
  .advance("8 millis")
  .send(general, Thread.E.Send({ clientId: "c-2", text: "" }))
  .hide()
  .advance("7 millis")
  .send(general, Thread.E.Delete({ messageId: "" }))
  .send(me, Account.E.SignIn({ who: "ada" }))
  .send(general, Thread.E.Posted())
  .advance("15 millis")
  .show()
  .advance("15 millis")
  .hide()
  .advance("56458 millis")
  .world(Fake.network.online())
  .advance("2 minutes")
  .world(Messages.page.release())
  .advance("2 minutes")
  .advance("2 minutes");

/**
 * Sends in one burst while the first is on the wire, a first guess the bench re-measures.
 */
export const BURST = 100;

/**
 * Threads that read their history at once, a first guess the bench re-measures.
 */
export const THREADS = 64;

/**
 * Ada sends {@link BURST} messages while the first is held: they go one at a time, in order, and
 * each takes its own server id.
 */
export const sendBurst = Array.from({ length: BURST }, (_, n) => n)
  .reduce(
    (story, n) =>
      story.send(general, Thread.E.Send({ clientId: `c-${String(n)}`, text: `line ${String(n)}` })),
    signedIn(chatStory("chat/stress-send-burst"))
      .send(general, Thread.E.Join())
      .world(Messages.send.hold()),
  )
  .checkpoint("queued")
  .world(Messages.send.release())
  .checkpoint("sent");

/**
 * {@link THREADS} threads, each opened by the sidebar and joined by its own thread while every read
 * is held: one read per thread, shared by the two.
 */
export const manyThreads = Array.from({ length: THREADS }, (_, n) => threadOf(n))
  .reduce(
    (story, thread, n) =>
      story
        .ensure(thread)
        .world(Messages.page.hold())
        .send(hub, Hub.E.Open({ thread: `t-${String(n)}` }))
        .send(thread, Thread.E.Join()),
    signedIn(chatStory("chat/stress-many-threads")),
  )
  .checkpoint("reading")
  .world(...Array.from({ length: THREADS }, () => Messages.page.release()))
  .checkpoint("read");

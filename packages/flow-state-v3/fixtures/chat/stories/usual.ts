import { Duration } from "effect";
import { chatDomainFakes, fakePushed } from "../server/domain-fakes.ts";
import { ChatMessagesStreamApi, PresenceStreamApi } from "../streams/adapters.ts";
import { fakeChatPresence, fakeChatReply } from "../streams/chat-streams.ts";
import { ReplyStreamApi } from "../streams/reply-stream.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { RuntimeDefaults } from "../../../src/index.ts";
import { chatSetup, general, hub, me, random } from "../app.ts";
import { Account } from "../machines/account.ts";
import { Hub } from "../machines/hub.ts";
import { Thread } from "../machines/thread.ts";
import { Chat } from "../server/chat.ts";
import { Messages, ThreadMessagesFakeSteadfast } from "../domain/messages-server.ts";
import { AssistantFake, UploadsFake } from "../server/layer.ts";

// The server's first messages: `general` starts with two from grace.
const greeted = [
  Messages.post({ thread: "general", id: "m-1", author: "grace", text: "morning" }),
  Messages.post({ thread: "general", id: "m-2", author: "grace", text: "standup at ten" }),
];

/**
 * The chat app over its port fakes, `general` holding grace's two messages, with no steps yet.
 */
export const chatStory = (id: string) =>
  Story.app(chatSetup, {
    id,
    fixtures: [AssistantFake, UploadsFake, ...chatDomainFakes],
    runRules,
  }).world(...greeted);

/**
 * Ada signed in, with the sidebar and the general thread open.
 */
export const signedIn = (story: ReturnType<typeof chatStory>) =>
  story
    .ensure(me)
    .send(me, Account.E.SignIn({ who: "ada" }))
    .ensure(hub)
    .ensure(general);

const joined = (id: string) =>
  signedIn(chatStory(id)).send(general, Thread.E.Join()).checkpoint("joined");

/**
 * The sidebar and the thread open `general` while its history is on the wire for 20 seconds, so
 * both wait on one read; a message Ada sends is pending at once and joins the history once the
 * server answers; joining again ten seconds after the history landed (30 after it was asked) shows what
 * was read, and joining once it is 40 seconds old reads it again.
 */
export const usual = signedIn(chatStory("chat/usual"))
  .world(Messages.page.hold())
  .send(hub, Hub.E.Open({ thread: "general" }))
  .send(general, Thread.E.Join())
  .checkpoint("joining")
  .advance("20 seconds")
  .world(Messages.page.release())
  .checkpoint("joined")
  .send(general, Thread.E.Send({ clientId: "c-1", text: "hello" }))
  .checkpoint("sent")
  .advance("10 seconds")
  .send(general, Thread.E.Join())
  .checkpoint("joined again")
  .advance("30 seconds")
  .send(general, Thread.E.Join())
  .checkpoint("stale");

/**
 * Two threads read at once are two reads; the sidebar opening one of them joins that one's read.
 */
export const twoThreads = signedIn(chatStory("chat/two-threads"))
  .ensure(random)
  .world(Messages.page.hold(), Messages.page.hold())
  .send(general, Thread.E.Join())
  .send(random, Thread.E.Join())
  .send(hub, Hub.E.Open({ thread: "general" }))
  .checkpoint("reading")
  .world(Messages.page.release(), Messages.page.release())
  .checkpoint("read");

/**
 * The thread is closed while the sidebar still waits on the same history: the read goes on and the
 * sidebar shows its preview.
 */
export const oneReaderLeft = signedIn(chatStory("chat/one-reader-left"))
  .world(Messages.page.hold())
  .send(hub, Hub.E.Open({ thread: "general" }))
  .send(general, Thread.E.Join())
  .dispose(general)
  .checkpoint("one left")
  .world(Messages.page.release())
  .checkpoint("answered");

/**
 * The thread asks first and the sidebar joins its read; the thread, which started the read, is
 * closed: the read belongs to its entry, so it goes on and the sidebar shows its preview.
 */
export const firstReaderLeft = signedIn(chatStory("chat/first-reader-left"))
  .world(Messages.page.hold())
  .send(general, Thread.E.Join())
  .send(hub, Hub.E.Open({ thread: "general" }))
  .dispose(general)
  .checkpoint("one left")
  .world(Messages.page.release())
  .checkpoint("answered");

/**
 * The thread is closed, then the sidebar opens another thread: nobody waits on `general`'s history
 * any more, so its read is stopped.
 */
export const noReaderLeft = signedIn(chatStory("chat/no-reader-left"))
  .world(Messages.page.hold())
  .send(hub, Hub.E.Open({ thread: "general" }))
  .send(general, Thread.E.Join())
  .dispose(general)
  .send(hub, Hub.E.Open({ thread: "random" }))
  .checkpoint("none left")
  .world(Messages.page.release())
  .checkpoint("released");

/**
 * Deleting a message whose undo link the server garbles: the mapper throws, so its row is tried
 * once more and then kept, with an issue. A second message deleted with a working link is heard,
 * and the first one's issue stays. Letting the first go clears it.
 */
export const deleteBadUndo = joined("chat/delete-bad-undo")
  .world(Messages.undoLinks({ working: false }))
  .send(general, Thread.E.Delete({ messageId: "m-1" }))
  .checkpoint("kept")
  .world(Messages.undoLinks({ working: true }))
  .send(general, Thread.E.Delete({ messageId: "m-2" }))
  .checkpoint("other deleted")
  .send(general, Thread.E.LetGo({ messageId: "m-1" }))
  .checkpoint("let go");

/**
 * Deleting a message the server no longer has fails Gone, naming the message from the delete's own
 * key.
 */
export const deleteGone = joined("chat/delete-gone")
  .send(general, Thread.E.Delete({ messageId: "m-9" }))
  .checkpoint("gone");

/**
 * A message whose answer is lost is unsure; Ada resends it twice, the page reloading between the
 * two, and each answer is lost again; a third resend is declined, since it was tried twice.
 */
export const resendLimit = joined("chat/resend-limit")
  .world(Messages.send.drop({ at: "response" }))
  .send(general, Thread.E.Send({ clientId: "c-1", text: "are you there" }))
  .checkpoint("unsure")
  .world(Messages.send.drop({ at: "response" }))
  .send(general, Thread.E.Resend())
  .checkpoint("resent once")
  .reload()
  .checkpoint("reloaded")
  .world(Messages.send.drop({ at: "response" }))
  .send(general, Thread.E.Resend())
  .checkpoint("resent twice")
  .send(general, Thread.E.Resend())
  .checkpoint("limit");

/**
 * A message deleted, the page reloaded, and a second message deleted: each delete carries its own
 * key.
 */
export const newDeleteAfterReload = joined("chat/new-delete-after-reload")
  .send(general, Thread.E.Delete({ messageId: "m-1" }))
  .reload()
  .send(general, Thread.E.Delete({ messageId: "m-2" }))
  .checkpoint("deleted");

/**
 * Two questions in a row while the assistant answers the first: the second is not sent.
 */
export const askTwice = joined("chat/ask-twice")
  .world(Chat.ask.hold())
  .send(general, Thread.E.Ask({ question: "when is standup" }))
  .send(general, Thread.E.Ask({ question: "where" }))
  .checkpoint("refused")
  .world(Chat.ask.release())
  .checkpoint("answered");

/**
 * The sidebar opens `general` over a network that never stops a read once sent, then `random`, so
 * `general`'s read is told to stop and goes on; opening `general` again holds its key. No issue
 * shows before the Runtime's disposal bound, one shows once it passes, and none once that read
 * ends.
 */
export const releaseOverdue = signedIn(
  Story.app(chatSetup, {
    id: "chat/release-overdue",
    fixtures: [
      AssistantFake,
      UploadsFake,
      ThreadMessagesFakeSteadfast,
      ...chatDomainFakes.slice(1),
    ],
    runRules,
  }).world(...greeted),
)
  .world(Messages.page.hold())
  .send(hub, Hub.E.Open({ thread: "general" }))
  .send(hub, Hub.E.Open({ thread: "random" }))
  .send(hub, Hub.E.Open({ thread: "general" }))
  .checkpoint("released")
  .advance(Duration.subtract(RuntimeDefaults.disposalBound, Duration.millis(1)))
  .checkpoint("before bound")
  .advance("1 milli")
  .checkpoint("past bound")
  .world(Messages.page.release())
  .checkpoint("ended");

/**
 * Ada sends a message while its answer is held, and the sidebar opens `general` five seconds later:
 * the message is pending in the thread, shown apart from the history, so the preview, served from
 * the fresh history with no request, is the server's last message; once the server answers, the
 * message joins the history and leaves pending.
 */
export const echoInPreview = joined("chat/echo-in-preview")
  .world(Messages.send.hold())
  .send(general, Thread.E.Send({ clientId: "c-1", text: "hello" }))
  .advance("5 seconds")
  .send(hub, Hub.E.Open({ thread: "general" }))
  .checkpoint("previewed")
  .world(Messages.send.release())
  .checkpoint("sent");

/**
 * A held send is taken back before the server answers, then the sidebar opens the thread: nothing
 * is pending, and the preview is the last message the server has.
 */
export const unsentEcho = joined("chat/unsent-echo")
  .world(Messages.send.hold())
  .send(general, Thread.E.Send({ clientId: "c-1", text: "hello" }))
  .send(general, Thread.E.Unsend())
  .advance("5 seconds")
  .send(hub, Hub.E.Open({ thread: "general" }))
  .checkpoint("previewed");

/**
 * Joining while the history is held; grace posts and the push says so before the answer comes:
 * the thread must show grace's post from the trailing read, not the answer asked before it.
 */
export const postedMidRead = signedIn(chatStory("chat/posted-mid-read"))
  .world(Messages.page.hold())
  .send(general, Thread.E.Join())
  .world(Messages.post({ thread: "general", id: "m-lunch", author: "grace", text: "lunch?" }))
  .send(general, Thread.E.Posted())
  .checkpoint("posted")
  .world(Messages.page.release())
  .checkpoint("joined");

/**
 * A send's answer is lost while a history read is held; grace's post is heard, then the sidebar
 * opens the thread: it must hear a read asked after the post.
 */
export const unsureThenPosted = joined("chat/unsure-then-posted")
  .world(Messages.page.hold())
  .world(Messages.send.drop({ at: "response" }))
  .send(general, Thread.E.Send({ clientId: "c-1", text: "are you there" }))
  .checkpoint("unsure")
  .send(general, Thread.E.Posted())
  .send(hub, Hub.E.Open({ thread: "general" }))
  .world(Messages.page.release())
  .checkpoint("previewed");

/**
 * Once the history has gone stale, page reads are held and a send is answered: its message leaves
 * pending at once, and the history's newest page, asked again for it, holds it once released.
 */
export const sentWritesHistory = joined("chat/sent-writes-history")
  .advance("31 seconds")
  .world(Messages.page.hold())
  .send(hub, Hub.E.Open({ thread: "general" }))
  .send(general, Thread.E.Send({ clientId: "c-1", text: "hello" }))
  .checkpoint("sent")
  .world(Messages.page.release())
  .checkpoint("landed");

/**
 * The history store is down when the thread joins, so its read dies: an issue on the thread's
 * history until a refresh, once the store is back, reads it.
 */
export const historyDown = signedIn(chatStory("chat/history-down"))
  .world(Messages.pagesDown({ down: true }))
  .send(general, Thread.E.Join())
  .checkpoint("died")
  .world(Messages.pagesDown({ down: false }))
  .send(general, Thread.E.Refresh())
  .checkpoint("read");

/**
 * A joined thread refreshes within the history's stale time, then leaves and the sidebar opens it:
 * a refresh reads again whatever its age, and leaving forgets the history, so the sidebar reads too.
 */
export const refreshAndLeave = joined("chat/refresh-and-leave")
  .world(Messages.post({ thread: "general", id: "m-lunch", author: "grace", text: "lunch?" }))
  .send(general, Thread.E.Refresh())
  .checkpoint("refreshed")
  .send(general, Thread.E.Leave())
  .send(hub, Hub.E.Open({ thread: "general" }))
  .checkpoint("reopened");

/**
 * The app booted without the messages service its history read lists, as a Layer whose type was
 * widened can: a type error where the type is kept, and refused at boot, by name, where it is not.
 */
export const missingHistory = () =>
  Story.app(chatSetup, {
    id: "chat/missing-history",
    // @ts-expect-error Operations O1: a setup that lacks a listed service does not compile
    fixtures: [
      AssistantFake,
      UploadsFake,
      fakePushed.layer(ChatMessagesStreamApi),
      fakeChatPresence.layer(PresenceStreamApi),
      fakeChatReply.layer(ReplyStreamApi),
    ],
    runRules,
  })
    .ensure(me)
    .checkpoint("booted");

/**
 * Story of the wrong ending: a send's answer is lost though the server took it, so it stays
 * pending; Ada leaves and joins again, and the page now holds the message under its client id: the
 * draft is retired, so the message shows once.
 */
export const pendingRejoined = joined("chat/pending-rejoined")
  .world(Messages.send.drop({ at: "response" }))
  .send(general, Thread.E.Send({ clientId: "c-1", text: "are you there" }))
  .checkpoint("unsure")
  .send(general, Thread.E.Leave())
  .send(general, Thread.E.Join())
  .checkpoint("rejoined");

/**
 * The same lost answer, with Ada still in the thread: a refresh brings the page holding the
 * message, and the draft is retired before any rejoin.
 */
export const pendingRefreshed = joined("chat/pending-refreshed")
  .world(Messages.send.drop({ at: "response" }))
  .send(general, Thread.E.Send({ clientId: "c-1", text: "are you there" }))
  .send(general, Thread.E.Refresh())
  .checkpoint("refreshed");

/**
 * Every usual chat Story, by name.
 */
// oxlint-disable-next-line lint-bomb/no-known-value-widening -- TS7056: the inferred map is too long to serialize, so it is named
export const stories: Readonly<Record<string, Story<string>>> = {
  usual,
  twoThreads,
  oneReaderLeft,
  firstReaderLeft,
  noReaderLeft,
  deleteBadUndo,
  deleteGone,
  resendLimit,
  newDeleteAfterReload,
  askTwice,
  releaseOverdue,
  echoInPreview,
  unsentEcho,
  postedMidRead,
  unsureThenPosted,
  refreshAndLeave,
  sentWritesHistory,
  historyDown,
  pendingRejoined,
  pendingRefreshed,
};

import { samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { me } from "../app.ts";
import { Account } from "../machines/account.ts";
import { AssistantFake, HistoryFake, MessagesFake, UploadsFake } from "../server/layer.ts";
import { chatSetup as chatMessagesSetup, general } from "../app.ts";
import { myInbox } from "../machines/inbox.ts";
import { Thread } from "../machines/thread.ts";
import { chatDomainFakes, fakePushed } from "../server/domain-fakes.ts";
import { Messages } from "./messages-server.ts";

const fixtures = [
  HistoryFake,
  MessagesFake,
  AssistantFake,
  UploadsFake,
  ...chatDomainFakes,
] as const;

const posted = (n: number) =>
  Messages.post({
    thread: "general",
    id: `m${String(n)}`,
    author: "ana",
    text: `hello ${String(n)}`,
  });

/**
 * Story: a thread of 45 messages loads its newest page, then two older pages, oldest first.
 */
export const historyPages = Array.from({ length: 45 }, (_, i) => i + 1)
  .reduce(
    (story, n) => story.world(posted(n)),
    Story.app(chatMessagesSetup, { id: "chat/history-pages", fixtures, runRules }),
  )
  .ensure(me)
  .send(me, Account.E.SignIn({ who: "ana" }))
  .ensure(general)
  .send(general, Thread.E.View())
  .checkpoint("newest")
  .send(general, Thread.E.Older())
  .send(general, Thread.E.Older())
  .checkpoint("all");

/**
 * Story: an edit shows at once and is confirmed at the message's next version.
 */
export const editConfirmed = Story.app(chatMessagesSetup, {
  id: "chat/edit-confirmed",
  fixtures,
  runRules,
})
  .world(posted(1))
  .ensure(general)
  .send(general, Thread.E.View())
  .world(Messages.edit.hold())
  .send(general, Thread.E.Edit({ messageId: "m1", text: "hello, edited" }))
  .checkpoint("predicted")
  .world(Messages.edit.release())
  .checkpoint("confirmed");

/**
 * Story of the wrong ending: another member edited the message first, so the guarded edit is
 * refused and the message shows the server's text, never the refused edit's.
 */
export const editStale = Story.app(chatMessagesSetup, {
  id: "chat/edit-stale",
  fixtures,
  runRules,
})
  .world(posted(1))
  .ensure(general)
  .send(general, Thread.E.View())
  .world(Messages.editBy({ id: "m1", text: "theirs" }))
  .send(general, Thread.E.Edit({ messageId: "m1", text: "mine" }))
  .checkpoint("refused");

/**
 * Story of the wrong ending: the edit's answer is lost and the user leaves it; a pushed message at a
 * version past the edit's base proves the message, so it is no longer shown unconfirmed, while the
 * same version proves nothing.
 */
export const editProvedByVersion = Story.app(chatMessagesSetup, {
  id: "chat/edit-proved-by-version",
  fixtures,
  runRules,
})
  .world(posted(1))
  .ensure(general)
  .send(general, Thread.E.View())
  .world(fakePushed.live({ thread: "general" }, { proof: "ok" }))
  .world(Messages.edit.drop())
  .send(general, Thread.E.Edit({ messageId: "m1", text: "hello, edited" }))
  .send(general, Thread.E.LeaveEdit({ messageId: "m1" }))
  .checkpoint("given-up")
  .world(
    fakePushed.emit({ thread: "general" }, { seq: 1, id: "m1", author: "ana", text: "hello 1" }),
  )
  .checkpoint("equal-version")
  .world(Messages.editBy({ id: "m1", text: "hello, edited" }))
  .world(
    fakePushed.emit(
      { thread: "general" },
      { seq: 3, id: "m1", author: "ana", text: "hello, edited" },
    ),
  )
  .checkpoint("proved");

/**
 * Story: another member deletes a quoted message; quoting it reads `Gone`, which leaves a
 * tombstone the history's older copy cannot bring back.
 */
export const quotedDeleted = Story.app(chatMessagesSetup, {
  id: "chat/quoted-deleted",
  fixtures,
  runRules,
})
  .world(posted(1), posted(2))
  .world(Messages.page.hold())
  .ensure(general)
  .send(general, Thread.E.View())
  .world(Messages.deleteBy({ id: "m1" }))
  .send(general, Thread.E.Quote({ messageId: "m1" }))
  .checkpoint("gone")
  .world(Messages.page.release())
  .checkpoint("old-page-landed");

/**
 * Story: opening a thread marks it read at once; the ranked inbox keeps its order, since a read
 * mark is not a field it ranks by.
 */
export const readMarkPredicted = Story.app(chatMessagesSetup, {
  id: "chat/read-mark-predicted",
  fixtures,
  runRules,
})
  .world(posted(1), posted(2))
  .ensure(myInbox)
  .checkpoint("unread")
  .world(Messages.markRead.hold())
  .ensure(general)
  .send(general, Thread.E.View())
  .send(general, Thread.E.Open())
  .checkpoint("predicted")
  .world(Messages.markRead.release())
  .checkpoint("read");

/**
 * Generated sample seed for the messages domain: pages, quotes and edits, with lost and held answers,
 * another member's edits and deletes, and pushed messages.
 */
export const chatMessagesSamples = samplesOf({
  id: "chat-messages",
  story: Story.app(chatMessagesSetup, { id: "chat-messages/samples", fixtures, runRules }).world(
    posted(1),
    posted(2),
  ),
  names: {
    setup: "chatMessagesSetup",
    fixtures: [
      "HistoryFake",
      "MessagesFake",
      "AssistantFake",
      "UploadsFake",
      "ThreadMessagesFake",
      "fakePushed.layer(ChatMessagesStreamApi)",
      "fakeChatPresence.layer(PresenceStreamApi)",
    ],
  },
  actors: { general, inbox: myInbox },
  servers: { Messages },
  failures: [Messages.editBy({ id: "m1", text: "changed elsewhere" })],
  landedFailures: [],
  values: {
    editFirst: Thread.E.Edit({ messageId: "m1", text: "edited" }),
    editEmpty: Thread.E.Edit({ messageId: "m2", text: "" }),
    editLong: Thread.E.Edit({ messageId: "m1", text: "x".repeat(4096) }),
  },
  controls: [
    Messages.editBy({ id: "m2", text: "changed elsewhere" }),
    Messages.deleteBy({ id: "m1" }),
    fakePushed.live({ thread: "general" }, { proof: "ok" }),
  ],
  steps: (story) =>
    story
      .ensure(general)
      .send(general, Thread.E.View())
      .ensure(myInbox)
      .send(general, Thread.E.Edit({ messageId: "m1", text: "edited" }))
      .send(general, Thread.E.Quote({ messageId: "m2" }))
      .send(general, Thread.E.Older()),
});

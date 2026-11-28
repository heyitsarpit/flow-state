import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { me } from "../app.ts";
import { Account } from "../machines/account.ts";
import { AssistantFake, HistoryFake, MessagesFake, UploadsFake } from "../server/layer.ts";
import {
  ChatMessagesStreamApi,
  PresenceStreamApi,
  chatMessagesStream,
} from "../streams/adapters.ts";
import { fakeChatPresence } from "../streams/chat-streams.ts";
import { chatMessagesSetup, MessageList, messagesOf, myInbox } from "./messages-domain.ts";
import { Messages, ThreadMessagesFake } from "./messages-server.ts";

/**
 * The deterministic pushed messages the Stories emit.
 */
export const fakePushed = Fake.stream(chatMessagesStream);

const fixtures = [
  HistoryFake,
  MessagesFake,
  AssistantFake,
  UploadsFake,
  ThreadMessagesFake,
  fakePushed.layer(ChatMessagesStreamApi),
  fakeChatPresence.layer(PresenceStreamApi),
];

const general = messagesOf("general");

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
  .checkpoint("newest")
  .send(general, MessageList.E.Older())
  .send(general, MessageList.E.Older())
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
  .world(Messages.edit.hold())
  .send(general, MessageList.E.Edit({ messageId: "m1", text: "hello, edited" }))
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
  .world(Messages.editBy({ id: "m1", text: "theirs" }))
  .send(general, MessageList.E.Edit({ messageId: "m1", text: "mine" }))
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
  .world(fakePushed.live({ thread: "general" }, { proof: "ok" }))
  .world(Messages.edit.drop())
  .send(general, MessageList.E.Edit({ messageId: "m1", text: "hello, edited" }))
  .send(general, MessageList.E.LeaveEdit({ messageId: "m1" }))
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
  .world(Messages.deleteBy({ id: "m1" }))
  .send(general, MessageList.E.Quote({ messageId: "m1" }))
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
  .send(general, MessageList.E.Open())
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
    editFirst: MessageList.E.Edit({ messageId: "m1", text: "edited" }),
    editEmpty: MessageList.E.Edit({ messageId: "m2", text: "" }),
    editLong: MessageList.E.Edit({ messageId: "m1", text: "x".repeat(4096) }),
  },
  controls: [
    Messages.editBy({ id: "m2", text: "changed elsewhere" }),
    Messages.deleteBy({ id: "m1" }),
    fakePushed.live({ thread: "general" }, { proof: "ok" }),
  ],
  steps: (story) =>
    story
      .ensure(general)
      .ensure(myInbox)
      .send(general, MessageList.E.Edit({ messageId: "m1", text: "edited" }))
      .send(general, MessageList.E.Quote({ messageId: "m2" }))
      .send(general, MessageList.E.Older()),
});

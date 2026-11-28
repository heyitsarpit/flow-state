import { Feed } from "../../../src/index.ts";
import { ThreadMessagesFake } from "../domain/messages-server.ts";
import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Chat } from "../server/chat.ts";
import { AssistantFake, UploadsFake } from "../server/layer.ts";
import { ChatStreamError } from "./errors.ts";
import { ChatMessagesStreamApi, PresenceStreamApi } from "./adapters.ts";
import { Account } from "../machines/account.ts";
import { Hub } from "../machines/hub.ts";
import { Thread } from "../machines/thread.ts";
import { Messages } from "../domain/messages-server.ts";
import { ReplyStreamApi } from "./reply-stream.ts";
import {
  chatStreamsHub,
  chatStreamsMe,
  chatStreamsSetup,
  dmPresenceMonitor,
  fakeChatMessages,
  fakeChatPresence,
  fakeChatReply,
  generalStreamThread,
} from "./chat-streams.ts";

const chatStreamFixtures = [
  AssistantFake,
  UploadsFake,
  fakeChatMessages.layer(ChatMessagesStreamApi),
  fakeChatPresence.layer(PresenceStreamApi),
  fakeChatReply.layer(ReplyStreamApi),
  ThreadMessagesFake,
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
  .send(generalStreamThread, Thread.E.Join())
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
 * Story of wrong ending: on the audit copy, whose items each run a turn, a mid-batch `Change.Refused` halts before the offending item (`bookmark.at` stays at `#0`) without issuing `AckStreamPull`.
 */
export const chatPoisonPillRefusedStory = Story.app(chatStreamsSetup, {
  id: "chat/messages-poison-pill-refused",
  fixtures: chatStreamFixtures,
  runRules,
})
  .ensure(generalStreamThread)
  .send(generalStreamThread, Thread.E.Join())
  .send(generalStreamThread, Thread.E.SetPoison({ active: true }))
  .send(generalStreamThread, Thread.E.ToggleShadowMessages())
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
  .ensure(chatStreamsMe)
  .send(chatStreamsMe, Account.E.SignIn({ who: "ada" }))
  .ensure(chatStreamsHub)
  .ensure(dmPresenceMonitor)
  .ensure(generalStreamThread)
  .send(chatStreamsHub, Hub.E.Open({ thread: "general" }))
  .world(fakeChatPresence.live({ thread: "general" }, { proof: "ok" }))
  .world(fakeChatPresence.emit({ thread: "general" }, { typing: ["ada"] }))
  .world(fakeChatPresence.live({ thread: "dm-1" }, { proof: "ok" }))
  .world(fakeChatPresence.emit({ thread: "dm-1" }, { typing: ["grace"] }))
  .checkpoint("presence-live")
  .advance("200 millis")
  .world(fakeChatPresence.down({ thread: "general" }))
  .world(fakeChatPresence.down({ thread: "dm-1" }))
  .checkpoint("presence-dropped")
  .send(generalStreamThread, Thread.E.Join())
  .send(generalStreamThread, Thread.E.ToggleShadowMessages())
  .checkpoint("duplicate-session")
  .send(generalStreamThread, Thread.E.Ask({ question: "Summarize" }))
  .send(generalStreamThread, Thread.E.AskReply({ runId: "run-1", prompt: "Summarize" }))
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
  .send(generalStreamThread, Thread.E.StopReply())
  .send(generalStreamThread, Thread.E.Leave())
  .checkpoint("unplaced-after-leave");

/**
 * Story: the audit copy of the pushed messages catches up via `Feed.gone` (`missed.Lost`) and `Feed.live({ restartAt })` (`missed.Unproven`), then holds `ReleaseOverdue` on unplace until `close`.
 */
export const chatMessagesCatchUpMissedAndOverdueStory = Story.app(chatStreamsSetup, {
  id: "chat/messages-catchup-missed-overdue",
  fixtures: chatStreamFixtures,
  runRules,
})
  .ensure(generalStreamThread)
  .send(generalStreamThread, Thread.E.ToggleShadowMessages())
  .send(generalStreamThread, Thread.E.Join())
  .world(fakeChatMessages.live({ thread: "general" }, { head: 2 }))
  .world(
    fakeChatMessages.catchUpPage(
      { thread: "general" },
      Feed.gone({
        reason: "compacted",
        items: [{ seq: 2, id: "m-2", author: "grace", text: "kept" }],
        through: 2,
      }),
    ),
  )
  .world(fakeChatMessages.live({ thread: "general" }, { restartAt: 2 }))
  .world(fakeChatMessages.ignoreAbort({ thread: "general" }))
  .world(fakeChatMessages.live({ thread: "general" }, { proof: "ok" }))
  .send(generalStreamThread, Thread.E.Leave())
  .advance("6 seconds")
  .checkpoint("overdue")
  .world(fakeChatMessages.close({ thread: "general" }))
  .checkpoint("settled");

/**
 * Sample event asking the chat assistant a question.
 */
export const askAssistantEvent = Thread.E.Ask({ question: "Summarize standup" });

/**
 * Sample event streaming an AI reply chunk sequence.
 */
export const askReplyStreamEvent = Thread.E.AskReply({ runId: "r1", prompt: "Hi" });

/**
 * Sample event opening the hub on general thread.
 */
export const openHubEvent = Hub.E.Open({ thread: "general" });

/**
 * Generated sample seed for chat multiplexed `messages`, hub `presence`, `ask`, and AI `reply`.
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
      "AssistantFake",
      "UploadsFake",
      "fakeChatMessages.layer(ChatMessagesStreamApi)",
      "fakeChatPresence.layer(PresenceStreamApi)",
      "fakeChatReply.layer(ReplyStreamApi)",
      "ThreadMessagesFake",
    ],
  },
  actors: { chatStreamsHub, dmPresenceMonitor, generalStreamThread },
  servers: { Chat, Messages },
  failures: [
    Messages.undoLinks({ working: false }),
    Chat.thinking({ thread: "general" }),
    fakeChatMessages.down({ thread: "general" }, "ws-drop"),
    fakeChatMessages.fail(
      { thread: "general" },
      new ChatStreamError({ reason: "network", message: "down" }),
    ),
  ],
  landedFailures: [],
  values: { askAssistantEvent, askReplyStreamEvent, openHubEvent },
  controls: [
    Messages.post({ thread: "general", id: "m-lunch", author: "grace", text: "lunch?" }),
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
      .ensure(dmPresenceMonitor)
      .ensure(generalStreamThread)
      .send(chatStreamsHub, openHubEvent)
      .send(generalStreamThread, Thread.E.Join())
      .send(generalStreamThread, askAssistantEvent)
      .send(generalStreamThread, askReplyStreamEvent)
      .send(generalStreamThread, Thread.E.StopReply()),
});

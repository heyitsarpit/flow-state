import { Fake } from "../../../src/host/testing/index.ts";
import { ThreadMessagesFake } from "../domain/messages-server.ts";
import {
  ChatMessagesStreamApi,
  chatMessagesStream,
  PresenceStreamApi,
} from "../streams/adapters.ts";
import { fakeChatPresence, fakeChatReply } from "../streams/chat-streams.ts";
import { ReplyStreamApi } from "../streams/reply-stream.ts";

/**
 * The deterministic pushed messages the Stories emit.
 */
export const fakePushed = Fake.stream(chatMessagesStream);

/**
 * A thread's messages as fakes: the messages domain's server, its pushed messages, the presence
 * stream beside them and the assistant's streamed replies.
 */
export const chatDomainFakes = [
  ThreadMessagesFake,
  fakePushed.layer(ChatMessagesStreamApi),
  fakeChatPresence.layer(PresenceStreamApi),
  fakeChatReply.layer(ReplyStreamApi),
] as const;

import { Fake } from "../../../src/host/testing/index.ts";
import { ThreadMessagesFake } from "../domain/messages-server.ts";
import {
  ChatMessagesStreamApi,
  chatMessagesStream,
  PresenceStreamApi,
} from "../streams/adapters.ts";
import { fakeChatPresence } from "../streams/chat-streams.ts";

/**
 * The deterministic pushed messages the Stories emit.
 */
export const fakePushed = Fake.stream(chatMessagesStream);

/**
 * A thread's messages view as fakes: the messages domain's server, its pushed messages and the
 * presence stream beside them.
 */
export const chatDomainFakes = [
  ThreadMessagesFake,
  fakePushed.layer(ChatMessagesStreamApi),
  fakeChatPresence.layer(PresenceStreamApi),
] as const;

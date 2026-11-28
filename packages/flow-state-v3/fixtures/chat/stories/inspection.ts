import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { ThreadMessagesFake } from "../domain/messages-server.ts";
import { Thread } from "../machines/thread.ts";
import { AssistantFake, UploadsFake } from "../server/layer.ts";
import { ChatMessagesStreamApi, PresenceStreamApi } from "../streams/adapters.ts";
import {
  chatStreamsSetup,
  fakeChatMessages,
  fakeChatPresence,
  fakeChatReply,
  generalStreamThread,
} from "../streams/chat-streams.ts";
import { ReplyStreamApi } from "../streams/reply-stream.ts";

const general = { thread: "general" };

const message = (seq: number) => ({ seq, id: `m-${String(seq)}`, author: "grace", text: "hi" });

// The general thread joined over the chat's stream fakes: its pushed messages session opens.
const joined = (id: string) =>
  Story.app(chatStreamsSetup, {
    id,
    fixtures: [
      AssistantFake,
      UploadsFake,
      fakeChatMessages.layer(ChatMessagesStreamApi),
      fakeChatPresence.layer(PresenceStreamApi),
      fakeChatReply.layer(ReplyStreamApi),
      ThreadMessagesFake,
    ],
    runRules,
  })
    .ensure(generalStreamThread)
    .send(generalStreamThread, Thread.E.Join());

/**
 * Story of the wrong ending: the server says the messages feed is down and sends a message on the
 * same connection anyway. Right ending: the session is flagged `ValuesWhileDown` and the message is
 * handled as the session's rules say: a value after the down is not delivered. Wrong ending: the
 * flag changes the session's state, or the value is delivered.
 */
export const valuesWhileDown = joined("chat/flag-values-while-down")
  .world(fakeChatMessages.live(general, { head: 0 }))
  .world(
    fakeChatMessages.down(general, "server restart"),
    fakeChatMessages.emit(general, message(1)),
  )
  .checkpoint("flagged");

/**
 * Story of the wrong ending: the thread is left while its feed ignores the abort, then joined
 * again. Right ending: the session waits for its own released call and is flagged
 * `RegistrationChurn`; the server then closes the old call. Wrong ending: a second connection opens beside the one still releasing.
 */
export const registrationChurn = joined("chat/flag-registration-churn")
  .world(fakeChatMessages.live(general, { head: 0 }))
  .world(fakeChatMessages.ignoreAbort(general))
  .send(generalStreamThread, Thread.E.Leave())
  .send(generalStreamThread, Thread.E.Join())
  .checkpoint("flagged")
  .world(fakeChatMessages.close(general));

/**
 * Story of the wrong ending: the positioned messages feed goes live with a proof and no position.
 * Right ending: `ProofWithoutPosition`, and the session is live. Wrong ending: the flag refuses
 * the proof.
 */
export const proofWithoutPosition = joined("chat/flag-proof-without-position")
  .world(fakeChatMessages.live(general, { proof: "ok" }))
  .checkpoint("flagged");

/**
 * Story of the wrong ending: the feed pings before it ever says it is live. Right ending:
 * `PingsWithoutLive`, and the session is still connecting. Wrong ending: the ping is taken as live.
 */
export const pingsWithoutLive = joined("chat/flag-pings-without-live")
  .world(fakeChatMessages.ping(general))
  .checkpoint("flagged");

/**
 * Story of the wrong ending: the feed goes live and then says nothing past the idle time, with no
 * ping since it connected. Right ending: the connection ends `Silent`, the session recovers as its
 * reconnect says, and it is flagged `IdleWithoutPing`. Wrong ending: no flag because the session
 * recovered.
 */
export const idleWithoutPing = joined("chat/flag-idle-without-ping")
  .world(fakeChatMessages.live(general, { head: 0 }))
  .advance("11 seconds")
  .checkpoint("flagged");

/**
 * Story: the same feed live with a ping inside the idle time; no flag is set.
 */
export const pingedInTime = joined("chat/flag-pinged-in-time")
  .world(fakeChatMessages.live(general, { head: 0 }))
  .advance("5 seconds")
  .world(fakeChatMessages.ping(general))
  .world(fakeChatMessages.emit(general, message(1)))
  .checkpoint("quiet");

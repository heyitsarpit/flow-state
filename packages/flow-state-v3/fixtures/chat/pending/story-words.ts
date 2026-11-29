import { chatStory, signedIn } from "../stories/usual.ts";
import { general } from "../app.ts";
import { Thread } from "../machines/thread.ts";
import { Chat } from "../server/chat.ts";

// A question and the assistant starting to think in one step (Stories R20; catalog step 17).

const ask = Thread.E.Ask({ question: "when is standup" });

const joinedAt = (id: string) => signedIn(chatStory(id)).send(general, Thread.E.Join());

/**
 * The question and the server's "thinking" control in one `together`: the control changes truth
 * on arrival, before the question's turn sends anything, so the assistant answers Busy.
 */
export const askWhileThinkingTogether = () =>
  joinedAt("chat/ask-thinking-together")
    .together((inputs) => inputs.send(general, ask).world(Chat.thinking({ thread: "general" })))
    .checkpoint("asked");

/**
 * The same two inputs as separate steps: the question is answered before the assistant thinks.
 */
export const askThenThinking = () =>
  joinedAt("chat/ask-thinking-apart")
    .send(general, ask)
    .world(Chat.thinking({ thread: "general" }))
    .checkpoint("asked");

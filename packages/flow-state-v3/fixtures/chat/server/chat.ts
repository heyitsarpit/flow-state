import { Exit, Schema } from "effect";
import { Fake } from "../../../src/host/testing/index.ts";
import { Busy, NoResponse } from "../services.ts";

const ChatTruth = Schema.Struct({ thinking: Schema.Array(Schema.String) });

type Truth = typeof ChatTruth.Type;

/**
 * The chat server's assistant: the threads whose assistant is answering, where a question is
 * refused as `Busy`.
 */
export const Chat = Fake.server("Chat", {
  truth: ChatTruth,
  initial: { thinking: [] },
  endpoints: {
    ask: Fake.call({
      request: { thread: Schema.String, question: Schema.String },
      success: Schema.Struct({ answer: Schema.String }),
      failure: Busy,
      handle: (truth: Truth, { thread, question }) =>
        truth.thinking.includes(thread)
          ? { truth, exit: Exit.fail(new Busy()) }
          : { truth, exit: Exit.succeed({ answer: `About "${question}": ask in standup.` }) },
    }),
  },
  controls: {
    thinking: Fake.control({ thread: Schema.String }, (truth: Truth, { thread }) => ({
      ...truth,
      thinking: [...truth.thinking, thread],
    })),
  },
  lost: () => new NoResponse(),
});

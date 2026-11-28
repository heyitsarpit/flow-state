import { samplesOf } from "../../../src/host/testing/index.ts";
import { Account } from "../machines/account.ts";
import { Uploads } from "../server/uploads.ts";
import { general, me } from "../grown-app.ts";
import { composerStory } from "./fragments.ts";
import { Thread } from "../machines/thread.ts";

const long = "x".repeat(4000);

/**
 * What a writer does with a thread's composer, for generated runs: text empty and long, files of
 * no chunks, one, and a repeated ref, removed or not there, stopped, discarded, and replies to a
 * message and back.
 */
export const composerSamples = samplesOf({
  id: "chat-composer",
  story: composerStory("chat-composer/samples"),
  names: {
    setup: "chatComposerSetup",
    fixtures: ["HistoryFake", "MessagesFake", "AssistantFake", "UploadsFake", "...chatDomainFakes"],
  },
  actors: { me, general },
  servers: { Uploads },
  failures: [],
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(me, Account.E.SignIn({ who: "ada" }))
      .send(general, Thread.E.Join())
      .send(general, Thread.E.Type({ text: "" }))
      .send(general, Thread.E.Type({ text: long }))
      .send(general, Thread.E.Attach({ ref: "a", chunks: 0 }))
      .send(general, Thread.E.Attach({ ref: "b", chunks: 1 }))
      .send(general, Thread.E.Attach({ ref: "b", chunks: 3 }))
      .send(general, Thread.E.Detach({ ref: "b" }))
      .send(general, Thread.E.Detach({ ref: "nowhere" }))
      .send(general, Thread.E.StopAll())
      .send(general, Thread.E.Discard())
      .send(general, Thread.E.Reply({ to: "m-7" }))
      .send(general, Thread.E.Reply({ to: "" })),
});

import { Effect, Layer, Schema } from "effect";
import { ReplyStreamHttpLive } from "../streams/reply-stream.ts";
import { chatDomainFakes } from "../server/domain-fakes.ts";
import { ChatStreamsLive } from "../streams/adapters.ts";
import { MessagesLive } from "../domain/messages-adapter.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "../../../src/index.ts";
import { ChatLive } from "../adapters/chat.ts";
import { UploadsLive } from "../adapters/uploads.ts";
import { chatGrownApp } from "../app.ts";
import { send, upload } from "../operations/writes.ts";
import { Messages } from "../domain/messages-server.ts";
import { AssistantFake, UploadsFake } from "../server/layer.ts";
import { Uploads } from "../server/uploads.ts";
import { UploadsApi } from "../services.ts";

export const heartbeat = transaction({
  id: "chat/heartbeat",
  input: {},
  key: [],
  concurrency: "reject",
  services: [UploadsApi],
  commit: () =>
    UploadsApi.use((api) => api.chunk({ uploadId: "hb", chunk: 1, of: 1 })).pipe(
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});

export const ChatQueue = definition({
  id: "chat/ChatQueue",
  states: ["READY"],
  events: {
    Send: { thread: Schema.String, clientId: Schema.String, text: Schema.String },
    Upload: { uploadId: Schema.String, chunks: Schema.Number },
    Beat: {},
  },
  internalEvents: {
    Sent: {},
    SendUnsure: Flow.uncertain({}),
    Uploaded: {},
    UploadUnsure: Flow.uncertain({}),
    Beaten: {},
    BeatUnsure: Flow.uncertain({}),
  },
  operations: ({ E }) => ({
    send: send.outcomes({
      success: E.Sent,
      failure: {},
      unknown: E.SendUnsure,
    }),
    upload: upload.outcomes({
      success: E.Uploaded,
      failure: {},
      unknown: E.UploadUnsure,
    }),
    heartbeat: heartbeat.outcomes({
      success: E.Beaten,
      failure: {},
      unknown: E.BeatUnsure,
    }),
  }),
});

export const ChatQueueMachine = machine(ChatQueue, ({ S, O }) => ({
  default: S.READY,
  states: {
    READY: {
      on: {
        Send: { actions: [O.send.commit(({ event }) => event)] },
        Upload: { actions: [O.upload.commit(({ event }) => event)] },
        Beat: { actions: [O.heartbeat.commit(() => ({}))] },
      },
    },
  },
}));

export const queueActor = actorRef(ChatQueueMachine, "general");

export const chatQueueApp = app({
  id: "chat",
  machines: {
    ...chatGrownApp.machines,
    queue: ChatQueueMachine,
  },
});

const queueSetup = runtimeSetup({
  app: chatQueueApp,
  services: Layer.mergeAll(
    ChatLive("https://chat.example"),
    MessagesLive("https://chat.example"),
    UploadsLive("https://uploads.chat.example"),
    ChatStreamsLive,
    ReplyStreamHttpLive("https://ai.example"),
    layerIndexedDb(),
  ),
  scope: "chat",
  persistence: { captureMs: 0 },
});

const queueStory = (id: string) =>
  Story.app(queueSetup, {
    id,
    fixtures: [AssistantFake, UploadsFake, ...chatDomainFakes],
    runRules,
  }).ensure(queueActor);

export const serializedOutstandingStory = queueStory("chat/serialized-outstanding")
  .world(Messages.send.hold(), Messages.send.hold(), Messages.send.hold())
  .send(queueActor, ChatQueue.E.Send({ thread: "general", clientId: "c-1", text: "first" }))
  .send(queueActor, ChatQueue.E.Send({ thread: "general", clientId: "c-2", text: "second" }))
  .send(queueActor, ChatQueue.E.Send({ thread: "general", clientId: "c-3", text: "third" }))
  .checkpoint("withQueuedHead")
  .world(Messages.send.release())
  .checkpoint("afterFirstLands")
  .world(Messages.send.release())
  .world(Messages.send.release())
  .checkpoint("afterQueueDrains");

export const unkeyedHeartbeatStory = queueStory("chat/unkeyed-heartbeat")
  .world(Uploads.chunk.hold())
  .send(queueActor, ChatQueue.E.Beat())
  .checkpoint("withBeat")
  .world(Uploads.chunk.release())
  .checkpoint("afterBeat");

export const uploadProgressRowStory = queueStory("chat/upload-progress-row")
  .world(Uploads.chunk.hold(), Uploads.chunk.hold())
  .send(queueActor, ChatQueue.E.Upload({ uploadId: "u-1", chunks: 2 }))
  .world(Uploads.chunk.release())
  .checkpoint("uploadingInProgress")
  .world(Uploads.chunk.release())
  .checkpoint("uploadSettled");

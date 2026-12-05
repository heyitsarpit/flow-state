import { chatFragments } from "./fragments.ts";
import { Option } from "effect";
import { adaKept } from "./stories/releases.ts";
import { benchTurn, manifest } from "../manifest.ts";
import { threadOf } from "./app.ts";
import { manyThreads, seededStress, sendBurst } from "./stories/load.ts";
import { attachmentSamples, samples } from "./stories/samples.ts";
import { uploadProgress, uploadStopped } from "./stories/attachments.ts";
import {
  serializedOutstandingStory,
  unkeyedHeartbeatStory,
  uploadProgressRowStory,
} from "./stories/queue-depth.ts";
import { stories, usual } from "./stories/usual.ts";

/**
 * The chat fixture, as every runner reads it.
 */
export const chat = manifest({
  name: "chat",
  setup: chatFragments.setup,
  app: chatFragments.app,
  stories: {
    ...stories,
    sendBurst,
    manyThreads,
    seededStress,
    uploadProgress,
    uploadStopped,
    serializedOutstandingStory,
    unkeyedHeartbeatStory,
    uploadProgressRowStory,
    adaKept,
    ...chatFragments.stories,
  },
  samples: [samples, attachmentSamples, ...chatFragments.samples],
  stressSamples: [samples, attachmentSamples, ...chatFragments.stressSamples],
  long: Option.none(),
  savedStress: { story: seededStress, seed: 36 },
  mix: Option.some({ usual: samples, stress: samples }),
  pairs: [
    {
      samples,
      reach: {
        writes: true,
        persisted: true,
        cancelsAcknowledging: true,
        retainsUnknown: true,
        storesBeside: false,
        resends: true,
      },
    },
    {
      samples: attachmentSamples,
      reach: {
        writes: true,
        persisted: false,
        cancelsAcknowledging: false,
        retainsUnknown: true,
        storesBeside: false,
        resends: true,
      },
    },
    ...chatFragments.pairs,
  ],
  bench: {
    probe: (n) => threadOf(n),
    persist: Option.some(() => usual),
    stories: [benchTurn(() => sendBurst), benchTurn(() => manyThreads), ...chatFragments.bench],
  },
});

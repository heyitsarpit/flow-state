import { benchTurn } from "../manifest.ts";
import { chatComposerApp, chatComposerSetup } from "./grown-app.ts";
import { composerSamples } from "./stories/fragment-samples.ts";
import { composerStopAll, composerStories, savedWriting } from "./stories/fragments.ts";

/**
 * What chat's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the composer's Stories, samples (usual and stress), pair and bench entry, each added
 * beside the manifest's own. Its writes are never resent (`resends: false`).
 */
export const chatFragments = {
  setup: chatComposerSetup,
  app: chatComposerApp,
  stories: { ...composerStories, savedWriting },
  samples: [composerSamples],
  stressSamples: [composerSamples],
  pairs: [
    {
      samples: composerSamples,
      reach: {
        writes: true,
        persisted: true,
        cancelsAcknowledging: true,
        retainsUnknown: true,
        storesBeside: false,
        resends: false,
      },
    },
  ],
  bench: [benchTurn(() => composerStopAll)],
};

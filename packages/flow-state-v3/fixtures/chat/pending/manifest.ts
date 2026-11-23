import { benchTurn } from "../../manifest.ts";
import { chatComposerApp, chatComposerSetup } from "./app.ts";
import { composerSamples } from "./samples.ts";
import { composerStopAll, composerStories } from "./stories.ts";

/**
 * What chat's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the composer's Stories, samples (usual and stress), pair and bench entry, each added
 * beside the manifest's own.
 */
export const chatFragments = {
  setup: chatComposerSetup,
  app: chatComposerApp,
  stories: composerStories,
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
      },
    },
  ],
  bench: [benchTurn(() => composerStopAll)],
};

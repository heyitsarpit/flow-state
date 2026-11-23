import { benchTurn } from "../manifest.ts";
import { gitLimited, gitLimitedSetup } from "./grown-app.ts";
import { limitSamples } from "./stories/fragment-samples.ts";
import { limitBackoff, limitStories } from "./stories/fragments.ts";

/**
 * What sync's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the rate limit's Stories, samples (usual and stress), pair and bench entry, each added
 * beside the manifest's own.
 */
export const syncFragments = {
  setup: gitLimitedSetup,
  app: gitLimited,
  stories: limitStories,
  samples: [limitSamples],
  stressSamples: [limitSamples],
  pairs: [
    {
      samples: limitSamples,
      reach: {
        writes: false,
        persisted: false,
        cancelsAcknowledging: false,
        retainsUnknown: false,
        storesBeside: false,
        resends: true,
      },
    },
  ],
  bench: [benchTurn(() => limitBackoff)],
};

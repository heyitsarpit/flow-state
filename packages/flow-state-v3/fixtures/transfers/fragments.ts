import { benchTurn } from "../manifest.ts";
import { bankStepUp, bankStepUpSetup } from "./grown-app.ts";
import { stepUpSamples } from "./stories/fragment-samples.ts";
import { stepUpVerified, stepUpStories } from "./stories/fragments.ts";

/**
 * What transfers's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the extra check's Stories, samples (usual and stress), pair and bench entry, each added
 * beside the manifest's own.
 */
export const transfersFragments = {
  setup: bankStepUpSetup,
  app: bankStepUp,
  stories: stepUpStories,
  samples: [stepUpSamples],
  stressSamples: [stepUpSamples],
  pairs: [
    {
      samples: stepUpSamples,
      reach: {
        writes: false,
        persisted: true,
        cancelsAcknowledging: false,
        retainsUnknown: false,
        storesBeside: false,
        resends: true,
      },
    },
  ],
  bench: [benchTurn(() => stepUpVerified)],
};

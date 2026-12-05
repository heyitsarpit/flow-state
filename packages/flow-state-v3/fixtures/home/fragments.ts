import { benchTurn } from "../manifest.ts";
import { homeProbesApp, homeProbesSetup } from "./grown-app.ts";
import { probesSamples } from "./stories/fragment-samples.ts";
import { probesMany, probesStories } from "./stories/fragments.ts";

/**
 * What home's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the probes's Stories, samples (usual and stress), pair and bench entry, each added
 * beside the manifest's own.
 */
export const homeFragments = {
  setup: homeProbesSetup,
  app: homeProbesApp,
  stories: probesStories,
  samples: [probesSamples],
  stressSamples: [probesSamples],
  pairs: [
    {
      samples: probesSamples,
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
  bench: [benchTurn(() => probesMany)],
};

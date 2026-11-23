import { benchTurn } from "../../manifest.ts";
import { sectionsApp, sectionsSetup } from "./app.ts";
import { sectionsSamples } from "./samples.ts";
import { sectionsClosed, sectionsStories } from "./stories.ts";

/**
 * What draft's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the sections's Stories, samples (usual and stress), pair and bench entry, each added
 * beside the manifest's own.
 */
export const draftFragments = {
  setup: sectionsSetup,
  app: sectionsApp,
  stories: sectionsStories,
  samples: [sectionsSamples],
  stressSamples: [sectionsSamples],
  pairs: [
    {
      samples: sectionsSamples,
      reach: {
        writes: true,
        persisted: true,
        cancelsAcknowledging: true,
        retainsUnknown: true,
        storesBeside: false,
      },
    },
  ],
  bench: [benchTurn(() => sectionsClosed)],
};

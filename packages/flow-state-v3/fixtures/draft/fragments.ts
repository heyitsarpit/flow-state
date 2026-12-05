import { benchTurn } from "../manifest.ts";
import { sectionsApp, sectionsSetup } from "./grown-app.ts";
import { sectionsSamples } from "./stories/fragment-samples.ts";
import { sectionsAgainStories, sectionsClosed, sectionsStories } from "./stories/fragments.ts";

/**
 * What draft's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the sections' Stories, samples (usual and stress), pair and bench entry, each added
 * beside the manifest's own. Its writes are never resent (`resends: false`).
 */
export const draftFragments = {
  setup: sectionsSetup,
  app: sectionsApp,
  stories: { ...sectionsStories, ...sectionsAgainStories },
  samples: [sectionsSamples],
  stressSamples: [sectionsSamples],
  pairs: [
    {
      samples: sectionsSamples,
      reach: {
        writes: true,
        persisted: true,
        cancelsAcknowledging: false,
        retainsUnknown: true,
        storesBeside: false,
        resends: false,
      },
    },
  ],
  bench: [benchTurn(() => sectionsClosed)],
};

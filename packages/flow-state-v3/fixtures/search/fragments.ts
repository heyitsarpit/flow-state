import { benchTurn } from "../manifest.ts";
import { searchFiltersApp, searchFiltersSetup } from "./grown-app.ts";
import { filterSamples } from "./stories/fragment-samples.ts";
import { filtersUsual, filtersStories } from "./stories/fragments.ts";

/**
 * What search's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the filters's Stories, samples (usual and stress), pair and bench entry, each added
 * beside the manifest's own.
 */
export const searchFragments = {
  setup: searchFiltersSetup,
  app: searchFiltersApp,
  stories: filtersStories,
  samples: [filterSamples],
  stressSamples: [filterSamples],
  pairs: [
    {
      samples: filterSamples,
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
  bench: [benchTurn(() => filtersUsual)],
};

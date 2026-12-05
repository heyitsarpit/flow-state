import {
  droppedRefetchStory,
  multiKeyReadsStory,
  setEmptyEntryStory,
} from "./stories/cached-search.ts";
import { pagerSamples } from "./stories/pager.ts";
import { searchFragments } from "./fragments.ts";
import { Option } from "effect";
import { benchTurn, manifest } from "../manifest.ts";
import { boxOf } from "./app.ts";
import { resultsSamples, resultsStories } from "./stories/results.ts";
import {
  seededStress,
  typeaheadSamples,
  typeaheadStories,
  typingBurst,
} from "./stories/typeahead.ts";

/**
 * The search fixture, as every runner reads it.
 */
export const search = manifest({
  name: "search",
  setup: searchFragments.setup,
  app: searchFragments.app,
  stories: {
    ...typeaheadStories,
    ...resultsStories,
    multiKeyReadsStory,
    droppedRefetchStory,
    setEmptyEntryStory,
    ...searchFragments.stories,
  },
  samples: [typeaheadSamples, resultsSamples, pagerSamples, ...searchFragments.samples],
  stressSamples: [typeaheadSamples, resultsSamples, pagerSamples, ...searchFragments.stressSamples],
  long: Option.none(),
  savedStress: { story: seededStress, seed: 36 },
  mix: Option.some({ usual: typeaheadSamples, stress: typeaheadSamples }),
  pairs: [
    {
      samples: typeaheadSamples,
      reach: {
        writes: false,
        persisted: false,
        cancelsAcknowledging: false,
        retainsUnknown: false,
        storesBeside: false,
        resends: true,
      },
    },
    {
      samples: resultsSamples,
      reach: {
        writes: true,
        persisted: false,
        cancelsAcknowledging: false,
        retainsUnknown: true,
        storesBeside: false,
        resends: true,
      },
    },
    ...searchFragments.pairs,
  ],
  bench: {
    probe: (n) => boxOf(n),
    persist: Option.none(),
    stories: [benchTurn(() => typingBurst), ...searchFragments.bench],
  },
});

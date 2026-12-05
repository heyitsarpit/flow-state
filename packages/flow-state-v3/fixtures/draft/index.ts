import { draftFragments } from "./fragments.ts";
import { Option } from "effect";
import { benchSeries, manifest } from "../manifest.ts";
import { libraryOf } from "./app.ts";
import { documentSamples, documentStories } from "./stories/document.ts";
import { bootOver, releaseSamples, saveOut } from "./stories/releases.ts";
import { saveQuota } from "./stories/storage.ts";
import { samples, savedEntry, seededStress, stories } from "./stories/usual.ts";

/**
 * The draft fixture, as every runner reads it.
 */
export const draft = manifest({
  name: "draft",
  setup: draftFragments.setup,
  app: draftFragments.app,
  stories: { ...stories, ...documentStories, saveOut, saveQuota, ...draftFragments.stories },
  samples: [samples, documentSamples, releaseSamples, ...draftFragments.samples],
  // The release records stay out of the stress seeds: a Story mints Attempt ids from its one tab's
  // open count, so a later open mints the id a put record already holds and two Attempts share it.
  stressSamples: [samples, documentSamples, ...draftFragments.stressSamples],
  long: Option.none(),
  savedStress: { story: seededStress, seed: 36 },
  mix: Option.some({ usual: samples, stress: samples }),
  pairs: [
    {
      samples: documentSamples,
      reach: {
        writes: true,
        persisted: true,
        cancelsAcknowledging: false,
        retainsUnknown: true,
        storesBeside: false,
        resends: true,
      },
    },
    ...draftFragments.pairs,
  ],
  bench: {
    probe: (n) => libraryOf(n),
    persist: Option.some(() => savedEntry),
    // The boot over a store of saved documents, linear in the store's size (Records R21).
    stories: [
      ...benchSeries(
        {
          series: "records-at-boot",
          unit: "documents",
          growth: "linear",
          sizes: [100, 1000, 4000],
          stressFrom: Option.some(4000),
        },
        bootOver,
      ),
      ...draftFragments.bench,
    ],
  },
});

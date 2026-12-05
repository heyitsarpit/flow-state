import { pricedStories } from "./stories/priced.ts";
import { explainerOpened } from "./stories/explainer.ts";
import { wizardFragments } from "./fragments.ts";
import { Option } from "effect";
import { benchTurn, manifest } from "../manifest.ts";
import { manyBookings, quoteOf, seededStress } from "./stories/load.ts";
import { samples } from "./stories/samples.ts";
import { slotSamples, slotStories } from "./stories/slots.ts";
import { stories } from "./stories/usual.ts";
import { confirmingInUse, releaseSamples } from "./stories/releases.ts";

/**
 * The wizard fixture, as every runner reads it.
 */
export const wizard = manifest({
  name: "wizard",
  setup: wizardFragments.setup,
  app: wizardFragments.app,
  stories: {
    ...pricedStories,
    explainerOpened,
    ...stories,
    ...slotStories,
    manyBookings,
    seededStress,
    confirmingInUse,
    ...wizardFragments.stories,
  },
  samples: [samples, slotSamples, releaseSamples, ...wizardFragments.samples],
  stressSamples: [samples, slotSamples, releaseSamples, ...wizardFragments.stressSamples],
  long: Option.none(),
  savedStress: { story: seededStress, seed: 36 },
  mix: Option.some({ usual: samples, stress: samples }),
  pairs: [
    {
      samples,
      reach: {
        writes: false,
        persisted: true,
        cancelsAcknowledging: false,
        retainsUnknown: false,
        storesBeside: false,
        resends: true,
      },
    },
    {
      samples: slotSamples,
      // The picker's writes are local, but the booking it tells saves its record while one is out.
      reach: {
        writes: true,
        persisted: false,
        cancelsAcknowledging: false,
        retainsUnknown: true,
        storesBeside: true,
        resends: true,
      },
    },
    ...wizardFragments.pairs,
  ],
  bench: {
    probe: (n) => quoteOf(n),
    persist: Option.some(() => stories.usual),
    stories: [benchTurn(() => stories.extendBurst), ...wizardFragments.bench],
  },
});

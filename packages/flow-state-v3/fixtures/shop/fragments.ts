import { benchTurn } from "../manifest.ts";
import { storeChecked, storeCheckedSetup } from "./grown-app.ts";
import { checkoutFragmentSamples } from "./stories/fragment-samples.ts";
import { clearManyLines, checkedStories } from "./stories/fragments.ts";

/**
 * What shop's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the cart lines, the address form and the bank check's Stories, samples (usual and stress), pair and bench entry, each added
 * beside the manifest's own.
 */
export const shopFragments = {
  setup: storeCheckedSetup,
  app: storeChecked,
  stories: checkedStories,
  samples: [checkoutFragmentSamples],
  stressSamples: [checkoutFragmentSamples],
  pairs: [
    {
      samples: checkoutFragmentSamples,
      reach: {
        writes: true,
        persisted: true,
        cancelsAcknowledging: false,
        retainsUnknown: true,
        storesBeside: false,
        resends: true,
      },
    },
  ],
  bench: [benchTurn(() => clearManyLines)],
};

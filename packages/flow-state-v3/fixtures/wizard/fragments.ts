import { benchTurn } from "../manifest.ts";
import { wizardQuotesApp, wizardQuotesSetup } from "./grown-app.ts";
import { quoteSamples } from "./stories/fragment-samples.ts";
import { quotesMany, quoteStories } from "./stories/fragments.ts";

/**
 * What wizard's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the quote's Stories, samples (usual and stress), pair and bench entry, each added
 * beside the manifest's own.
 */
export const wizardFragments = {
  setup: wizardQuotesSetup,
  app: wizardQuotesApp,
  stories: quoteStories,
  samples: [quoteSamples],
  stressSamples: [quoteSamples],
  pairs: [
    {
      samples: quoteSamples,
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
  bench: [benchTurn(() => quotesMany)],
};

import { benchTurn } from "../manifest.ts";
import { sectionsApp, sectionsSetup } from "./grown-app.ts";
import { sectionsSamples } from "./stories/fragment-samples.ts";
import { sectionsClosed, sectionsStories } from "./stories/fragments.ts";

/**
 * What draft's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the sections' Stories, samples (usual and stress) and bench entry, each added
 * beside the manifest's own. No pair entry: an image's put is never resent, so its lane never
 * reaches Recapturing, which the pair sweep's reach cannot yet say.
 */
export const draftFragments = {
  setup: sectionsSetup,
  app: sectionsApp,
  stories: sectionsStories,
  samples: [sectionsSamples],
  stressSamples: [sectionsSamples],
  pairs: [],
  bench: [benchTurn(() => sectionsClosed)],
};

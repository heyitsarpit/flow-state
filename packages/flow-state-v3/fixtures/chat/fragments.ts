import { benchTurn } from "../manifest.ts";
import { chatComposerApp, chatComposerSetup } from "./grown-app.ts";
import { composerSamples } from "./stories/fragment-samples.ts";
import { composerStopAll, composerStories, savedWriting } from "./stories/fragments.ts";

/**
 * What chat's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and the composer's Stories, samples (usual and stress) and bench entry, each added
 * beside the manifest's own. No pair entry: an upload is never resent, so its lane never reaches
 * Recapturing, which the pair sweep's reach cannot yet say.
 */
export const chatFragments = {
  setup: chatComposerSetup,
  app: chatComposerApp,
  stories: { ...composerStories, savedWriting },
  samples: [composerSamples],
  stressSamples: [composerSamples],
  pairs: [],
  bench: [benchTurn(() => composerStopAll)],
};

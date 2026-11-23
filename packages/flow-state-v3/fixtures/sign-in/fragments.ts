import { benchTurn } from "../manifest.ts";
import { authReauth, authReauthSetup } from "./grown-app.ts";
import { reauthSamples } from "./stories/fragment-samples.ts";
import { reauthConfirmed, reauthStories } from "./stories/fragments.ts";

/**
 * What sign-in's manifest takes once fragments load: the grown app and setup, which replace the
 * manifest's, and signing in again's Stories, samples (usual and stress), pair and bench entry, each added
 * beside the manifest's own.
 */
export const signInFragments = {
  setup: authReauthSetup,
  app: authReauth,
  stories: reauthStories,
  samples: [reauthSamples],
  stressSamples: [reauthSamples],
  pairs: [
    {
      samples: reauthSamples,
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
  bench: [benchTurn(() => reauthConfirmed)],
};

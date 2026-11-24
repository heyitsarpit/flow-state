import { toldStories } from "./stories/told.ts";
import { signInFragments } from "./fragments.ts";
import { Option } from "effect";
import { benchPoint, benchStress, benchTurn, manifest } from "../manifest.ts";
import { sessionOf } from "./app.ts";
import { idleSamples, idleStories } from "./stories/idle.ts";
import { passwordRemembered, releaseSamples } from "./stories/releases.ts";
import {
  bannerLoadFails,
  bannerNewAccount,
  bannerReloaded,
  bannerSamples,
  bannerSignsIn,
} from "./stories/context.ts";
import {
  long,
  samples,
  seededStress,
  stories,
  handleRetry,
  trustDevice,
  unsureSaveRemoved,
} from "./stories/usual.ts";
import {
  deviceDateEdges,
  longEmail,
  emptyCode,
  emptyEmail,
  signOutRetiredLink,
} from "./stories/edges.ts";
import { blankHandle, submitTwice, unconfirmedPrefill } from "./stories/findings.ts";
import {
  manyDevices,
  manyNewSessions,
  manyScreens,
  manySessions,
  reloadInLockout,
} from "./stories/load.ts";
import {
  deviceSamples,
  emailEdgeSamples,
  recordSamples,
  samples as sessionSamples,
} from "./stories/samples.ts";
import {
  deviceChain,
  deviceFirst,
  deviceSessionForgotten,
  readCleanupDies,
  reloadedChoosing,
  reloadedMidHandle,
  returnSavedLate,
  saveCleanupDies,
  screenFirst,
  signOutForgets,
} from "./stories/structure.ts";

/**
 * The sign-in fixture, as every runner reads it.
 */
export const signIn = manifest({
  name: "sign-in",
  setup: signInFragments.setup,
  app: signInFragments.app,
  stories: {
    ...toldStories,
    ...stories,
    passwordRemembered,
    bannerSignsIn,
    bannerNewAccount,
    bannerLoadFails,
    bannerReloaded,
    returnSavedLate,
    reloadedMidHandle,
    reloadedChoosing,
    handleRetry,
    unsureSaveRemoved,
    blankHandle,
    submitTwice,
    unconfirmedPrefill,
    signOutForgets,
    screenFirst,
    readCleanupDies,
    saveCleanupDies,
    manyScreens,
    manySessions,
    manyNewSessions,
    emptyEmail,
    longEmail,
    emptyCode,
    reloadInLockout,
    trustDevice,
    deviceDateEdges,
    manyDevices,
    deviceSessionForgotten,
    deviceFirst,
    deviceChain,
    signOutRetiredLink,
    ...idleStories,
    ...signInFragments.stories,
  },
  samples: [
    samples,
    sessionSamples,
    emailEdgeSamples,
    deviceSamples,
    bannerSamples,
    idleSamples,
    recordSamples,
    releaseSamples,
    ...signInFragments.samples,
  ],
  stressSamples: [
    samples,
    sessionSamples,
    emailEdgeSamples,
    deviceSamples,
    bannerSamples,
    idleSamples,
    recordSamples,
    releaseSamples,
    ...signInFragments.stressSamples,
  ],
  long: Option.some(long),
  savedStress: { story: seededStress, seed: 36 },
  mix: Option.none(),
  pairs: [
    {
      samples,
      reach: {
        writes: true,
        persisted: false,
        cancelsAcknowledging: false,
        retainsUnknown: false,
        storesBeside: false,
        resends: true,
      },
    },
    {
      samples: sessionSamples,
      reach: {
        writes: true,
        persisted: true,
        cancelsAcknowledging: false,
        retainsUnknown: true,
        storesBeside: false,
        resends: true,
      },
    },
    {
      samples: deviceSamples,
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
      samples: idleSamples,
      reach: {
        writes: false,
        persisted: true,
        cancelsAcknowledging: false,
        retainsUnknown: false,
        storesBeside: false,
        resends: true,
      },
    },
    ...signInFragments.pairs,
  ],
  bench: {
    probe: (n) => sessionOf(n),
    persist: Option.some(() => returnSavedLate),
    stories: [
      benchTurn(() => trustDevice),
      benchStress(benchTurn(() => manyDevices)),
      benchPoint(() => longEmail, {
        series: "email-length",
        n: 100_000,
        unit: "chars",
        growth: "linear",
      }),
      ...signInFragments.bench,
    ],
  },
});

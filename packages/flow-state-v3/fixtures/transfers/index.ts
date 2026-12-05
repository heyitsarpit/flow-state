import { transfersFragments } from "./fragments.ts";
import { tabStories } from "./stories/tabs.ts";
import { actorRef } from "../../src/index.ts";
import { releaseSamples, threeOut } from "./stories/releases.ts";
import { TransfersMachine } from "./machines/transfers.ts";
import { Option } from "effect";
import { benchPoint, benchStress, benchTurn, manifest } from "../manifest.ts";
import { reminderSamples, reminderStories } from "./stories/reminders.ts";
import * as balanceStories from "./stories/balance.ts";
import {
  switcherEdges,
  switcherRecent,
  switcherReloaded,
  switcherSamples,
} from "./stories/context.ts";
import {
  long,
  samples,
  seededStress,
  stories,
  stressSamples,
  checkAndSend,
  standingOrder,
  leaveWhileSending,
  interruptCleanupFails,
  owedForgotten,
  unsureAccountRemoved,
} from "./stories/usual.ts";
import {
  centsEdges,
  forgottenRetiredWire,
  longId,
  orderDateEdges,
  twoSpellings,
} from "./stories/edges.ts";
import { manyAccounts, manyOrders, orderOffline, owedAtBoot } from "./stories/load.ts";
import { visibilityStories } from "./stories/visibility.ts";
import * as depositStories from "./stories/deposits.ts";
import {
  balanceSamples,
  depositSamples,
  samples as formSamples,
  orderSamples,
  plannedSamples,
  plannedStressSamples,
  recordSamples,
} from "./stories/samples.ts";
import {
  chain,
  customerForgotten,
  formBoundLate,
  formFirst,
  forgetWithHolds,
  orderChain,
  orderCustomerForgotten,
  orderFirst,
} from "./stories/structure.ts";
import {
  ignoredAndLifecycleReasonsStory,
  storageFailureUnknownStory,
  unknownReasonsStory,
} from "./stories/deposit-reasons.ts";

/**
 * The transfers fixture, as every runner reads it.
 */
export const transfers = manifest({
  name: "transfers",
  setup: transfersFragments.setup,
  app: transfersFragments.app,
  stories: {
    ...stories,
    threeOut,
    ...visibilityStories,
    ...tabStories,
    ...depositStories,
    ...balanceStories,
    formBoundLate,
    checkAndSend,
    chain,
    formFirst,
    forgetWithHolds,
    customerForgotten,
    manyAccounts,
    owedAtBoot,
    centsEdges,
    longId,
    twoSpellings,
    standingOrder,
    orderDateEdges,
    manyOrders,
    orderCustomerForgotten,
    orderFirst,
    orderChain,
    orderOffline,
    leaveWhileSending,
    interruptCleanupFails,
    unsureAccountRemoved,
    owedForgotten,
    forgottenRetiredWire,
    switcherRecent,
    switcherEdges,
    switcherReloaded,
    unknownReasonsStory,
    ignoredAndLifecycleReasonsStory,
    storageFailureUnknownStory,
    ...reminderStories,
    ...transfersFragments.stories,
  },
  samples: [
    samples,
    formSamples,
    orderSamples,
    plannedSamples,
    switcherSamples,
    reminderSamples,
    recordSamples,
    balanceSamples,
    depositSamples,
    releaseSamples,
    ...transfersFragments.samples,
  ],
  stressSamples: [
    stressSamples,
    formSamples,
    orderSamples,
    plannedStressSamples,
    switcherSamples,
    reminderSamples,
    recordSamples,
    balanceSamples,
    depositSamples,
    releaseSamples,
    ...transfersFragments.stressSamples,
  ],
  long: Option.some(long),
  savedStress: { story: seededStress, seed: 45 },
  mix: Option.some({ usual: plannedSamples, stress: plannedStressSamples }),
  pairs: [
    {
      samples,
      reach: {
        writes: true,
        persisted: true,
        cancelsAcknowledging: true,
        retainsUnknown: true,
        storesBeside: false,
        resends: true,
      },
    },
    {
      samples: formSamples,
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
      samples: orderSamples,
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
      samples: reminderSamples,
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
      samples: balanceSamples,
      reach: {
        writes: true,
        persisted: false,
        cancelsAcknowledging: false,
        retainsUnknown: true,
        storesBeside: false,
        resends: true,
      },
    },
    {
      samples: depositSamples,
      reach: {
        writes: true,
        persisted: true,
        cancelsAcknowledging: true,
        retainsUnknown: true,
        storesBeside: false,
        resends: true,
      },
    },
    ...transfersFragments.pairs,
  ],
  bench: {
    probe: (n) => actorRef(TransfersMachine, `acct-${String(n)}`),
    persist: Option.some(() => long),
    stories: [
      benchTurn(() => standingOrder),
      benchStress(benchTurn(() => manyOrders)),
      benchPoint(() => longId, {
        series: "id-length",
        n: 100_000,
        unit: "chars",
        growth: "linear",
      }),
      ...transfersFragments.bench,
    ],
  },
});

import { homeFragments } from "./fragments.ts";
import { hydrationStories } from "./stories/hydration.ts";
import { Option } from "effect";
import { benchStress, benchTurn, manifest } from "../manifest.ts";
import { roomOf } from "./app.ts";
import { hubManyDevices, hubSamples, hubStories, hubUsual } from "./stories/hub.ts";
import {
  chimeLocal,
  chimeRingsThrice,
  loungeBeforeDevices,
  loungeFormatFive,
  noSensors,
  reconnectBackoff,
  tripPastLongest,
  vacationEdges,
} from "./stories/edges.ts";
import { manyRooms, seededStress } from "./stories/load.ts";
import {
  cardOffline,
  cardUsual,
  disposedMidRead,
  readingsSamples,
  releaseMeetsSchedule,
} from "./stories/readings.ts";
import { samples, tripSamples } from "./stories/samples.ts";
import {
  houseFirst,
  reloadedPaused,
  roomFirst,
  roomsAddedMidTick,
  unusedOverdue,
  unusedWhileSaving,
  vacationEndedUnused,
} from "./stories/structure.ts";
import { nestedSchedulesStory } from "./stories/nested-schedules.ts";
import { eachCopiesNoLeakStory, instanceRecheckedStory } from "./stories/schedules.ts";
import { stories } from "./stories/usual.ts";
import { pickAndClear, pickGarbled } from "./stories/room-picker.ts";

/**
 * The home fixture, as every runner reads it.
 */
export const home = manifest({
  name: "home",
  setup: homeFragments.setup,
  app: homeFragments.app,
  stories: {
    ...stories,
    cardUsual,
    cardOffline,
    disposedMidRead,
    releaseMeetsSchedule,
    chimeRingsThrice,
    chimeLocal,
    reloadedPaused,
    roomFirst,
    houseFirst,
    roomsAddedMidTick,
    unusedOverdue,
    unusedWhileSaving,
    vacationEndedUnused,
    vacationEdges,
    tripPastLongest,
    reconnectBackoff,
    noSensors,
    loungeFormatFive,
    loungeBeforeDevices,
    ...hubStories,
    manyRooms,
    seededStress,
    instanceRecheckedStory,
    eachCopiesNoLeakStory,
    nestedSchedulesStory,
    pickAndClear,
    pickGarbled,
    ...homeFragments.stories,
    ...hydrationStories,
  },
  samples: [samples, hubSamples, tripSamples, readingsSamples, ...homeFragments.samples],
  stressSamples: [
    samples,
    hubSamples,
    tripSamples,
    readingsSamples,
    ...homeFragments.stressSamples,
  ],
  long: Option.none(),
  savedStress: { story: seededStress, seed: 36 },
  mix: Option.some({ usual: samples, stress: samples }),
  pairs: [
    {
      samples,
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
      samples: hubSamples,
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
      samples: tripSamples,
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
      samples: readingsSamples,
      reach: {
        writes: false,
        persisted: false,
        cancelsAcknowledging: false,
        retainsUnknown: false,
        storesBeside: false,
        resends: true,
      },
    },
    ...homeFragments.pairs,
  ],
  bench: {
    probe: (n) => roomOf(n),
    persist: Option.some(() => stories.usual),
    stories: [
      benchStress(benchTurn(() => manyRooms)),
      benchTurn(() => hubUsual),
      benchTurn(() => hubManyDevices),
      ...homeFragments.bench,
    ],
  },
});

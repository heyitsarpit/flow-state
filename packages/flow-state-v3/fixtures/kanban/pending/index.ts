import { Option } from "effect";
import { benchTurn, manifest } from "../../manifest.ts";
import { kanbanApp, kanbanSetup } from "./app.ts";
import { boardSamples } from "./samples.ts";
import { boardManyCards, boardStories, boardUsual, roadmap } from "./stories.ts";

/**
 * The kanban fixture, as every runner reads it once fragments load. Its saved stress Story is
 * printed from `boardSamples` at seed 36 when it first runs.
 */
export const kanban = manifest({
  name: "kanban",
  setup: kanbanSetup,
  app: kanbanApp,
  stories: boardStories,
  samples: [boardSamples],
  stressSamples: [boardSamples],
  long: Option.none(),
  savedStress: { story: boardUsual, seed: 36 },
  mix: Option.some({ usual: boardSamples, stress: boardSamples }),
  pairs: [
    {
      samples: boardSamples,
      reach: {
        writes: true,
        persisted: true,
        cancelsAcknowledging: false,
        retainsUnknown: true,
        storesBeside: false,
      },
    },
  ],
  bench: {
    probe: () => roadmap,
    persist: Option.some(() => boardUsual),
    stories: [benchTurn(() => boardManyCards)],
  },
});

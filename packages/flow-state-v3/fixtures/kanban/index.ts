import { toldStories } from "./stories/told.ts";
import { Option } from "effect";
import { benchTurn, manifest } from "../manifest.ts";
import { board, kanbanApp, kanbanSetup } from "./app.ts";
import { commentStories } from "./stories/comments.ts";
import { seededStress } from "./stories/load.ts";
import { savedBoard } from "./stories/releases.ts";
import { boardSamples } from "./stories/samples.ts";
import { boardManyCards, boardStories, boardUsual } from "./stories/usual.ts";

/**
 * The kanban fixture, as every runner reads it once fragments load. Its saved stress Story is
 * printed from `boardSamples` at seed 36 when it first runs.
 */
export const kanban = manifest({
  name: "kanban",
  setup: kanbanSetup,
  app: kanbanApp,
  stories: { ...boardStories, ...commentStories, ...toldStories, savedBoard, seededStress },
  samples: [boardSamples],
  stressSamples: [boardSamples],
  long: Option.none(),
  savedStress: { story: seededStress, seed: 36 },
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
        resends: false,
      },
    },
  ],
  bench: {
    probe: (n) => board(`board-${String(n)}`),
    persist: Option.some(() => boardUsual),
    stories: [benchTurn(() => boardManyCards)],
  },
});

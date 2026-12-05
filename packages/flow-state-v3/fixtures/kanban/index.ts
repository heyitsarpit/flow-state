import { cardMenuSamples } from "./stories/menu.ts";
import { lazyDetailOpened } from "./stories/lazy-detail.ts";
import { toldStories } from "./stories/told.ts";
import { Option } from "effect";
import { benchTurn, manifest } from "../manifest.ts";
import { board } from "./app.ts";
import { kanbanUi, kanbanUiSetup } from "./ui-app.ts";
import { commentStories } from "./stories/comments.ts";
import { seededStress } from "./stories/load.ts";
import { savedBoard } from "./stories/releases.ts";
import { boardSamples, toasterSamples } from "./stories/samples.ts";
import { preferencesSaved } from "./stories/preferences-release.ts";
import { toasterBurst, toasterStoriesFirst, toasterStoriesRest } from "./stories/toaster-load.ts";
import { boardManyCards, boardStories, boardUsual } from "./stories/usual.ts";

/**
 * The kanban fixture, as every runner reads it once fragments load, grown with its toaster; the card
 * menu is a local actor, whose machine Stories its own tests run. Its saved stress Story is printed from `boardSamples` at seed 36 when it first runs.
 */
export const kanban = manifest({
  name: "kanban",
  setup: kanbanUiSetup,
  app: kanbanUi,
  stories: {
    ...boardStories,
    lazyDetailOpened,
    ...commentStories,
    ...toldStories,
    ...toasterStoriesFirst,
    ...toasterStoriesRest,
    savedBoard,
    preferencesSaved,
    seededStress,
  },
  samples: [boardSamples, toasterSamples, cardMenuSamples],
  stressSamples: [boardSamples, toasterSamples, cardMenuSamples],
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
    {
      samples: toasterSamples,
      reach: {
        writes: true,
        persisted: false,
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
    stories: [benchTurn(() => boardManyCards), benchTurn(() => toasterBurst)],
  },
});

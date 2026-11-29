import { Schema } from "effect";
import { Flow, subroutine } from "../../../src/index.ts";
import { archiveCard } from "../operations/writes.ts";

/**
 * A card menu's archive while it runs: the menu waits in it until the archive answers. It leaves
 * by `Done` once the card is archived, and by `Failed` with the service's reason, or "unsure" when
 * the answer was lost; left any other way, the archive still goes out and its answer waits for
 * this place in the menu.
 */
export const MenuAction = subroutine(
  {
    id: "Kanban/MenuAction",
    states: ["RUNNING"],
    default: "RUNNING",
    hostEvents: { Go: {} },
    internalEvents: {
      Archived: {},
      Refused: { reason: Schema.String },
      Unsure: Flow.uncertain({}),
    },
    exits: { Done: Flow.exit({}), Failed: Flow.exit({ reason: Schema.String }) },
    memory: { card: Flow.input(Schema.String) },
    operations: ({ E }) => ({
      archiveCard: archiveCard.outcomes({
        success: E.Archived,
        failure: { Refused: E.Refused.from((e) => ({ reason: e.reason })) },
        unknown: E.Unsure,
      }),
    }),
  },
  ({ O, exits }) => ({
    on: {
      Go: { actions: [O.archiveCard.commit(({ memory }) => ({ card: memory.card }))] },
      Archived: exits.Done,
      Refused: exits.Failed.from(({ event }) => ({ reason: event.reason })),
      Unsure: {
        target: exits.Failed.from(() => ({ reason: "unsure" })),
        actions: [O.archiveCard.cancel],
      },
    },
  }),
);

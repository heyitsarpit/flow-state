import type { Compiled, Level } from "./compiled.ts";

/**
 * A raise into a slot whose fragment handles the raised event at no level: every copy would skip
 * it with `Unhandled`, since a trait has one level, so the raise reaches none.
 */
export type FanOutNeverHandled = {
  readonly machine: string;
  readonly at: string;
  readonly slot: string;
  readonly event: string;
};

// Every handler level of a Compiled: its root's, then each state's, then its slots' fillings of
// their callbacks and exits.
const levelsOf = (compiled: Compiled) => [
  compiled.root,
  ...[...compiled.states.values()].map((node) => node.on),
  ...compiled.slots.flatMap((slot) => [slot.callbacks, slot.exits]),
];

/**
 * The `FanOutNeverHandled` warnings of a compiled machine or fragment, read from its declarations
 * alone: one per raise of its own whose slot's fragment handles the event nowhere.
 */
export const fanOutNeverHandled = (compiled: Compiled) =>
  levelsOf(compiled)
    .flatMap((level: Level) => [...level.values()].flat())
    .flatMap((alternative) =>
      alternative.raises.flatMap((raise) => {
        const slot = compiled.slots.find((s) => s.name === raise.slot);

        return slot === undefined || slot.fragment.handledTags.has(raise.event)
          ? []
          : [{ machine: compiled.id, at: alternative.at, slot: raise.slot, event: raise.event }];
      }),
    ) satisfies ReadonlyArray<FanOutNeverHandled>;

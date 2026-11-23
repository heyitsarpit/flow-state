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

// Every handler level of a Compiled: its root's, then each state's.
const levelsOf = (compiled: Compiled) => [
  compiled.root,
  ...[...compiled.states.values()].map((node) => node.on),
];

/**
 * The `FanOutNeverHandled` warnings of a compiled machine and of every fragment it places, read
 * from its declarations alone: one per raise whose slot's fragment handles the event nowhere.
 */
// RETURN_TYPE: recursive: each placed fragment's warnings join the machine's.
export const fanOutNeverHandled = (compiled: Compiled): ReadonlyArray<FanOutNeverHandled> => [
  ...levelsOf(compiled)
    .flatMap((level: Level) => [...level.values()].flat())
    .flatMap((alternative) =>
      alternative.raises.flatMap((raise) => {
        const slot = compiled.slots.find((s) => s.name === raise.slot);

        return slot === undefined || slot.fragment.handledTags.has(raise.event)
          ? []
          : [{ machine: compiled.id, at: alternative.at, slot: raise.slot, event: raise.event }];
      }),
    ),
  ...compiled.slots.flatMap((slot) => fanOutNeverHandled(slot.fragment)),
];

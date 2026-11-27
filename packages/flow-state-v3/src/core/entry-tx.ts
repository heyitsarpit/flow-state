import type { Entry, EntryKey, Held, Placement, ReadSlot, Releasing } from "./entry-view.ts";
import { invalidateUnheldCache } from "./read-rows.ts";
import type { CallId, IncarnationId, World } from "./world.ts";

/**
 * The step-scoped read entry, slot, placement, and releasing writers over the step's draft maps,
 * recording every touched incarnation and read contract so shared entry readers update cleanly.
 */
export const makeTxEntries = ({
  world,
  draftEntries,
  draftSlots,
  draftPlacements,
  draftReleasing,
  clearReadMaps,
  touchAll,
}: {
  readonly world: () => World;
  readonly draftEntries: () => Map<EntryKey, Entry>;
  readonly draftSlots: () => Map<IncarnationId, ReadonlyMap<string, Held<ReadSlot>>>;
  readonly draftPlacements: () => Map<IncarnationId, ReadonlyMap<string, Held<Placement>>>;
  readonly draftReleasing: () => Map<CallId, Releasing>;
  readonly clearReadMaps: () => void;
  readonly touchAll: () => void;
}) => {
  const touchedLives = new Set<IncarnationId>();
  const touchedContracts = new Set<string>();

  const putEntry = (key: EntryKey, entry: Entry) => {
    touchedContracts.add(entry.contract);
    const next = draftEntries();
    invalidateUnheldCache(next);
    next.set(key, entry);
  };

  const dropEntry = (key: EntryKey) => {
    const before = world().entries.get(key);

    if (before === undefined) return;
    touchedContracts.add(before.contract);
    const next = draftEntries();
    invalidateUnheldCache(next);
    next.delete(key);
  };

  const setSlots = (life: IncarnationId, slots: ReadonlyMap<string, Held<ReadSlot>>) => {
    if (slots.size === 0 && !world().slots.has(life)) return;
    touchedLives.add(life);

    if (slots.size === 0) draftSlots().delete(life);
    else draftSlots().set(life, slots);
  };

  const setPlacements = (life: IncarnationId, placements: ReadonlyMap<string, Held<Placement>>) => {
    if (placements.size === 0 && !world().placements.has(life)) return;
    touchedLives.add(life);

    if (placements.size === 0) draftPlacements().delete(life);
    else draftPlacements().set(life, placements);
  };

  const clearReads = () => {
    touchAll();
    clearReadMaps();
  };

  const putReleasing = (call: CallId, releasing: Releasing) => {
    const entry = world().entries.get(releasing.entry);

    if (entry !== undefined) touchedContracts.add(entry.contract);
    draftReleasing().set(call, releasing);
  };

  const dropReleasing = (call: CallId) => {
    const before = world().releasing.get(call);

    if (before === undefined) return;
    const entry = world().entries.get(before.entry);

    if (entry !== undefined) touchedContracts.add(entry.contract);
    draftReleasing().delete(call);
  };

  return {
    touchedLives,
    touchedContracts,
    ops: { putEntry, dropEntry, setSlots, setPlacements, clearReads, putReleasing, dropReleasing },
  };
};

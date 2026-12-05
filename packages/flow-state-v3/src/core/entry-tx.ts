import {
  type Entry,
  type EntryKey,
  type Held,
  type Placement,
  type ReadSlot,
  Releasing,
} from "./entry-view.ts";
import { Option } from "effect";
import { invalidateUnheldCache } from "./read-rows.ts";
import { actorKey, type CallId, type IncarnationId, type World } from "./world.ts";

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
  draftReleasingByActor,
  clearReadMaps,
  touchActor,
  touchAll,
}: {
  readonly world: () => World;
  readonly draftEntries: () => Map<EntryKey, Entry>;
  readonly draftSlots: () => Map<IncarnationId, ReadonlyMap<string, Held<ReadSlot>>>;
  readonly draftPlacements: () => Map<IncarnationId, ReadonlyMap<string, Held<Placement>>>;
  readonly draftReleasing: () => Map<CallId, Releasing>;
  readonly draftReleasingByActor: () => Map<string, ReadonlyMap<CallId, Releasing>>;
  readonly clearReadMaps: () => void;
  readonly touchActor: (key: string) => void;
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
    Releasing.$match(releasing, {
      Read: ({ entry: entryKey }) => {
        const entry = world().entries.get(entryKey);

        if (entry !== undefined) touchedContracts.add(entry.contract);
      },
      Stream: ({ actor }) => {
        if (Option.isSome(actor)) {
          const key = actorKey(actor.value);
          touchActor(key);
          const byActor = draftReleasingByActor();
          const current = new Map(byActor.get(key));
          current.set(call, releasing);
          byActor.set(key, current);
        }
      },
    });
    draftReleasing().set(call, releasing);
  };

  const dropReleasing = (call: CallId) => {
    const before = world().releasing.get(call);

    if (before === undefined) return;
    Releasing.$match(before, {
      Read: ({ entry: entryKey }) => {
        const entry = world().entries.get(entryKey);

        if (entry !== undefined) touchedContracts.add(entry.contract);
      },
      Stream: ({ actor }) => {
        if (Option.isSome(actor)) {
          const key = actorKey(actor.value);
          touchActor(key);
          const byActor = draftReleasingByActor();
          const current = new Map(byActor.get(key));
          current.delete(call);

          if (current.size === 0) byActor.delete(key);
          else byActor.set(key, current);
        }
      },
    });
    draftReleasing().delete(call);
  };

  return {
    touchedLives,
    touchedContracts,
    ops: { putEntry, dropEntry, setSlots, setPlacements, clearReads, putReleasing, dropReleasing },
  };
};

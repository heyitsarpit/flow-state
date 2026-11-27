import { Option } from "effect";
import { type Change, PLACES } from "./change.ts";
import { callSlot, Operation } from "./compiled.ts";
import type { EntrySteps } from "./entries.ts";
import { holderName } from "./entry-view.ts";
import { activeIn, asSingleInput, heldIn } from "./placings.ts";
import type { Scopes } from "./scopes.ts";
import type { StreamSteps } from "./streams.ts";
import type { Tx } from "./tx.ts";
import type { Incarnation } from "./world.ts";

/**
 * The placements' one decision: after a change to an incarnation, each read the active states of
 * the scopes it touched place is placed at the key its select reads on the committed view, and
 * every other placement of those scopes leaves.
 *
 * **Details**
 *
 * A state places a read while it is active, owned by that state's activation; when two active
 * states place one read, the deeper one's placement is the read's. An exit, a re-keyed select and
 * an end are all this one comparison: what the states place now against what the life holds. A
 * scope the change did not touch places what it placed before, so it is not visited.
 */
export const makePlacements = (tx: Tx, entries: EntrySteps, streams: StreamSteps) => {
  // Places and unplaces the reads and streams of the touched scopes by their states and views.
  const placeScopes = (incarnation: Incarnation, scopes: Scopes) => {
    const active = activeIn(tx.machines, incarnation, scopes);

    for (const holder of entries.placementsOf(incarnation))
      if (heldIn(holder, scopes) && !active.has(holderName(holder))) entries.unplace(holder);

    const operations = tx.machines.get(incarnation.actor.machine)?.operations;

    for (const { holder, placing, owner, view, input } of active.values()) {
      const read = Option.filter(
        Option.fromUndefinedOr(operations?.get(holder.operation)),
        Operation.$is("Read"),
      );

      if (Option.isSome(read))
        entries.place(
          incarnation,
          read.value,
          placing,
          Option.getOrElse(input, () =>
            asSingleInput(placing.select.slot, callSlot(placing.select, view)),
          ),
          owner,
          holder.key,
        );
    }

    streams.placeScopes(incarnation, scopes, active);
  };

  /**
   * After a change that moves the state or the committed view, the placements of the scopes it
   * touched follow it; any other change places nothing.
   */
  const decide = (change: Change, written: Option.Option<Incarnation>, scopes: Scopes) => {
    if (PLACES[change._tag] && Option.isSome(written)) placeScopes(written.value, scopes);
  };

  return { decide };
};

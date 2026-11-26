import type { Instance } from "./instances.ts";
import { slotPathOf } from "./instances.ts";
import type { LaneSteps } from "./lanes.ts";
import type { LedgerSteps } from "./ledger.ts";
import type { Tx } from "./tx.ts";
import {
  type ActorId,
  type Head,
  type Incarnation,
  type Lane,
  type LaneId,
  OwnedBy,
  Phase,
  type Queued,
  sameActor,
} from "./world.ts";

/**
 * The work on an identity's lanes at one moment, by lane: each head, and every commit queued, by
 * identity.
 */
export type EarlierWork = {
  readonly heads: ReadonlyMap<LaneId, Head>;
  readonly queued: ReadonlySet<Queued>;
};

/**
 * No work: what a turn whose ends release nothing takes before its members.
 */
export const NO_WORK: EarlierWork = { heads: new Map(), queued: new Set() };

/**
 * What an ended instance's listed cancels release: only the work on its lanes commanded before the
 * turn that ended it. One owner decides that scope, for a turn's ends and an actor's end alike.
 */
export const makeReleases = (tx: Tx, lanes: LaneSteps, ledger: LedgerSteps) => {
  /**
   * The work on an identity's lanes now: taken before a turn's members run, it is what the turn's
   * ends may release; taken at an actor's end, it is all of it.
   */
  const workBefore = (actor: ActorId) => {
    const held = tx.lanesOf(actor);

    return {
      heads: new Map(held.map(([id, lane]) => [id, lane.head])),
      queued: new Set(held.flatMap(([, lane]) => lane.queue)),
    } satisfies EarlierWork;
  };

  // Whether a lane's head was commanded earlier: the same Attempt, and not one the ending turn
  // re-cued from Held by a retry, which makes it that turn's work.
  const headEarlier = (id: LaneId, lane: Lane, earlier: EarlierWork) => {
    const was = earlier.heads.get(id);

    return (
      was !== undefined &&
      was.id === lane.head.id &&
      !(Phase.$is("Held")(was.phase) && !Phase.$is("Held")(lane.head.phase))
    );
  };

  // One lane's release, recorded in the turn that ends the instance: its earlier queued commits
  // end as evidence, and an earlier head is released, one on the wire stepping aside for the work
  // the ending turn queued behind it.
  const release = (id: LaneId, lane: Lane, earlier: EarlierWork) => {
    const at = lanes.atOf(id, lane);

    lanes.releaseQueued(at, (queued) => earlier.queued.has(queued));

    if (!headEarlier(id, lane, earlier)) return;

    lanes.leave(at);
  };

  /**
   * Applies a cancel an ended instance's `whenAbandoned` lists to every lane of the operation that
   * the instance owns, each at its own key, releasing only the work in `earlier`, with every head
   * of it a commit displaced, and lets the operation's Kept rows at the instance's address go. Work
   * the ending turn commanded, a commit or a retry, goes out.
   */
  const releaseOwned = (
    incarnation: Incarnation,
    instance: Instance,
    operation: string,
    earlier: EarlierWork,
  ) => {
    const name = `${slotPathOf(instance)}.${operation}`;

    // A head of the operation the instance owns, on its lane or displaced from it.
    const owned = (work: { readonly operation: string; readonly head: Head }) =>
      work.operation === name &&
      OwnedBy.$is("Scope")(work.head.owner) &&
      work.head.owner.at === instance.at;

    for (const [id, lane] of tx.lanesOf(incarnation.actor))
      if (owned(lane)) release(id, lane, earlier);

    for (const [key, d] of Array.from(tx.world().displaced))
      if (sameActor(d.actor, incarnation.actor) && owned(d)) lanes.leaveDisplaced(key);

    ledger.letGoKeptAt(incarnation.actor, name, instance.at);
  };

  /**
   * The work before a turn's members, taken only when the turn's ends release any.
   */
  const workFor = (actor: ActorId, ends: ReadonlyArray<readonly [Instance, string]>) =>
    ends.length > 0 ? workBefore(actor) : NO_WORK;

  return { workBefore, workFor, releaseOwned };
};

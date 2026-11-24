import { Option } from "effect";
import type { Instance } from "./instances.ts";
import { slotPathOf } from "./instances.ts";
import type { LaneSteps } from "./lanes.ts";
import { pick, type Tx } from "./tx.ts";
import {
  type ActorId,
  type Head,
  type Incarnation,
  type Lane,
  type LaneId,
  OwnedBy,
  Phase,
  type Queued,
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
export const makeReleases = (tx: Tx, lanes: LaneSteps) => {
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

  // One lane's release: its earlier queued commits end NotSent Cancelled, and an earlier head is
  // cancelled by its cell; a head left awaiting its interrupted call steps aside for the work the
  // ending turn queued behind it.
  const release = (
    incarnation: Incarnation,
    instance: Instance,
    id: LaneId,
    lane: Lane,
    earlier: EarlierWork,
  ) => {
    const at = lanes.atOf(id, lane);

    lanes.dropQueued(at, (queued) => earlier.queued.has(queued), "Cancelled");

    if (!headEarlier(id, lane, earlier)) return;

    for (const op of Option.toArray(
      Option.fromUndefinedOr(
        tx.machines.get(incarnation.actor.machine)?.operations.get(lane.operation),
      ),
    ))
      lanes.cancel(
        incarnation,
        op,
        Option.some(pick(lane.head.input, op.keyFields)),
        Option.none(),
        Option.some(instance.at),
      );

    if ((tx.world().lanes.get(id)?.queue.length ?? 0) > 0) lanes.stepAside(at);
  };

  /**
   * Applies a cancel an ended instance's `whenAbandoned` lists to every lane of the operation that
   * the instance owns, each at its own key, releasing only the work in `earlier`. Work the ending
   * turn commanded, a commit or a retry, goes out.
   */
  const releaseOwned = (
    incarnation: Incarnation,
    instance: Instance,
    operation: string,
    earlier: EarlierWork,
  ) => {
    const name = `${slotPathOf(instance)}.${operation}`;

    for (const [id, lane] of tx.lanesOf(incarnation.actor))
      if (
        lane.operation === name &&
        OwnedBy.$is("Scope")(lane.head.owner) &&
        lane.head.owner.at === instance.at
      )
        release(incarnation, instance, id, lane, earlier);
  };

  /**
   * The work before a turn's members, taken only when the turn's ends release any.
   */
  const workFor = (actor: ActorId, ends: ReadonlyArray<readonly [Instance, string]>) =>
    ends.length > 0 ? workBefore(actor) : NO_WORK;

  return { workBefore, workFor, releaseOwned };
};

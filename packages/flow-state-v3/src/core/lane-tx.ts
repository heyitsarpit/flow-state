import { Option } from "effect";
import {
  type ActorId,
  actorKey,
  type Displaced,
  type Lane,
  type LaneId,
  waitOf,
  type World,
} from "./world.ts";

type LaneField = "lanes" | "laneOfWait" | "displaced";

type Drafted<F extends LaneField> = Map<
  World[F] extends ReadonlyMap<infer K, infer _V> ? K : never,
  World[F] extends ReadonlyMap<infer _K, infer V> ? V : never
>;

/**
 * A step's writes to the lanes: each lane with its actor's index and the wait it holds, and the
 * displaced endings an identity is owed; with the reads by actor and by wait.
 */
export const makeTxLanes = (deps: {
  readonly world: () => World;
  readonly draft: <F extends LaneField>(field: F) => Drafted<F>;
  readonly addTo: (field: "lanesOfActor", key: string, member: string) => void;
  readonly removeFrom: (field: "lanesOfActor", key: string, member: string) => void;
  readonly dirty: (key: string) => void;
  readonly moved: (key: string) => void;
  readonly touchActor: (key: string) => void;
}) => {
  const { draft, addTo, removeFrom } = deps;

  const unwait = (id: LaneId, lane: Lane) => {
    const wait = waitOf(lane);

    if (Option.isSome(wait) && deps.world().laneOfWait.get(wait.value) === id)
      draft("laneOfWait").delete(wait.value);
  };

  const putLane = (id: LaneId, lane: Lane) => {
    const key = actorKey(lane.actor);
    const before = deps.world().lanes.get(id);
    draft("lanes").set(id, lane);
    deps.dirty(key);
    deps.moved(key);

    if (before === undefined) addTo("lanesOfActor", key, id);
    else unwait(id, before);

    const wait = waitOf(lane);

    if (Option.isSome(wait)) draft("laneOfWait").set(wait.value, id);
  };

  const dropLane = (id: LaneId) => {
    const before = deps.world().lanes.get(id);

    if (before === undefined) return;

    const key = actorKey(before.actor);
    draft("lanes").delete(id);
    deps.dirty(key);
    deps.moved(key);
    removeFrom("lanesOfActor", key, id);
    unwait(id, before);
  };

  const putDisplaced = (key: string, displaced: Displaced) => {
    draft("displaced").set(key, displaced);
    deps.touchActor(actorKey(displaced.actor));
  };

  const dropDisplaced = (key: string) => {
    const before = deps.world().displaced.get(key);

    if (before === undefined) return;
    draft("displaced").delete(key);
    deps.touchActor(actorKey(before.actor));
  };

  const lanesOf = (actor: ActorId) =>
    [...(deps.world().lanesOfActor.get(actorKey(actor)) ?? [])].flatMap((id) =>
      Option.toArray(
        Option.map(Option.fromUndefinedOr(deps.world().lanes.get(id)), (l) => [id, l] as const),
      ),
    );

  const laneWaiting = (wait: string) =>
    Option.flatMap(Option.fromUndefinedOr(deps.world().laneOfWait.get(wait)), (id) =>
      Option.map(Option.fromUndefinedOr(deps.world().lanes.get(id)), (lane) => [id, lane] as const),
    );

  return { putLane, dropLane, putDisplaced, dropDisplaced, lanesOf, laneWaiting };
};

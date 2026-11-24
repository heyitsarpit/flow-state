import { Option } from "effect";
import type { CleanupOf } from "./evidence.ts";
import type { CallId, World } from "./world.ts";

/**
 * The actor and operation a call runs for, from the world that issued it: a write's lane, with
 * its head's Attempt, or a read's first holder; none for a call the world no longer names.
 */
// RETURN_TYPE: the CleanupOf an issue names, whichever kind of call it is.
export const workOfCall = (world: World, id: CallId): Option.Option<CleanupOf> => {
  const lane = Option.flatMap(Option.fromUndefinedOr(world.laneOfWait.get(id)), (laneId) =>
    Option.fromUndefinedOr(world.lanes.get(laneId)),
  );

  if (Option.isSome(lane))
    return Option.some({
      actor: lane.value.actor,
      operation: lane.value.operation,
      attempt: Option.some(lane.value.head.id),
    });

  const holder = Option.flatMap(Option.fromUndefinedOr(world.callHome.get(id)), (entry) =>
    Option.fromUndefinedOr([...(world.holders.get(entry)?.values() ?? [])][0]),
  );

  return Option.flatMap(holder, ({ life, operation }) =>
    Option.map(
      Option.fromUndefinedOr([...world.incarnations.values()].find((i) => i.id === life)),
      ({ actor }) => ({ actor, operation, attempt: Option.none<string>() }),
    ),
  );
};

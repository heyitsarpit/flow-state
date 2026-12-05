import { Option } from "effect";
import { Releasing } from "./entry-view.ts";
import type { CleanupOf } from "./evidence.ts";
import type { CallId, World } from "./world.ts";
import { StreamTarget } from "./stream-world.ts";

/**
 * The actor and operation a call runs for, from the world that issued it: a write's lane, with
 * its head's Attempt, a read's first holder, or an active/releasing stream call; none for a call
 * the world no longer names.
 */
// RETURN_TYPE: the CleanupOf an issue names, whichever kind of call it is.
export const workOfCall = (world: World, id: CallId): Option.Option<CleanupOf> => {
  const lane = Option.flatMap(Option.fromUndefinedOr(world.laneOfWait.get(id)), (laneId) =>
    Option.fromUndefinedOr(world.lanes.get(laneId)),
  );

  if (Option.isSome(lane))
    return Option.some({
      actor: lane.value.actor,
      store: Option.none(),
      operation: lane.value.operation,
      attempt: Option.some(lane.value.head.id),
    });

  const holder = Option.flatMap(Option.fromUndefinedOr(world.callHome.get(id)), (entry) =>
    Option.fromUndefinedOr([...(world.holders.get(entry)?.values() ?? [])][0]),
  );

  if (Option.isSome(holder))
    return Option.map(
      Option.fromUndefinedOr(
        [...world.incarnations.values()].find((i) => i.id === holder.value.life),
      ),
      ({ actor }) => ({
        actor,
        store: Option.none(),
        operation: holder.value.operation,
        attempt: Option.none<string>(),
      }),
    );

  const streamSession = Option.flatMap(
    Option.fromUndefinedOr(world.streamCallOwner.get(id)),
    (sid) => Option.fromUndefinedOr(world.streams.get(sid)),
  );

  if (Option.isSome(streamSession))
    return StreamTarget.$match(streamSession.value.target, {
      ActorHolder: ({ actor }) =>
        Option.some({
          actor,
          store: Option.none(),
          operation: streamSession.value.operation,
          attempt: Option.none<string>(),
        }),
      StoreListen: ({ scopeKey }) =>
        Option.some({
          actor: { machine: "__store__", name: scopeKey },
          store: Option.some(scopeKey),
          operation: streamSession.value.operation,
          attempt: Option.none<string>(),
        }),
    });

  const rel = world.releasing.get(id);

  if (rel !== undefined && Releasing.$is("Stream")(rel))
    return Option.some({
      actor: Option.getOrElse(rel.actor, () => ({
        machine: "__store__",
        name: Option.getOrElse(rel.store, () => "store"),
      })),
      store: rel.store,
      operation: rel.operation,
      attempt: Option.none<string>(),
    });

  return Option.none();
};

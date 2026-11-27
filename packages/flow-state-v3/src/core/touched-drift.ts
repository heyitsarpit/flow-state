import { Option } from "effect";
import { alarmActor } from "./alarms.ts";
import { Releasing } from "./entry-view.ts";
import { actorKey, type World } from "./world.ts";
import { StreamTarget } from "./stream-world.ts";

// The actors of the entries one map replaced, added or removed between two worlds, by `actorsOf`.
const changedIn = <K, V>(
  before: ReadonlyMap<K, V>,
  after: ReadonlyMap<K, V>,
  actorsOf: (key: K, value: V) => ReadonlyArray<string>,
) =>
  before === after
    ? []
    : [...after, ...before].flatMap(([key, value]) =>
        before.get(key) === after.get(key) ? [] : actorsOf(key, value),
      );

const byKey = (key: string) => [key];

/**
 * The actors whose facts changed between two worlds that `touched` leaves out: each whose
 * incarnation, uses, mail, owed rows, carried parts or record was replaced, added or removed, and
 * each a replaced lane, displaced Attempt or alarm belongs to; none when `touched` names them all.
 *
 * **When to use**
 *
 * In test tooling at a cut, with the world of the cut before it (retained, so no step wrote its
 * maps) and the actors every step since touched (`Out.touched`): the per-step checks look only at
 * those actors, so an actor a step changed and left out would be checked by none of them.
 */
export const touchedDrift = (before: World, after: World, touched: ReadonlySet<string>) => {
  const changed = new Set([
    ...changedIn(before.incarnations, after.incarnations, byKey),
    ...changedIn(before.uses, after.uses, byKey),
    ...changedIn(before.mail, after.mail, byKey),
    ...changedIn(before.owed, after.owed, byKey),
    ...changedIn(before.carried, after.carried, byKey),
    ...changedIn(before.records, after.records, byKey),
    ...changedIn(before.lanes, after.lanes, (_, lane) => [actorKey(lane.actor)]),
    ...changedIn(before.displaced, after.displaced, (_, d) => [actorKey(d.actor)]),
    ...changedIn(before.streams, after.streams, (_, s) =>
      StreamTarget.$is("ActorHolder")(s.target) ? [actorKey(s.target.actor)] : [],
    ),
    ...changedIn(before.releasing, after.releasing, (_, r) =>
      Releasing.$is("Stream")(r) ? Option.toArray(Option.map(r.actor, actorKey)) : [],
    ),
    ...changedIn(before.streamPlacementIssues, after.streamPlacementIssues, (life) => {
      const match = [...after.incarnations.values(), ...before.incarnations.values()].find(
        (i) => i.id === life,
      );

      return match === undefined ? [] : [actorKey(match.actor)];
    }),
    ...changedIn(before.alarms, after.alarms, (_, { alarm }) =>
      Option.toArray(alarmActor(alarm)).map(actorKey),
    ),
  ]);

  return [...changed].filter((key) => !touched.has(key));
};

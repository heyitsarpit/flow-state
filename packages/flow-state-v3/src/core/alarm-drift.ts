import { Duration, Equal, Option } from "effect";
import { Alarm, type Alarmed, alarmKey, earliest } from "./alarms.ts";
import { RuntimeDefaults } from "./defaults.ts";
import { Releasing, Request } from "./entry-view.ts";
import { Life } from "./life.ts";
import { alarmOf, dueRunsOf } from "./schedule-plan.ts";
import { isInFlight } from "./tx.ts";
import { actorKey, type Incarnation, type World } from "./world.ts";
import { StreamPhase, type StreamSessionId, StreamTarget } from "./stream-world.ts";

const streamAlarmsFor = (world: World, open: boolean, sessionIds: Iterable<StreamSessionId>) => {
  if (!open) return [];

  const result: Array<readonly [string, Option.Option<number>]> = [];

  for (const id of sessionIds) {
    const session = world.streams.get(id);

    if (session === undefined) continue;

    const actor = StreamTarget.$is("ActorHolder")(session.target)
      ? Option.some(session.target.actor)
      : Option.none();

    if (Option.isSome(session.idleDueAt))
      result.push([alarmKey(Alarm.StreamIdle({ session: session.id, actor })), session.idleDueAt]);

    if (StreamPhase.$is("Reconnecting")(session.phase) && Option.isSome(session.phase.dueAt))
      result.push([
        alarmKey(Alarm.StreamReconnect({ session: session.id, actor })),
        session.phase.dueAt,
      ]);
  }

  return result;
};

// The alarms one incarnation owes, by key: a `Schedule` alarm per due run while it is awake (used,
// the Runtime open), a `Grace` while it is free (live, unused, no lane in flight, no mail),
// and stream idle/reconnect alarms for its active sessions.
const owedBy = (world: World, incarnation: Incarnation) => {
  const open = Life.$is("Open")(world.life);
  const key = actorKey(incarnation.actor);
  const used = (world.uses.get(key) ?? []).length > 0;

  const inFlight = [...(world.lanesOfActor.get(key) ?? [])].some((id) =>
    Option.exists(Option.fromUndefinedOr(world.lanes.get(id)), isInFlight),
  );

  const schedules = open && used ? dueRunsOf(incarnation) : [];
  const free = open && !used && !inFlight && !world.mail.has(key);
  const grace = Alarm.Grace({ actor: incarnation.actor, incarnation: incarnation.id });

  const owes = schedules.map((due) => [alarmKey(alarmOf(due)), Option.some(due.dueAt)] as const);
  const streamOwes = streamAlarmsFor(world, open, world.streamsOfActor.get(key) ?? []);

  return free
    ? [...owes, ...streamOwes, [alarmKey(grace), Option.none<number>()] as const]
    : [...owes, ...streamOwes];
};

/**
 * The alarms a world owes, by key, from its owner facts: each incarnation's (`owedBy`), non-actor
 * stream alarms, a `Bound` while the Runtime disposes, and a `Collect` per Idle unheld entry.
 */
const owed = (world: World) => {
  const open = Life.$is("Open")(world.life);

  const bound = Life.$is("Disposing")(world.life)
    ? [[alarmKey(Alarm.Bound()), Option.none<number>()] as const]
    : [];

  // A `Collect` per entry that is Idle and unheld: one with no `gcTime` was removed at once.
  const collects = [...world.entries].flatMap(([entry, e]) =>
    Request.$is("Idle")(e.request) && Option.isSome(e.unheldSince)
      ? [[alarmKey(Alarm.Collect({ entry })), Option.none<number>()] as const]
      : [],
  );

  // A `CollectEntity` per entity record no answer, claim or mark holds.
  const collectsEntity = [...world.entityStore.unheld.keys()].map(
    (record) => [alarmKey(Alarm.CollectEntity({ record })), Option.none<number>()] as const,
  );

  const providerGrace =
    open && world.provider.uses === 0 && Option.isSome(world.provider.dueAt)
      ? [[alarmKey(Alarm.ProviderGrace()), Option.none<number>()] as const]
      : [];

  const storeStreamIds: Array<StreamSessionId> = [];

  for (const session of world.streams.values())
    if (StreamTarget.$is("StoreListen")(session.target)) storeStreamIds.push(session.id);

  const storeStreams = streamAlarmsFor(world, open, storeStreamIds);

  return new Map([
    ...[...world.incarnations.values()].flatMap((incarnation) => owedBy(world, incarnation)),
    ...storeStreams,
    ...bound,
    ...collects,
    ...collectsEntity,
    ...providerGrace,
  ]);
};

// Whether a held alarm stands for a fact the world still owes it for, by `owed`. A silence is not
// judged: its owner fact is the store's unanswered batch, which the World does not keep. A release's
// alarm is judged only while held, at its call's release plus the disposal bound: once taken, its
// absence is the fact that the call is overdue, so no missing one is reported.
const ownedBy =
  (world: World, wanted: ReadonlyMap<string, Option.Option<number>>) =>
  (key: string, { alarm, at }: Alarmed) =>
    Alarm.$match(alarm, {
      Silent: () => true,
      Bound: () => wanted.has(key),
      Release: ({ call }) =>
        Option.exists(Option.fromUndefinedOr(world.releasing.get(call)), (r) =>
          Releasing.$match(r, {
            Read: ({ since }) => since + Duration.toMillis(RuntimeDefaults.disposalBound) === at,
            Stream: ({ since }) => since + Duration.toMillis(RuntimeDefaults.disposalBound) === at,
          }),
        ),
      Collect: () => wanted.has(key),
      CollectEntity: () => wanted.has(key),
      Grace: () => wanted.has(key),
      ProviderGrace: () => wanted.has(key),
      Schedule: () =>
        Option.exists(Option.flatten(Option.fromUndefinedOr(wanted.get(key))), (t) => t === at),
      StreamIdle: () =>
        Option.exists(Option.flatten(Option.fromUndefinedOr(wanted.get(key))), (t) => t === at),
      StreamReconnect: () =>
        Option.exists(Option.flatten(Option.fromUndefinedOr(wanted.get(key))), (t) => t === at),
    });

/**
 * The alarms' match: the alarms a world holds that no owner fact owes, and the owner
 * facts with no alarm, each named by its key; none when the alarms match.
 */
export const alarmDrift = (world: World) => {
  const wanted = owed(world);
  const owns = ownedBy(world, wanted);

  // The host holds one wake exactly while an alarm is due, at the earliest deadline.
  const wake = earliest(world.alarms);

  const held = Equal.equals(wake, world.wake)
    ? []
    : [`the host's wake is not at the earliest alarm`];

  const orphans = [...world.alarms].flatMap(([key, alarmed]) =>
    owns(key, alarmed) ? [] : [`${key} has no owner fact`],
  );

  const missing = [...wanted.keys()].flatMap((key) =>
    world.alarms.has(key) ? [] : [`${key} has no alarm`],
  );

  return [...held, ...orphans, ...missing];
};

/**
 * The alarms' match for the given actors: the `Schedule` and `Grace` alarms held for them that no
 * owner fact owes, and their owner facts with no alarm; and the host's wake at the earliest alarm.
 *
 * **When to use**
 *
 * In test tooling after each step, over the actors the step touched (`Out.touched`): an untouched
 * actor's facts and alarms are the ones last checked. {@link alarmDrift} judges every alarm at cuts.
 */
export const touchedAlarmDrift = (world: World, actors: ReadonlySet<string>) => {
  const wanted = new Map(
    [...actors].flatMap((key) =>
      Option.match(Option.fromUndefinedOr(world.incarnations.get(key)), {
        onNone: () => [],
        onSome: (incarnation) => owedBy(world, incarnation),
      }),
    ),
  );

  const owns = ownedBy(world, wanted);

  const held = Equal.equals(earliest(world.alarms), world.wake)
    ? []
    : [`the host's wake is not at the earliest alarm`];

  const orphans = [...actors].flatMap((actor) =>
    [...(world.alarmsOfActor.get(actor) ?? [])].flatMap((key) =>
      Option.exists(Option.fromUndefinedOr(world.alarms.get(key)), (alarmed) => owns(key, alarmed))
        ? []
        : [`${key} has no owner fact`],
    ),
  );

  const missing = [...wanted.keys()].flatMap((key) =>
    world.alarms.has(key) ? [] : [`${key} has no alarm`],
  );

  return [...held, ...orphans, ...missing];
};

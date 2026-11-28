import { Data, Equal, Option } from "effect";
import {
  type ActivationId,
  type ActorId,
  actorKey,
  type ArmingId,
  type CallId,
  Command,
  type IncarnationId,
  type TicketId,
} from "./world.ts";
import type { StreamSessionId } from "./stream-world.ts";

/**
 * What a host alarm stands for: one owner fact with a deadline, at most one alarm per fact.
 *
 * **Details**
 *
 * - `Bound`: the Runtime's disposal is in progress; at its deadline the bound passes.
 * - `Silent`: a storage ticket is awaited; at its deadline the silence is reported.
 * - `Release`: a call is releasing its holders; at its deadline it is released.
 * - `Collect`: an entry is idle and unheld; at its deadline it is collected.
 * - `Grace`: an actor is free (unused, no lane in flight, no mail); at its deadline it ends.
 * - `Schedule`: a due run of an awake scope; at its deadline its firing is queued.
 */
export type Alarm = Data.TaggedEnum<{
  Bound: {};
  Silent: { ticket: TicketId };
  Release: { call: CallId };
  Collect: { entry: string };
  // An entity record no answer, claim or mark holds: collected one `entityGcTime` after.
  CollectEntity: { record: string };
  Grace: { actor: ActorId; incarnation: IncarnationId };
  ProviderGrace: {};
  // `scope`: the instance whose timer it is, by its id; none for the root's.
  Schedule: {
    actor: ActorId;
    incarnation: IncarnationId;
    scope: Option.Option<ActivationId>;
    schedule: string;
    track: string;
    arming: ArmingId;
  };
  StreamIdle: { session: StreamSessionId; actor: Option.Option<ActorId> };
  StreamReconnect: { session: StreamSessionId; actor: Option.Option<ActorId> };
}>;

/**
 * Constructors and matchers for {@link Alarm}.
 */
export const Alarm = Data.taggedEnum<Alarm>();

/**
 * An alarm with its deadline.
 */
export type Alarmed = { readonly alarm: Alarm; readonly at: number };

/**
 * The owner fact an alarm stands for, as text: the key it is kept under, so a fact has one alarm.
 */
export const alarmKey = (alarm: Alarm) =>
  Alarm.$match(alarm, {
    Bound: () => "bound",
    Silent: ({ ticket }) => `silent ${ticket}`,
    Release: ({ call }) => `release ${call}`,
    Collect: ({ entry }) => `collect ${entry}`,
    CollectEntity: ({ record }) => `collect ${record}`,
    Grace: ({ incarnation }) => `grace ${incarnation}`,
    ProviderGrace: () => "provider grace",
    Schedule: ({ incarnation, arming }) => `schedule ${incarnation} ${String(arming)}`,
    StreamIdle: ({ session }) => `streamIdle ${session}`,
    StreamReconnect: ({ session }) => `streamReconnect ${session}`,
  });

/**
 * The actor an alarm is for: a schedule's or a grace's; none for a Runtime-wide or entry alarm.
 */
export const alarmActor = (alarm: Alarm) =>
  Alarm.$match(alarm, {
    Bound: () => Option.none<ActorId>(),
    Silent: () => Option.none<ActorId>(),
    Release: () => Option.none<ActorId>(),
    Collect: () => Option.none<ActorId>(),
    CollectEntity: () => Option.none<ActorId>(),
    Grace: ({ actor }) => Option.some(actor),
    ProviderGrace: () => Option.none<ActorId>(),
    Schedule: ({ actor }) => Option.some(actor),
    StreamIdle: ({ actor }) => actor,
    StreamReconnect: ({ actor }) => actor,
  });

// The order of the kinds due at one instant: endings and releases settle before a firing reads
// the lanes.
const KIND_ORDER = {
  Bound: 0,
  Silent: 1,
  Release: 2,
  Collect: 3,
  CollectEntity: 3,
  Grace: 4,
  Schedule: 5,
  ProviderGrace: 6,
  StreamIdle: 7,
  StreamReconnect: 8,
} as const satisfies Record<Alarm["_tag"], number>;

/**
 * Orders alarms due together: by deadline, then kind, then `within` for two of one kind (a
 * schedule's due order; the order they were set otherwise, which a stable sort keeps).
 */
export const byDeadline = (within: (a: Alarm, b: Alarm) => number) => (a: Alarmed, b: Alarmed) =>
  a.at - b.at ||
  KIND_ORDER[a.alarm._tag] - KIND_ORDER[b.alarm._tag] ||
  (a.alarm._tag === b.alarm._tag ? within(a.alarm, b.alarm) : 0);

/**
 * The earliest deadline among the alarms, if any: when the host's one wake is owed.
 */
export const earliest = (alarms: ReadonlyMap<string, Alarmed>) => {
  let first: Alarmed | undefined;

  for (const alarmed of alarms.values())
    if (first === undefined || alarmed.at < first.at) first = alarmed;

  return Option.map(Option.fromUndefinedOr(first), (a) => a.at);
};

/**
 * The step-scoped alarm and host-wake operations, over the step's draft `alarms` map and
 * `alarmsOfActor` index.
 */
export const makeTxAlarms = ({
  world,
  draftAlarms,
  clearWake,
  setWake,
  addOfActor,
  removeOfActor,
  touchActor,
  dirtyActor,
  now,
  command,
}: {
  readonly world: () => {
    readonly alarms: ReadonlyMap<string, Alarmed>;
    readonly wake: Option.Option<number>;
  };
  readonly draftAlarms: () => Map<string, Alarmed>;
  readonly clearWake: () => void;
  readonly setWake: (at: Option.Option<number>) => void;
  readonly addOfActor: (actor: string, key: string) => void;
  readonly removeOfActor: (actor: string, key: string) => void;
  readonly touchActor: (actor: string) => void;
  readonly dirtyActor: (actor: string) => void;
  readonly now: number;
  readonly command: (command: Command) => void;
}) => {
  let moved = false;

  const setAlarm = (alarm: Alarm, at: number) => {
    const key = alarmKey(alarm);
    const before = world().alarms.get(key);

    if (before?.at === at) return;
    moved = true;
    draftAlarms().set(key, { alarm, at });

    const actor = alarmActor(alarm);

    if (Option.isNone(actor)) return;
    const owner = actorKey(actor.value);
    touchActor(owner);

    if (before === undefined) addOfActor(owner, key);
  };

  const clearAlarm = (alarm: Alarm) => {
    const key = alarmKey(alarm);

    if (!world().alarms.has(key)) return;
    moved = true;
    draftAlarms().delete(key);

    const actor = alarmActor(alarm);

    if (Option.isNone(actor)) return;
    const owner = actorKey(actor.value);
    touchActor(owner);
    removeOfActor(owner, key);

    if (Alarm.$is("Grace")(alarm)) dirtyActor(owner);
  };

  const clearAlarmsWhere = (match: (alarm: Alarm) => boolean) => {
    for (const { alarm } of world().alarms.values()) if (match(alarm)) clearAlarm(alarm);
  };

  const takeDue = () => {
    clearWake();
    moved = true;

    const due = [...world().alarms.values()].filter((a) => a.at <= now);

    for (const { alarm } of due) clearAlarm(alarm);

    return due;
  };

  const wake = () => {
    if (!moved) return;

    const next = earliest(world().alarms);

    if (Equal.equals(next, world().wake)) return;
    setWake(next);
    command(
      Option.match(next, { onNone: () => Command.Sleep(), onSome: (at) => Command.Wake({ at }) }),
    );
  };

  return {
    setAlarm,
    clearAlarm,
    clearAlarmsWhere,
    takeDue,
    wake,
    alarmed: (alarm: Alarm) => Option.fromUndefinedOr(world().alarms.get(alarmKey(alarm))),
  };
};

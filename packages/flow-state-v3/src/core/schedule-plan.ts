import { Option, Result } from "effect";
import {
  callSlot,
  type Compiled,
  Delay,
  Operation,
  operationOf as compiledOperationOf,
  Planned,
  type Schedule,
  type ScheduleInput,
  type Series,
  type StepSchedule,
} from "./compiled.ts";
import { TIMER_LIMIT_MS } from "./defaults.ts";
import { laneKeyText } from "./lane-moves.ts";
import { rowOf, type Row } from "./rows.ts";
import type { Machines } from "./tx.ts";
import {
  type ActivationId,
  type ActorId,
  actorKey,
  byCodeUnits,
  type Incarnation,
  subjectOf,
  trackOf,
  type World,
} from "./world.ts";
import {
  type Address,
  type AddressKey,
  type Instance,
  ROOT,
  slotPathOf,
  withinAddress,
} from "./instances.ts";
import { type Scope, scopeOf } from "./reads.ts";
import { Alarm } from "./alarms.ts";
import { Arming, type Run, Scheduled, timersIn, Timing, type Tracked } from "./timers.ts";

/**
 * Schedules' plans: delays, steps, the order timers fire in and what a record saves of them.
 */
const NO_SCHEDULES: ReadonlyArray<Schedule> = [];

/**
 * The schedules a machine declares on one state, by machine id.
 */
export const schedulesOf = (machines: Machines, machine: string) => (path: string) =>
  machines.get(machine)?.states.get(path)?.schedules ?? NO_SCHEDULES;

/**
 * The schedules declared on a leaf's chain, outermost state first, each state's in declaration
 * order: the order equal deadlines fire in.
 */
export const declaredOn = (machines: Machines, incarnation: Incarnation) =>
  Option.match(Option.fromUndefinedOr(machines.get(incarnation.actor.machine)), {
    onNone: () => NO_SCHEDULES,
    onSome: (compiled) => declaredIn(compiled, incarnation.state),
  });

/**
 * The schedules declared in one scope at its leaf: its root level's, then its chain's, outermost
 * state first, each in declaration order.
 */
export const declaredIn = (compiled: Compiled, state: string) => [
  ...compiled.rootSchedules,
  ...(compiled.states.get(state)?.chain ?? []).flatMap(
    (path) => compiled.states.get(path)?.schedules ?? NO_SCHEDULES,
  ),
];

/**
 * One scope whose schedules run: an incarnation's root (no id), or one of its instances (its id),
 * with its machine, its leaf, what its callbacks read and its schedules.
 */
export type Scoped = {
  readonly incarnation: Incarnation;
  readonly scope: Option.Option<ActivationId>;
  readonly compiled: Compiled;
  readonly state: string;
  readonly prefix: string;
  readonly scopeAddress: Option.Option<Address>;
  readonly reads: Scope;
  readonly schedules: ReadonlyMap<string, Scheduled>;
};

/**
 * An incarnation's root scope.
 */
export const rootScoped = (compiled: Compiled, incarnation: Incarnation) =>
  ({
    incarnation,
    scope: Option.none(),
    compiled,
    state: incarnation.state,
    prefix: "",
    scopeAddress: Option.none(),
    reads: scopeOf(incarnation),
    schedules: incarnation.schedules,
  }) satisfies Scoped;

/**
 * One of an incarnation's instances as a scope: a fragment reads no context.
 */
export const instanceScoped = (incarnation: Incarnation, instance: Instance) =>
  ({
    incarnation,
    scope: Option.some(instance.id),
    compiled: instance.slot.fragment,
    state: instance.state,
    prefix: `${slotPathOf(instance)}.`,
    scopeAddress: Option.some(instance.address),
    reads: { state: instance.state, memory: instance.memory, context: {}, props: {}, copy: {} },
    schedules: instance.schedules,
  }) satisfies Scoped;

/**
 * The instance of an incarnation an id names, if it is still there.
 */
export const instanceWithId = (incarnation: Incarnation, id: ActivationId) =>
  Option.fromUndefinedOr([...incarnation.instances.values()].find((i) => i.id === id));

const mergedPolicyFields = (existing: Row, next: Row, base: Row) => {
  if (!("uncertain" in existing && "uncertain" in next)) return base;

  const policy = {
    ...base,
    uncertain: existing.uncertain || next.uncertain,
    waiting: existing.waiting || next.waiting,
  };

  if (existing.outstanding !== undefined && next.outstanding !== undefined)
    return { ...policy, outstanding: existing.outstanding + next.outstanding };

  return policy;
};

// RETURN_TYPE: merges concurrent .each copy rows into the shared Row union.
const mergedRow = (existing: Row, next: Row): Row => {
  const winner = next.pending ? next : existing;

  const retryCount = next.pending
    ? next.retryCount
    : Math.max(existing.retryCount, next.retryCount);

  let row: Row = { pending: existing.pending || next.pending, retryCount };

  if (winner.attempt !== undefined) row = { ...row, attempt: winner.attempt };

  if (winner.progress !== undefined) row = { ...row, progress: winner.progress };

  return mergedPolicyFields(existing, next, row);
};

/**
 * The rows of an actor's write lanes, by operation and key text: what a snapshot shows and what a
 * schedule's `keys` and pause reasons read.
 */
const putOperationRow = (
  world: World,
  machines: Machines,
  prefix: string,
  scopeAddress: Option.Option<Address>,
  rows: Map<string, Map<string, Row>>,
  id: Parameters<World["lanes"]["get"]>[0],
) => {
  const lane = world.lanes.get(id);

  if (lane === undefined || (prefix !== "" && !lane.operation.startsWith(prefix))) return;

  if (
    Option.isSome(scopeAddress) &&
    !Option.exists(subjectOf(lane.head.owner), (at) => withinAddress(scopeAddress.value, at))
  )
    return;

  const keyText = laneKeyText(machines, lane);

  if (Option.isNone(keyText)) return;

  const name = prefix === "" ? lane.operation : lane.operation.slice(prefix.length);

  const operation = Option.filter(
    compiledOperationOf(machines, lane.actor.machine, lane.operation),
    Operation.$is("Write"),
  );

  const byKey = rows.get(name) ?? new Map<string, Row>();
  const row = rowOf(lane, operation);
  const existing = byKey.get(keyText.value);
  byKey.set(keyText.value, existing === undefined ? row : mergedRow(existing, row));
  rows.set(name, byKey);
};

export const operationsOf = (
  world: World,
  machines: Machines,
  actor: ActorId,
  prefix = "",
  scopeAddress: Option.Option<Address> = Option.none(),
) => {
  const rows = new Map<string, Map<string, Row>>();

  for (const id of world.lanesOfActor.get(actorKey(actor)) ?? [])
    putOperationRow(world, machines, prefix, scopeAddress, rows, id);

  return rows;
};

/**
 * One step a schedule plans: its delay in milliseconds, the Effect Schedule it steps and that
 * step's output (none for a Duration).
 */
export type Step = {
  readonly ms: number;
  readonly series: Option.Option<Series>;
  // FLOW_STATE_ALLOW_UNKNOWN: an Effect Schedule step's output, whatever its type.
  readonly output: unknown;
};

/**
 * A computed or stepped delay: a finite negative one counts as zero; NaN, infinite or past the
 * host timer's limit is out of range.
 */
export const inRange = (ms: number) =>
  Number.isFinite(ms) && ms <= TIMER_LIMIT_MS
    ? Result.succeed(Math.max(ms, 0))
    : Result.fail<"OutOfRange">("OutOfRange");

/**
 * A series' id for the host's stepper: one per timer and arming time.
 */
export const seriesId = (actor: ActorId, track: string, armedAt: number) =>
  `${actorKey(actor)}\u0000${track}\u0000${String(armedAt)}`;

// A step of an Effect Schedule, as a schedule asks the host for it.
type Stepping = (series: Series, attempt: number) => ReturnType<StepSchedule>;

// A step's delay checked, as the Step a timer runs with.
const checked = (
  schedule: Schedule,
  ms: number,
  series: Option.Option<Series>,
  // FLOW_STATE_ALLOW_UNKNOWN: an Effect Schedule step's output, whatever its type.
  output: unknown,
) =>
  Result.mapBoth(inRange(ms), {
    onFailure: () => schedule.slot,
    onSuccess: (inside) => Option.some<Step>({ ms: inside, series, output }),
  });

// The first step of an Effect Schedule; none when it is complete before one.
const firstOfSeries = (schedule: Schedule, series: Series, step: Stepping) =>
  Result.flatMap(Result.try({ try: () => step(series, 1), catch: () => schedule.slot }), (first) =>
    Option.match(first, {
      onNone: () => Result.succeed(Option.none<Step>()),
      onSome: ({ ms, output }) => checked(schedule, ms, Option.some(series), output),
    }),
  );

/**
 * The first step of a schedule armed now: its delay from the read, a fixed one as written, a
 * computed or stepped one checked; none when its Effect Schedule is complete before its first
 * step. A callback that throws, or a delay out of range, fails with the schedule's slot.
 */
export const firstStep = (schedule: Schedule, read: ScheduleInput, step: Stepping) =>
  Result.flatMap(
    Delay.$match(schedule.delay, {
      Fixed: ({ planned }) => Result.succeed(planned),
      Computed: ({ plan }) => callSlot(plan, read),
    }),
    (planned) =>
      Planned.$match(planned, {
        Ms: ({ ms }) => checked(schedule, ms, Option.none(), undefined),
        Stepped: ({ series }) => firstOfSeries(schedule, series, step),
      }),
  );

/**
 * A run due, with the incarnation and scope, the schedule's place among its scope's declared
 * schedules, and the timer it belongs to.
 */
export type Due = {
  readonly incarnation: Incarnation;
  readonly scope: Option.Option<ActivationId>;
  readonly slot: string;
  readonly tracked: Tracked;
  readonly run: Run;
  readonly dueAt: number;
};

const keyTextOf = (tracked: Tracked) =>
  Option.match(tracked.key, { onNone: () => "", onSome: (k) => k.text });

/**
 * Orders timers due together: by deadline, then actor admission, then outermost state and
 * declaration order, then key in code-unit order.
 */
const byDue = (machines: Machines) => {
  const placeOf = (d: Due) =>
    Option.match(d.scope, {
      onNone: () => declaredOn(machines, d.incarnation),
      onSome: (id) =>
        Option.match(instanceWithId(d.incarnation, id), {
          onNone: () => NO_SCHEDULES,
          onSome: (i) => declaredIn(i.slot.fragment, i.state),
        }),
    }).findIndex((s) => s.slot === d.slot);

  // A root's timers before its instances', each instance's by its id, the order it started in.
  const scopeRank = (d: Due) => Option.getOrElse(d.scope, () => 0);

  return (a: Due, b: Due) =>
    a.dueAt - b.dueAt ||
    a.incarnation.started - b.incarnation.started ||
    scopeRank(a) - scopeRank(b) ||
    placeOf(a) - placeOf(b) ||
    byCodeUnits(keyTextOf(a.tracked), keyTextOf(b.tracked));
};

// A timer's run while it is due, with its deadline.
const dueRunOf = (
  incarnation: Incarnation,
  scope: Option.Option<ActivationId>,
  slot: string,
  tracked: Tracked,
) =>
  Arming.$is("Armed")(tracked.arming) && Timing.$is("Due")(tracked.arming.run.timing)
    ? Option.some({
        incarnation,
        scope,
        slot,
        tracked,
        run: tracked.arming.run,
        dueAt: tracked.arming.run.timing.dueAt,
      })
    : Option.none<Due>();

// Every due run of one scope's schedules, in their order.
const dueIn = (
  incarnation: Incarnation,
  scope: Option.Option<ActivationId>,
  schedules: ReadonlyMap<string, Scheduled>,
) =>
  [...schedules.entries()].flatMap(([slot, scheduled]) =>
    timersIn(scheduled).flatMap((tracked) =>
      Option.toArray(dueRunOf(incarnation, scope, slot, tracked)),
    ),
  );

/**
 * The due runs of one scope of an incarnation, by its address key: the root's, or a live
 * instance's; none for a frozen or absent instance.
 */
export const dueRunsIn = (incarnation: Incarnation, key: AddressKey) => {
  if (key === ROOT) return dueIn(incarnation, Option.none(), incarnation.schedules);

  const instance = incarnation.instances.get(key);

  return instance?.status === "Live"
    ? dueIn(incarnation, Option.some(instance.id), instance.schedules)
    : [];
};

/**
 * Every due run of an incarnation, its root's then each live instance's, in their schedules'
 * order: a frozen instance's timers keep their deadlines and have no alarm.
 */
export const dueRunsOf = (incarnation: Incarnation) => [
  ...dueIn(incarnation, Option.none(), incarnation.schedules),
  ...[...incarnation.instances.values()]
    .filter((i) => i.status === "Live")
    .flatMap((i) => dueIn(incarnation, Option.some(i.id), i.schedules)),
];

/**
 * The due runs of an incarnation whose deadline has passed, in firing order: those that came due
 * while it was asleep, each fired once when it wakes.
 */
export const overdueIn = (machines: Machines, incarnation: Incarnation, now: number) =>
  dueRunsOf(incarnation)
    .filter((d) => d.dueAt <= now)
    .toSorted(byDue(machines));

/**
 * The alarm a due run of an awake incarnation has.
 */
export const alarmOf = (due: Due) =>
  Alarm.Schedule({
    actor: due.incarnation.actor,
    incarnation: due.incarnation.id,
    scope: due.scope,
    schedule: due.slot,
    track: trackOf(due.slot, due.tracked.key),
    arming: due.run.arming,
  });

/**
 * The timer a host alarm or a firing names, by its schedule placement slot (or name) and its
 * timer's track: one lookup, never a scan of the schedule's timers.
 */
export const trackedAt = (
  incarnation: Incarnation,
  scope: Option.Option<ActivationId>,
  name: string,
  track: string,
) =>
  Option.flatMap(
    Option.flatMap(schedulesAt(incarnation, scope), (s) =>
      Option.fromUndefinedOr(
        s.get(name) ??
          [...s.values()].find((entry) => timersIn(entry).some((t) => t.name === name)),
      ),
    ),
    (scheduled) => {
      if (Scheduled.$is("Single")(scheduled)) return Option.some(scheduled.timer);

      const sep = track.indexOf("\u0000");

      return sep >= 0
        ? Option.fromUndefinedOr(scheduled.timers.get(track.slice(sep + 1)))
        : Option.none();
    },
  );

/**
 * A scope's schedules: the root's, or a live instance's by its id.
 */
export const schedulesAt = (incarnation: Incarnation, scope: Option.Option<ActivationId>) =>
  Option.match(scope, {
    onNone: () => Option.some(incarnation.schedules),
    onSome: (id) =>
      Option.map(
        Option.filter(instanceWithId(incarnation, id), (i) => i.status === "Live"),
        (i) => i.schedules,
      ),
  });

// The due run a schedule alarm stands for.
const dueOf = (world: World, alarm: Alarm) =>
  Alarm.$match(alarm, {
    Bound: () => Option.none<Due>(),
    Silent: () => Option.none<Due>(),
    Release: () => Option.none<Due>(),
    Collect: () => Option.none<Due>(),
    CollectEntity: () => Option.none<Due>(),
    Grace: () => Option.none<Due>(),
    ProviderGrace: () => Option.none<Due>(),
    StreamIdle: () => Option.none<Due>(),
    StreamReconnect: () => Option.none<Due>(),
    Schedule: ({ actor, scope, schedule, track }) =>
      Option.flatMap(
        Option.fromUndefinedOr(world.incarnations.get(actorKey(actor))),
        (incarnation) =>
          Option.flatMap(trackedAt(incarnation, scope, schedule, track), (tracked) =>
            dueRunOf(incarnation, scope, schedule, tracked),
          ),
      ),
  });

/**
 * Orders two schedule alarms due together by their runs' firing order, so equal deadlines fire in
 * one order whatever order they were set in; any other two compare equal.
 */
export const scheduleOrder = (world: World, machines: Machines) => {
  const order = byDue(machines);

  return (a: Alarm, b: Alarm) =>
    Option.match(Option.all([dueOf(world, a), dueOf(world, b)]), {
      onNone: () => 0,
      onSome: ([x, y]) => order(x, y),
    });
};

import { Option } from "effect";
import { Alarm, alarmKey } from "../core/alarms.ts";
import { Operation, operationOf, type Values } from "../core/compiled.ts";
import { Releasing, Request } from "../core/entry-view.ts";
import { StreamPhase } from "../core/stream-world.ts";
import type { Timers, TimerView } from "../timer-types.ts";
import { laneKeyText } from "../core/lane-moves.ts";
import type { Delivery } from "../core/ledger.ts";
import { type Life, lifecycleOf } from "../core/life.ts";
import { isInFlight } from "../core/tx.ts";
import type { Channel } from "../core/vocabulary.ts";
import {
  type ActorKey,
  actorKey,
  type AttemptId,
  type Lane,
  type Phase,
  type Use,
  type World,
} from "../core/world.ts";
import type { BoundKeyedBy } from "../contract.ts";
import type { AnyDefinition } from "../definition.ts";
import type { Parts } from "../derive.ts";
import type { Diagnostic } from "../error.ts";
import type { Driver } from "./driver.ts";
import { internalsOf, type Runtime, type Snapshot, snapshotOf } from "./runtime.ts";

/**
 * A write lane head's phase, as the cut's `phase` names it.
 */
export type PhaseTag = Phase["_tag"];

/**
 * One read of a Runtime's state, as plain data: every live actor's snapshot, each write lane,
 * each owed ending, each armed timer, the uses of each identity and the lifecycle.
 *
 * **Details**
 *
 * Actors are named by their stored key (machine, then name). A lane's `operation` is the
 * definition's operation name, `contract` its contract's id, `state` InFlight or Held (an Idle lane
 * is not listed), `phase` its head's phase tag, `key` its key text (none for an unkeyed operation)
 * and `retryCount` its head's re-sends. An owed row's `delivery` is its delivery tag. A timer's
 * `dueAt` is known for a schedule only. `lifecycle` is the Runtime's life: Inert, Booting, Open, Failed, Disposing, Disposed or
 * Stopped.
 * `Ds` is the Runtime's app's definitions: snapshots and operation names are theirs.
 */
export type RuntimeCut<Ds extends AnyDefinition = AnyDefinition> = {
  readonly sequence: number;
  readonly now: number;
  readonly version: number;
  readonly work: ReadonlyArray<CutWork>;
  readonly actors: ReadonlyArray<{
    readonly actor: ActorKey;
    readonly snapshot: SnapshotOf<Ds>;
    readonly props: Values;
    readonly revision: number;
    readonly mailbox: number;
    readonly schedules: ReadonlyArray<CutSchedule>;
    readonly placements: ReadonlyArray<string>;
    readonly incarnations: ReadonlyArray<{
      readonly address: string;
      readonly status: "active" | "frozen";
    }>;
    readonly issues: ReadonlyArray<Diagnostic>;
    readonly uses: ReadonlyArray<Use>;
  }>;
  readonly lanes: ReadonlyArray<{
    readonly actor: ActorKey;
    readonly operation: OperationOf<Ds>;
    readonly contract: string;
    readonly state: "InFlight" | "Held";
    readonly key: Option.Option<string>;
    readonly attempt: AttemptId;
    // What the server keys the head's sends by: its Attempt's id, or the values of the input
    // fields its contract declares as its idempotency.
    readonly keyedBy: ReadonlyArray<KeyedByIn<Ds>>;
    readonly phase: Phase["_tag"];
    readonly retryCount: number;
  }>;
  readonly owed: ReadonlyArray<{
    readonly actor: ActorKey;
    readonly operation: OperationOf<Ds>;
    readonly attempt: Option.Option<AttemptId>;
    readonly channel: Channel;
    readonly reason: string;
    readonly delivery: Delivery["_tag"];
  }>;
  readonly timers: ReadonlyArray<{
    readonly kind: Alarm["_tag"];
    readonly actor: Option.Option<ActorKey>;
    readonly dueAt: Option.Option<number>;
  }>;
  readonly uses: ReadonlyArray<{ readonly actor: ActorKey; readonly uses: ReadonlyArray<Use> }>;
  // Each lazy entry of the app and whether this Runtime has adopted it; eager entries are not listed.
  readonly lazyEntries: ReadonlyArray<{
    readonly id: string;
    readonly state: "Inactive" | "Adopted";
  }>;
  readonly releasing: ReadonlyArray<{
    readonly operation: string;
    readonly key: string;
    readonly age: number;
    readonly overdue: boolean;
  }>;
  readonly resources: ReadonlyArray<{
    readonly key: string;
    readonly operation: string;
    readonly state: "Empty" | "Landed";
    readonly holds: number;
  }>;
  readonly streams: ReadonlyArray<{
    readonly operation: string;
    readonly key: string;
    readonly state: string;
    readonly drop: Option.Option<number>;
    readonly proof: Option.Option<string>;
    readonly flags: ReadonlyArray<string>;
  }>;
  readonly domains: ReadonlyArray<{
    readonly entity: string;
    readonly records: number;
    readonly queued: number;
  }>;
  readonly persistence: "Persisted" | "NoPersistence" | "SecondTabNoPersistence";
  readonly lifecycle: Life["_tag"];
};

/**
 * A schedule's timer in the cut: running with when it is due, or paused with the time it has left
 * and the reasons that pause it; a keyed one's key beside it.
 */
export type CutSchedule =
  | {
      readonly name: string;
      readonly status: "running";
      readonly dueAt: number;
      readonly key: Option.Option<Values>;
    }
  | {
      readonly name: string;
      readonly status: "paused";
      readonly left: number;
      readonly pausedBy: ReadonlyArray<string>;
      readonly key: Option.Option<Values>;
    };

/**
 * Work the Runtime has open and what it waits for: a write's reply or its release, a read's
 * answer, a stream's next value, or a released call's end.
 */
export type CutWork = {
  readonly kind: "write" | "read" | "stream" | "release";
  readonly operation: string;
  readonly waitsFor: "reply" | "release" | "answer" | "values" | "end";
};

// One snapshot of any of the app's definitions.
type SnapshotOf<Ds extends AnyDefinition> = Ds extends AnyDefinition ? Snapshot<Ds> : never;

/**
 * An operation name of any of the app's definitions.
 */
export type OperationOf<Ds extends AnyDefinition> = Ds extends AnyDefinition
  ? keyof Parts<Ds>["Operations"] & string
  : never;

// FLOW_STATE_ALLOW_UNKNOWN: erased AnyDefinition exposes unknown keyedBy elements.
type KeyedByIn<Ds extends AnyDefinition> = Parts<Ds>["Tree"] extends
  | readonly []
  | readonly [unknown, ...ReadonlyArray<unknown>]
  ? Ds extends AnyDefinition
    ? {
        readonly [K in keyof Parts<Ds>["Operations"]]: Parts<Ds>["Operations"][K] extends {
          readonly kind: "write";
        }
          ? BoundKeyedBy<Parts<Ds>["Operations"][K]>
          : never;
      }[keyof Parts<Ds>["Operations"]]
    : never
  : unknown;

const contractOf = (driver: Driver, machine: string, operation: string) =>
  Option.match(operationOf(driver.machines, machine, operation), {
    onNone: () => operation,
    onSome: (op) => op.contract,
  });

// What the server keys a lane's head by, as its write's contract declares it.
const keyedByOf = (driver: Driver, lane: Lane) =>
  Option.match(
    Option.filter(
      operationOf(driver.machines, lane.actor.machine, lane.operation),
      Operation.$is("Write"),
    ),
    {
      onNone: () => [lane.head.id],
      onSome: (op) =>
        op.idempotency === "attempt"
          ? [lane.head.id]
          : op.idempotency.map((field) => lane.head.input[field]),
    },
  );

type KeyedTimer = { readonly key: Values } & TimerView;

// RETURN_TYPE: a type guard states the keyed list it narrows a schedule's timers to.
const isKeyed = (timers: Timers[string]): timers is ReadonlyArray<KeyedTimer> =>
  Array.isArray(timers);

// RETURN_TYPE: one row of the exported cut's schedules.
const rowOf = (name: string, timer: TimerView, key: Option.Option<Values>): CutSchedule =>
  "dueAt" in timer
    ? { name, status: "running", dueAt: timer.dueAt, key }
    : { name, status: "paused", left: timer.left, pausedBy: timer.pausedBy, key };

const scheduleRows = (snapshot: Snapshot) =>
  Object.entries(snapshot.schedules).flatMap(([name, timers]: readonly [string, Timers[string]]) =>
    isKeyed(timers)
      ? timers.map((timer) => rowOf(name, timer, Option.some(timer.key)))
      : [rowOf(name, timers, Option.none())],
  );

const workOf = (driver: Driver) => {
  const world = driver.world();

  return [
    ...[...world.lanes.values()].map((lane) => ({
      kind: "write" as const,
      operation: lane.operation,
      waitsFor: isInFlight(lane) ? ("reply" as const) : ("release" as const),
    })),
    ...[...world.entries.values()]
      .filter((entry) => Request.$is("Running")(entry.request))
      .map((entry) => ({
        kind: "read" as const,
        operation: entry.read.operation,
        waitsFor: "answer" as const,
      })),
    ...[...world.streams.values()].map((session) => ({
      kind: "stream" as const,
      operation: session.operation,
      waitsFor: "values" as const,
    })),
    ...[...world.releasing.values()].map((released) => ({
      kind: "release" as const,
      operation: released.operation,
      waitsFor: "end" as const,
    })),
  ];
};

/**
 * One commit of a Runtime, kept to be read later: its World, its clock and publication version,
 * each actor's revision and the evidence sequence then.
 */
export type CutPoint = {
  readonly world: World;
  readonly now: number;
  readonly version: number;
  readonly revisions: ReadonlyMap<string, number>;
  readonly sequence: number;
};

/**
 * The commit a Runtime stands at now, kept so its cut can be read later.
 */
export const cutPointOf = (runtime: Runtime) => {
  const { driver, evidence } = internalsOf(runtime);
  const world = driver.world();

  return {
    world,
    now: driver.now(),
    version: driver.publication.version(),
    revisions: new Map(
      [...world.incarnations.values()].map((live) => {
        const key = actorKey(live.actor);

        return [key, driver.publication.revisionOf(key)] as const;
      }),
    ),
    sequence: evidence.sequence(),
  };
};

/**
 * Reads a Runtime's committed state as its {@link RuntimeCut}: plain data, raw values; at a kept
 * {@link CutPoint} when given, reading its World, clock, version, revisions and sequence.
 */
// RETURN_TYPE: the exported RuntimeCut contract.
export const cutOf = (
  runtime: Runtime,
  at: Option.Option<CutPoint> = Option.none(),
): RuntimeCut => {
  const internals = internalsOf(runtime);
  const { entries } = internals;
  const live = internals.driver;

  const driver: Driver = Option.match(at, {
    onNone: () => live,
    onSome: (point) => ({
      ...live,
      machines: live.machines,
      world: () => point.world,
      now: () => point.now,
      publication: {
        ...live.publication,
        version: () => point.version,
        revisionOf: (key: string) => point.revisions.get(key) ?? 0,
      },
    }),
  });

  const world = driver.world();
  const now = driver.now();

  const actorOf = (alarm: Alarm) =>
    Alarm.$match(alarm, {
      Schedule: ({ actor }) => Option.some(actorKey(actor)),
      Grace: ({ actor }) => Option.some(actorKey(actor)),
      Silent: () => Option.none<ActorKey>(),
      Bound: () => Option.none<ActorKey>(),
      Release: () => Option.none<ActorKey>(),
      Collect: () => Option.none<ActorKey>(),
      CollectEntity: () => Option.none<ActorKey>(),
      ProviderGrace: () => Option.none<ActorKey>(),
      StreamIdle: ({ actor }) => Option.map(actor, actorKey),
      StreamReconnect: ({ actor }) => Option.map(actor, actorKey),
    });

  return {
    sequence: Option.match(at, {
      onNone: () => internals.evidence.sequence(),
      onSome: (point) => point.sequence,
    }),
    now,
    version: driver.publication.version(),
    work: workOf(driver),
    actors: [...world.incarnations.values()].flatMap((live) =>
      Option.toArray(
        Option.map(snapshotOf(driver, live.actor), (snapshot) => {
          const key = actorKey(live.actor);

          return {
            actor: key,
            snapshot,
            props: live.props,
            revision: driver.publication.revisionOf(key),
            mailbox: world.mail.get(key)?.length ?? 0,
            schedules: scheduleRows(snapshot),
            placements: [...(world.placements.get(live.id)?.keys() ?? [])],
            incarnations: [...live.instances.values()].map((instance) => ({
              address: instance.at,
              status: instance.status === "Live" ? ("active" as const) : ("frozen" as const),
            })),
            issues: snapshot.issues,
            uses: world.uses.get(key) ?? [],
          };
        }),
      ),
    ),
    lanes: [...world.lanes.values()].map((lane) => ({
      actor: actorKey(lane.actor),
      operation: lane.operation,
      contract: contractOf(driver, lane.actor.machine, lane.operation),
      state: isInFlight(lane) ? "InFlight" : "Held",
      key: laneKeyText(driver.machines, lane),
      attempt: lane.head.id,
      keyedBy: keyedByOf(driver, lane),
      phase: lane.head.phase._tag,
      retryCount: lane.head.retryCount,
    })),
    owed: [...world.owed.values()].flat().map((row) => ({
      actor: actorKey(row.actor),
      operation: row.operation,
      attempt: row.attempt,
      channel: row.channel,
      reason: row.reason,
      delivery: row.delivery._tag,
    })),
    timers: [...world.alarms.values()].map(({ alarm, at }) => ({
      kind: alarm._tag,
      actor: actorOf(alarm),
      dueAt: Alarm.$is("Schedule")(alarm) ? Option.some(at) : Option.none<number>(),
    })),
    uses: [...world.uses].map(([actor, uses]) => ({ actor, uses })),
    releasing: [...world.releasing].map(([call, released]) => ({
      operation: released.operation,
      key: Releasing.$match(released, {
        Read: ({ entry }) => entry,
        Stream: ({ keyText }) => keyText,
      }),
      age: now - released.since,
      overdue: !world.alarms.has(alarmKey(Alarm.Release({ call }))),
    })),
    resources: [...world.entries].map(([key, entry]) => ({
      key,
      operation: entry.read.operation,
      state: Option.isSome(entry.data) ? ("Landed" as const) : ("Empty" as const),
      holds: world.holders.get(key)?.size ?? 0,
    })),
    streams: [...world.streams.values()].map((session) => ({
      operation: session.operation,
      key: session.keyText,
      state: session.phase._tag,
      drop: Option.map(session.drop, (d) => d.at),
      proof: StreamPhase.$is("Live")(session.phase) ? session.phase.proof : Option.none<string>(),
      flags: [...session.flags],
    })),
    domains: domainsOf(world.entityStore),
    persistence: persistenceOf(world.persistence, internals.evidence.secondTab()),
    lazyEntries: entries.view(),
    lifecycle: lifecycleOf(world.life),
  };
};

const persistenceOf = (saved: boolean, secondTab: boolean) => {
  if (saved) return "Persisted" as const;

  return secondTab ? ("SecondTabNoPersistence" as const) : ("NoPersistence" as const);
};

const domainsOf = (store: ReturnType<Driver["world"]>["entityStore"]) => {
  const byEntity = new Map<string, { records: number; queued: number }>();

  const row = (key: string) => {
    const entity = key.split("|")[0] ?? key;
    const at = byEntity.get(entity) ?? { records: 0, queued: 0 };

    byEntity.set(entity, at);

    return at;
  };

  for (const key of store.records.keys()) row(key).records += 1;

  for (const [key, queue] of store.queues) row(key).queued += queue.length;

  return [...byEntity].map(([entity, counts]) => ({ entity, ...counts }));
};

import { Option } from "effect";
import { Alarm, alarmKey } from "../core/alarms.ts";
import { Operation, operationOf, type Values } from "../core/compiled.ts";
import { Releasing, Request } from "../core/entry-view.ts";
import {
  type BookmarkLeaf,
  type StreamSession,
  StreamPhase,
  StreamTarget,
} from "../core/stream-world.ts";
import { holdsSensitive } from "./sensitive.ts";
import type { Timers, TimerView } from "../timer-types.ts";
import { laneKeyText } from "../core/lane-moves.ts";
import type { Delivery } from "../core/ledger.ts";
import { type Life, lifecycleOf } from "../core/life.ts";
import { isInFlight, type Machines } from "../core/tx.ts";
import type { Channel } from "../core/vocabulary.ts";
import {
  type ActorId,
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
import { internalsOf, type Runtime, type Snapshot, snapshotOf } from "./runtime.ts";
import { snapshotIn } from "./snapshot.ts";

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
    // The latest value and when it came, none when its output Schema marks it sensitive.
    // FLOW_STATE_ALLOW_UNKNOWN: a stream's value has its contract's output type.
    readonly last: Option.Option<{ readonly value: unknown; readonly at: number }>;
    // The position its actor's bookmark holds.
    // FLOW_STATE_ALLOW_UNKNOWN: a position has its contract's position type.
    readonly bookmark: Option.Option<unknown>;
    readonly filled: boolean;
    // Whether a missed notice is owed: its bookmark was reset and not yet told.
    readonly owesMissed: boolean;
    // The connection attempts since its last `Live`.
    readonly reconnects: number;
  }>;
  readonly domains: ReadonlyArray<{
    readonly entity: string;
    readonly records: number;
    readonly queued: number;
  }>;
  readonly persistence: "Persisted" | "NoPersistence" | "SecondTabNoPersistence";
  readonly lifecycle: Life["_tag"];
  // Each applied payload in apply order, with the actors it inserted that still live and those a
  // hydrate use still holds; and each staged lazy piece with its payload's capture instant.
  readonly hydration: {
    readonly payloads: ReadonlyArray<{
      readonly id: string;
      readonly capturedAt: number;
      readonly inserted: ReadonlyArray<ActorKey>;
      readonly held: ReadonlyArray<ActorKey>;
    }>;
    readonly staged: ReadonlyArray<{ readonly key: string; readonly capturedAt: number }>;
  };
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

const contractOf = (machines: Machines, machine: string, operation: string) =>
  Option.match(operationOf(machines, machine, operation), {
    onNone: () => operation,
    onSome: (op) => op.contract,
  });

// What the server keys a lane's head by, as its write's contract declares it.
const keyedByOf = (machines: Machines, lane: Lane) =>
  Option.match(
    Option.filter(
      operationOf(machines, lane.actor.machine, lane.operation),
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

const workOf = (world: World) => [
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

/**
 * One commit of a Runtime, kept to be read later: its World, its clock and publication version,
 * each actor's revision, the evidence sequence, the lazy entries and whether a second tab held the
 * scope then, with the machines that read them. It holds no Runtime.
 */
export type CutPoint = {
  readonly world: World;
  readonly now: number;
  readonly version: number;
  readonly revisionOf: (key: string) => number;
  readonly sequence: number;
  readonly machines: Machines;
  readonly lazyEntries: RuntimeCut["lazyEntries"];
  readonly secondTab: boolean;
};

// What a cut reads: a commit's world and counters, and each actor's published snapshot.
type CutSource = {
  readonly world: World;
  readonly now: number;
  readonly version: number;
  readonly revisionOf: (key: string) => number;
  readonly sequence: number;
  readonly machines: Machines;
  readonly snapshot: (actor: ActorId) => Option.Option<Snapshot>;
  readonly lazyEntries: RuntimeCut["lazyEntries"];
  readonly secondTab: boolean;
};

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

// The machine whose actor a stream session delivers to; a store listener's has none.
const holderMachine = (session: StreamSession) =>
  StreamTarget.$is("ActorHolder")(session.target) ? session.target.actor.machine : "";

// The bookmark leaf a stream session's actor holds for it, at its root or its instance.
const leafOf = (world: World, session: StreamSession) => {
  if (!StreamTarget.$is("ActorHolder")(session.target)) return Option.none<BookmarkLeaf>();

  const { actor, subject, operation } = session.target;
  const live = world.incarnations.get(actorKey(actor));

  const leaves = Option.match(subject, {
    onNone: () => live?.bookmarks.get(operation),
    onSome: (address) => live?.instances.get(address)?.bookmarks.get(operation),
  });

  return Option.fromUndefinedOr(leaves?.get(session.keyText));
};

// RETURN_TYPE: the exported RuntimeCut contract.
const cutFrom = (source: CutSource): RuntimeCut => {
  const { world, now, machines } = source;

  return {
    sequence: source.sequence,
    now,
    version: source.version,
    work: workOf(world),
    actors: [...world.incarnations.values()].flatMap((live) =>
      Option.toArray(
        Option.map(source.snapshot(live.actor), (snapshot) => {
          const key = actorKey(live.actor);

          return {
            actor: key,
            snapshot,
            props: live.props,
            revision: source.revisionOf(key),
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
      contract: contractOf(machines, lane.actor.machine, lane.operation),
      state: isInFlight(lane) ? "InFlight" : "Held",
      key: laneKeyText(machines, lane),
      attempt: lane.head.id,
      keyedBy: keyedByOf(machines, lane),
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
    streams: [...world.streams.values()].map((session) => {
      const leaf = leafOf(world, session);
      const op = operationOf(machines, holderMachine(session), session.operation);

      const sensitive = Option.exists(Option.filter(op, Operation.$is("Stream")), (stream) =>
        holdsSensitive(stream.outputJson.ast),
      );

      return {
        operation: session.operation,
        key: session.keyText,
        state: session.phase._tag,
        drop: Option.map(session.drop, (d) => d.at),
        proof: StreamPhase.$is("Live")(session.phase) ? session.phase.proof : Option.none<string>(),
        flags: [...session.flags],
        last: sensitive ? Option.none() : session.latestValue,
        bookmark: sensitive ? Option.none() : Option.flatMap(leaf, (l) => l.at),
        filled: Option.exists(leaf, (l) => l.filled),
        owesMissed: Option.exists(leaf, (l) => l.resetPending),
        reconnects: session.reconnectAttempt,
      };
    }),
    domains: domainsOf(world.entityStore),
    persistence: persistenceOf(world.persistence, source.secondTab),
    lazyEntries: source.lazyEntries,
    lifecycle: lifecycleOf(world.life),
    hydration: hydrationOf(world),
  };
};

// Provenance, derived from the applied payloads, the staged pieces and the uses: an inserted actor
// whose incarnation ended is no longer listed.
// RETURN_TYPE: the exported RuntimeCut contract's member, its actor keys branded.
const hydrationOf = (world: World): RuntimeCut["hydration"] => ({
  payloads: [...world.hydrated].map(([id, applied]) => {
    const inserted = [...applied.inserted].filter(
      ([key, one]) => world.incarnations.get(key)?.id === one.incarnation,
    );

    return {
      id,
      capturedAt: applied.capturedAt,
      inserted: inserted.map(([, one]) => actorKey(one.actor)),
      held: inserted
        .filter(
          ([key, one]) =>
            one.claim === "Unclaimed" && (world.uses.get(key) ?? []).includes("hydrate"),
        )
        .map(([, one]) => actorKey(one.actor)),
    };
  }),
  staged: [...world.staged].map(([key, piece]) => ({ key, capturedAt: piece.capturedAt })),
});

/**
 * Reads a kept {@link CutPoint} as its {@link RuntimeCut}: each actor's snapshot as its World
 * published it, read from the point alone.
 */
export const cutAt = (point: CutPoint) =>
  cutFrom({ ...point, snapshot: (actor) => snapshotIn(point.world, point.machines, actor) });

/**
 * Reads a Runtime's committed state now as its {@link RuntimeCut}: plain data, raw values.
 */
export const cutOf = (runtime: Runtime) => {
  const { driver, evidence, entries } = internalsOf(runtime);

  return cutFrom({
    world: driver.world(),
    now: driver.now(),
    version: driver.publication.version(),
    revisionOf: driver.publication.revisionOf,
    sequence: evidence.sequence(),
    machines: driver.machines,
    snapshot: (actor) => snapshotOf(driver, actor),
    lazyEntries: entries.view(),
    secondTab: evidence.secondTab(),
  });
};

const persistenceOf = (saved: boolean, secondTab: boolean) => {
  if (saved) return "Persisted" as const;

  return secondTab ? ("SecondTabNoPersistence" as const) : ("NoPersistence" as const);
};

const domainsOf = (store: World["entityStore"]) => {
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

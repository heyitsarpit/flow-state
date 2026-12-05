import { Brand, Option, Schema } from "effect";
import { withEntityReader } from "../core/entity-snapshot.ts";
import { answerView } from "../core/entity-pages.ts";
import { recordView } from "../core/entity-view.ts";
import { asItIs } from "../core/frozen.ts";
import { begunInstances } from "../core/instance-steps.ts";
import { laneViewFrom } from "../core/lane-view.ts";
import { pendingOwners } from "../core/serve.ts";
import { LaneView } from "../core/turn.ts";
import { savedScheduleIssues } from "../core/schedule-issues.ts";
import { issuesOf } from "../core/issues-of.ts";
import { operationsOf } from "../core/schedule-plan.ts";
import { Operation, publicMemory } from "../core/compiled.ts";
import type { Compiled, Values } from "../core/compiled.ts";
import { inputOfName } from "../core/identity.ts";
import { admitHydrated } from "../core/admit.ts";
import { positionKey } from "../core/persist.ts";
import { shownMemory, shownOf, shownState } from "../core/shown.ts";
import { create } from "../core/tree.ts";
import { actorLifecycleOf, type Lifecycle, restingLifecycleOf } from "../core/life.ts";
import { type AnyRow, idleWriteRow, isWriteRow } from "../core/rows.ts";
import { entryRowAt, readRowsOf } from "../core/read-rows.ts";
import { streamRowsOf } from "../core/stream-rows.ts";
import type { Machines } from "../core/tx.ts";
import type { DetailsOf } from "../core/catalog.ts";
import type { LiveIssueCode } from "../core/vocabulary.ts";
import {
  type ActivationId,
  type ActorId,
  actorKey,
  type Issue,
  type Lane,
  type LaneId,
  sourceText,
  type World,
} from "../core/world.ts";
import { Staged } from "../core/hydrate-merge.ts";
import { fateText, notPersisted, type Unread, unreadCode } from "../core/fate.ts";
import type { AnyDefinition, Operations } from "../definition.ts";
import { diagnosticOf, type Finding } from "../error.ts";
import {
  backed,
  check,
  GuardOutcome,
  shareSnapshotBacking,
  type SnapshotBacking,
} from "./check.ts";
import type { Driver } from "./driver.ts";
import {
  liveTimersOf,
  NO_TIMERS,
  savedTimersOf,
  type Timers,
  type TimersOf,
  type TimerView,
} from "./snapshot-timers.ts";
import type { Snapshot } from "./snapshot-types.ts";

export { check, GuardOutcome, shareSnapshotBacking };

export type { Snapshot, Timers, TimersOf, TimerView };

type IssueDetails = Pick<DetailsOf<"GuardDefect">, "refused" | "slot">;

type Place = ReadonlyArray<string | number>;

// The code each recorded issue is shown under: a refused turn (a denial code, not a diagnostic)
// is the configuration it was given; a store's refusal names no reason of its own.
const ISSUE_FINDING = {
  InvalidTurn: (path: Place, details: IssueDetails) => ({
    code: "InvalidConfiguration",
    path,
    details,
  }),
  GuardDefect: (path: Place, details: IssueDetails) => ({
    code: "GuardDefect",
    path,
    details,
  }),
  Defect: (path: Place, details: IssueDetails) => ({ code: "Defect", path, details }),
  StorageFailure: (path: Place, details: IssueDetails) => ({
    code: "StorageFailure",
    path,
    details: { ...details, reason: "failed" },
  }),
  CleanupFailed: (path: Place, details: IssueDetails) => ({
    code: "CleanupFailed",
    path,
    details,
  }),
  ReleaseOverdue: (path: Place, details: IssueDetails) => ({
    code: "ReleaseOverdue",
    path,
    details,
  }),
  UserClosure: (path: Place, details: IssueDetails) => ({ code: "UserClosure", path, details }),
  SelectedNoKey: (path: Place, details: IssueDetails) => ({
    code: "SelectedNoKey",
    path,
    details,
  }),
} as const satisfies Record<LiveIssueCode, (path: Place, details: IssueDetails) => Finding>;

// An open issue as the Diagnostic a snapshot shows: its identity and source in the path, the
// refusal and the callback slot that failed in details.
// A slot bound to a provider of a lazy machine not adopted is shown as the provider it lacks.
const issueOf = (actor: ActorId, issue: Issue) => {
  const path = [actor.machine, actor.name, sourceText(issue.source)];

  return diagnosticOf(
    issue.code === "MissingContextProvider"
      ? { code: "MissingContextProvider", path, details: {} }
      : ISSUE_FINDING[issue.code](path, {
          refused: issue.code,
          slot: Option.getOrNull(issue.slot),
        }),
    Option.none(),
  );
};

type UnreadDetails = DetailsOf<"RecordKept">;

// The code a record the boot did not read is shown under.
const UNREAD_FINDING = {
  RecordKept: (path: Place, details: UnreadDetails) => ({
    code: "RecordKept",
    path,
    details,
  }),
  RecordShapeChanged: (path: Place, details: UnreadDetails) => ({
    code: "RecordShapeChanged",
    path,
    details,
  }),
  RecordUndecodable: (path: Place, details: UnreadDetails) => ({
    code: "RecordUndecodable",
    path,
    details,
  }),
} as const satisfies Record<
  ReturnType<typeof unreadCode>,
  (path: Place, details: UnreadDetails) => Finding
>;

// A record the boot did not read, as the Diagnostic its snapshot shows: its code, and what
// happens to its bytes by its fate (Records Fates).
const unreadOf = (actor: ActorId, unread: Unread) =>
  diagnosticOf(
    UNREAD_FINDING[unreadCode(unread)]([actor.machine, actor.name], {
      fate: unread.fate._tag,
      detail: fateText(unread.fate),
    }),
    Option.none(),
  );

// The memory an ensure would start an identity with: what a kept record's snapshot shows.
const freshStart = (compiled: Compiled, actor: ActorId) =>
  create(compiled, inputOfName(compiled, actor.name));

type Shows = Pick<Snapshot, "state" | "memory" | "lifecycle"> &
  Partial<Pick<Snapshot, "context" | "props" | "issues" | "schedules">>;

const projectedWrite = (
  op: Extract<Operation, { readonly _tag: "Write" }>,
  byKey: Option.Option<ReadonlyMap<string, AnyRow>>,
) => {
  if (op.keyFields.length === 0)
    return Option.flatMap(byKey, (rows) => Option.fromUndefinedOr(rows.values().next().value)).pipe(
      Option.getOrElse(() => idleWriteRow(op)),
    );

  return Option.match(byKey, {
    onNone: () => [],
    onSome: (rows) =>
      [...rows.entries()].map(([text, row]) => ({
        ...row,
        key:
          isWriteRow(row) && row.attempt !== undefined
            ? row.attempt.key
            : Option.getOrElse(Schema.decodeUnknownOption(op.key)(text), () => ({})),
      })),
  });
};

const projectedOp = (op: Operation, byKey: Option.Option<ReadonlyMap<string, AnyRow>>) => {
  if (Operation.$is("Write")(op)) return projectedWrite(op, byKey);

  if (op.keyFields.length === 0)
    return Option.getOrUndefined(
      Option.flatMap(byKey, (rows) => Option.fromUndefinedOr(rows.values().next().value)),
    );

  return Option.match(byKey, {
    onNone: () => [],
    onSome: (rows) => [...rows.values()],
  });
};

/**
 * Projects raw core operation rows onto the actor's public `Operations` shape for snapshots and rule checks.
 */
export const projectedOps = (compiled: Compiled, raw: Operations) => {
  const ops = new Map<string, ReadonlyMap<string, AnyRow>>(raw);

  for (const [name, op] of compiled.operations) {
    if (name in Map.prototype) continue;

    Object.defineProperty(ops, name, {
      value: projectedOp(op, Option.fromUndefinedOr(raw.get(name))),
      enumerable: true,
      configurable: true,
    });
  }

  return ops;
};

const shownAs = (operations: Operations, shows: Shows) =>
  ({
    state: shows.state,
    memory: shows.memory,
    operations,
    lifecycle: shows.lifecycle,
    context: shows.context ?? {},
    props: shows.props ?? {},
    issues: shows.issues ?? [],
    schedules: shows.schedules ?? NO_TIMERS,
  }) satisfies Snapshot;

const UNMINTED = Brand.nominal<ActivationId>()(0);

const activationsFor = (compiled: Compiled, state: string) =>
  (compiled.states.get(state)?.chain ?? []).map(() => UNMINTED);

const freshBacking = (compiled: Compiled, memory: Values) => {
  const activations = activationsFor(compiled, compiled.initial);

  const instances = begunInstances(
    () => UNMINTED,
    { compiled, state: compiled.initial, activations },
    memory,
    Option.none(),
    () => undefined,
  );

  return { activations, instances };
};

const actorLanesOf = (world: World, actor: ActorId) => {
  const lanes = new Map<LaneId, Lane>();

  for (const id of world.lanesOfActor.get(actorKey(actor)) ?? []) {
    const lane = world.lanes.get(id);

    if (lane !== undefined) lanes.set(id, lane);
  }

  return lanes;
};

// RETURN_TYPE: fixes the shared SnapshotBacking signature across resting and empty snapshots.
const idleBacking = (
  compiled: Compiled,
  state: string,
  activations: ReadonlyArray<ActivationId>,
  memory: Values,
  instances: SnapshotBacking["instances"],
): SnapshotBacking => ({
  compiled,
  state,
  activations,
  history: new Map(),
  memory,
  context: {},
  instances,
  lane: () => LaneView.Idle(),
  owns: () => false,
});

/**
 * The outside snapshot of a fresh local or shared actor before its incarnation begins: its initial
 * leaf state, memory from its input, defaults merged with initial props and its host lifecycle.
 */
export const initialSnapshot = (
  compiled: Compiled,
  input: Values,
  props: Values,
  lifecycle: Lifecycle,
) => {
  const memory = create(compiled, input);
  const { activations, instances } = freshBacking(compiled, memory);

  const definedProps = Object.fromEntries(
    Object.entries(props).filter(([, value]) => value !== undefined),
  );

  return outsideOf(
    compiled,
    backed(
      shownAs(projectedOps(compiled, new Map()), {
        state: shownState(compiled.initial, instances),
        memory: shownMemory(compiled, memory, instances),
        lifecycle,
        props: { ...compiled.props.defaults, ...definedProps },
      }),
      Option.some(idleBacking(compiled, compiled.initial, activations, memory, instances)),
    ),
  );
};

// RETURN_TYPE: an Option of the snapshot: none when the identity has no incarnation and no record.
// Each world's snapshots, by identity key: a world never changes, so its snapshot of an identity
// is made once and read as the same object.
const snapshotsOf = new WeakMap<World, Map<string, Option.Option<Snapshot>>>();

/**
 * The entity reader a snapshot of a world carries: records and answers read at that world, with
 * the store revision it read them at.
 */
export const entityReaderAt = (world: World, machines: Machines) => ({
  rev: world.entityStore.rev,
  record: (entity: string, key: Values, pick: Option.Option<ReadonlyArray<string>>) =>
    recordView(world, machines, entity, key, pick),
  answer: (domain: string, entry: string, input: Values) =>
    answerView(world, machines, domain, entry, input),
  entry: (contract: string, keyText: string) => entryRowAt(world, machines, contract, keyText),
});

// A snapshot with its entity reader, off its face.
const withReader = (snapshot: Option.Option<Snapshot>, world: World, machines: Machines) =>
  Option.map(snapshot, (s) => withEntityReader(s, entityReaderAt(world, machines)));

export const snapshotIn = (world: World, machines: Machines, actor: ActorId) => {
  const key = actorKey(actor);
  const known = snapshotsOf.get(world)?.get(key);

  if (known !== undefined) return known;

  const made = withReader(snapshotAt(world, machines, actor), world, machines);
  const byKey = snapshotsOf.get(world) ?? new Map<string, Option.Option<Snapshot>>();

  byKey.set(key, made);
  snapshotsOf.set(world, byKey);

  return made;
};

/**
 * The hydrated piece a world stages for an identity's position while its lazy machine waits for
 * adoption, if any.
 */
export const stagedPosition = (world: World, actor: ActorId) =>
  Option.filter(
    Option.fromUndefinedOr(world.staged.get(positionKey(actor))),
    Staged.$is("Position"),
  );

/**
 * The snapshot a staged position shows before its lazy machine is adopted, decoded with that
 * machine as a hydrated record is admitted; none when the piece does not admit.
 */
export const stagedSnapshot = (
  world: World,
  machines: Machines,
  compiled: Compiled,
  actor: ActorId,
  piece: Staged,
) =>
  Option.flatMap(
    Option.fromUndefinedOr(
      admitHydrated(new Map([[compiled.id, compiled]]), new Map([[positionKey(actor), piece.text]]))
        .records[0],
    ),
    (record) =>
      snapshotAt(
        { ...world, records: new Map([[actorKey(actor), record]]) },
        new Map([...machines, [compiled.id, compiled]]),
        actor,
      ),
  );

const snapshotAt = (world: World, machines: Machines, actor: ActorId) => {
  const key = actorKey(actor);
  const compiled = machines.get(actor.machine);
  const live = world.incarnations.get(key);
  const record = world.records.get(key);
  const ended = world.ended.get(key);
  const withOps = (raw: Operations) => (compiled === undefined ? raw : projectedOps(compiled, raw));
  const shown = (shows: Shows) => shownAs(withOps(operationsOf(world, machines, actor)), shows);

  if (live !== undefined) {
    const context = Object.fromEntries([...live.context].map(([slot, s]) => [slot, s.value]));
    const actorLanes = actorLanesOf(world, actor);
    const pending = pendingOwners(actorLanes.values());

    return Option.some(
      backed(
        shownAs(
          withOps(
            new Map<string, ReadonlyMap<string, AnyRow>>([
              ...operationsOf(world, machines, actor),
              ...readRowsOf(world, machines, live),
              ...streamRowsOf(world, machines, live),
            ]),
          ),
          {
            state: shownState(live.state, live.instances),
            memory: Option.match(Option.fromUndefinedOr(machines.get(actor.machine)), {
              onNone: () => live.memory,
              onSome: (compiled) => shownOf(compiled, live, Option.none()),
            }),
            lifecycle: actorLifecycleOf(world.life),
            context,
            props: live.props,
            issues: issuesOf(world, machines, live).map((issue) => issueOf(actor, issue)),
            schedules: liveTimersOf(live),
          },
        ),
        Option.map(Option.fromUndefinedOr(compiled), (c) => ({
          compiled: c,
          state: live.state,
          activations: live.activations,
          history: live.history,
          memory: live.memory,
          context,
          instances: live.instances,
          lane: laneViewFrom(actorLanes, machines, live, asItIs),
          owns: (activation) => pending.has(activation),
        })),
      ),
    );
  }

  if (record !== undefined)
    return Option.some(
      backed(
        shown({
          state: shownState(record.state, record.instances),
          memory: Option.match(Option.fromUndefinedOr(machines.get(actor.machine)), {
            onNone: () => record.memory,
            onSome: (compiled) => shownMemory(compiled, record.memory, record.instances),
          }),
          lifecycle: restingLifecycleOf(world.life, "active"),
          issues: savedScheduleIssues(machines, record).map((issue) => issueOf(actor, issue)),
          schedules: savedTimersOf(record.schedules),
        }),
        Option.map(Option.fromUndefinedOr(compiled), (c) =>
          idleBacking(
            c,
            record.state,
            activationsFor(c, record.state),
            record.memory,
            record.instances,
          ),
        ),
      ),
    );

  const kept = Option.filter(
    Option.fromUndefinedOr(world.kept.get(positionKey(actor))),
    (unread) => !notPersisted(unread.fate),
  );

  // A record the boot could not read shows the fresh start an ensure would make, with its issue; a
  // machine no longer persisted reads no record at all.
  if (Option.isSome(kept) && compiled !== undefined) {
    const memory = freshStart(compiled, actor);
    const { activations, instances } = freshBacking(compiled, memory);

    return Option.some(
      backed(
        shown({
          state: shownState(compiled.initial, instances),
          memory: shownMemory(compiled, memory, instances),
          lifecycle: restingLifecycleOf(world.life, "quarantined"),
          issues: [unreadOf(actor, kept.value)],
        }),
        Option.some(idleBacking(compiled, compiled.initial, activations, memory, instances)),
      ),
    );
  }

  return Option.map(Option.fromUndefinedOr(ended), (x) =>
    backed(
      shown({
        state: x.state,
        memory: x.memory,
        props: x.props,
        lifecycle: restingLifecycleOf(world.life, "disposed"),
      }),
      Option.map(Option.fromUndefinedOr(compiled), (c) =>
        idleBacking(c, x.state, activationsFor(c, x.state), x.memory, new Map()),
      ),
    ),
  );
};

/**
 * Copies `snapshot` with a new `lifecycle` while preserving its guard-evaluation backing.
 */
export const withLifecycle = (snapshot: Snapshot, lifecycle: Lifecycle) =>
  shareSnapshotBacking(snapshot, { ...snapshot, lifecycle });

/**
 * A snapshot as a handle shows it: the machine's Flow.private fields dropped; Stories and
 * Inspection see them. The publication projects it once per published snapshot.
 */
export const outsideOf = (compiled: Compiled, snapshot: Snapshot) => {
  const memory = publicMemory(compiled, snapshot.memory);

  return memory === snapshot.memory
    ? snapshot
    : shareSnapshotBacking(snapshot, { ...snapshot, memory });
};

/**
 * A published outside snapshot as its machine's handle types it: the one point where the
 * definition's types, erased in the publication's memo, are restored.
 */
export const project = <D extends AnyDefinition>(published: Option.Option<Snapshot>) =>
  // SAFETY: the memo holds an actor of Machine<D> under its identity, projected from D's Compiled by outsideOf.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the definition's types are erased in the memo and restored here, at the one handle boundary
  published as Option.Option<Snapshot<D, "outside">>;

// RETURN_TYPE: an Option of the snapshot: none when no publication showed the identity.
export const snapshotOf = (driver: Driver, actor: ActorId): Option.Option<Snapshot> =>
  driver.publication.inside(actor);

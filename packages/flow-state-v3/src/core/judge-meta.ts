import { Option } from "effect";
import { Change } from "./change.ts";
import type { Compiled, Values } from "./compiled.ts";
import { Evidence } from "./evidence.ts";
import { type AddressKey, type Instance, slotPathOf } from "./instances.ts";
import { readRowsForScope, readRowsOf } from "./read-rows.ts";
import { streamRowsForScope, streamRowsOf } from "./stream-rows.ts";
import type { AnyRow } from "./rows.ts";
import { operationsOf } from "./schedule-plan.ts";
import type { Machines, Tx } from "./tx.ts";
import type { PartCause } from "./walk-types.ts";
import type { Incarnation, World } from "./world.ts";

/**
 * Raw operation maps (`Map<opName, Map<keyText, Row | ReadRow>>`) snapshotted per actor scope.
 */
export type ScopeOpsMap = ReadonlyMap<string, ReadonlyMap<string, AnyRow>>;

/**
 * Snapshotted operation rows at a publish or turn cut: root operations and per-instance fragment
 * operations (empty map shared when a scope declares no operations).
 */
export type ActorOpsSnapshot = {
  readonly root: ScopeOpsMap;
  readonly byInstance: ReadonlyMap<AddressKey, ScopeOpsMap>;
};

/**
 * One executed alternative part recorded during a turn, retaining decoded event payload and scope.
 */
export type TurnPartMeta = {
  readonly address: AddressKey;
  readonly tag: string;
  readonly payload: Values;
  readonly cause: PartCause;
};

/**
 * Internal judge metadata attached to `Evidence.Published`.
 */
export type PublishedJudgeMeta = {
  readonly incarnation: Incarnation;
  readonly ops: ActorOpsSnapshot;
};

/**
 * Internal judge metadata attached to `Evidence.Turn`.
 */
export type TurnJudgeMeta = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- absent when no incarnation existed before the turn
  readonly before: Incarnation | undefined;
  readonly beforeOps: ActorOpsSnapshot;
  readonly after: Incarnation;
  readonly afterOps: ActorOpsSnapshot;
  readonly parts: ReadonlyArray<TurnPartMeta>;
};

const EMPTY_SCOPE_OPS: ScopeOpsMap = new Map();
const EMPTY_BY_INSTANCE: ReadonlyMap<AddressKey, ScopeOpsMap> = new Map();

/**
 * Shared zero-allocation empty {@link ActorOpsSnapshot} used when an actor and its fragments
 * declare no operations.
 */
export const EMPTY_ACTOR_OPS: ActorOpsSnapshot = {
  root: EMPTY_SCOPE_OPS,
  byInstance: EMPTY_BY_INSTANCE,
};

const PUBLISHED_META = new WeakMap<Evidence, PublishedJudgeMeta>();
const TURN_META = new WeakMap<Evidence, TurnJudgeMeta>();

// RETURN_TYPE: preserves unified ScopeOpsMap across write and read row maps.
const mergeOps = (writes: ScopeOpsMap, reads: ScopeOpsMap): ScopeOpsMap => {
  if (reads.size === 0) return writes;

  if (writes.size === 0) return reads;

  return new Map([...writes, ...reads]);
};

const HAS_ANY_RULES = new WeakMap<Compiled, boolean>();
const HAS_INSTANCE_RULES = new WeakMap<Compiled, boolean>();

// RETURN_TYPE: mutual recursion across slot fragments needs explicit boolean.
const hasInstanceRules = (compiled: Compiled): boolean => {
  const cached = HAS_INSTANCE_RULES.get(compiled);

  if (cached !== undefined) return cached;

  const found = compiled.slots.some((s) => hasAnyRules(s.fragment));
  HAS_INSTANCE_RULES.set(compiled, found);

  return found;
};

// RETURN_TYPE: mutual recursion across slot fragments needs explicit boolean.
const hasAnyRules = (compiled: Compiled): boolean => {
  const cached = HAS_ANY_RULES.get(compiled);

  if (cached !== undefined) return cached;

  const found = Option.isSome(compiled.rules) || hasInstanceRules(compiled);
  HAS_ANY_RULES.set(compiled, found);

  return found;
};

const captureInstanceOps = (
  world: World,
  machines: Machines,
  incarnation: Incarnation,
  instance: Instance,
) => {
  if (Option.isNone(instance.slot.fragment.rules) || instance.slot.fragment.operations.size === 0)
    return Option.none<readonly [AddressKey, ScopeOpsMap]>();

  const prefix = `${slotPathOf(instance)}.`;
  const scope = Option.some(instance.address);

  const merged = mergeOps(
    operationsOf(world, machines, incarnation.actor, prefix, scope),
    new Map<string, ReadonlyMap<string, AnyRow>>([
      ...readRowsForScope(world, machines, incarnation, prefix, instance.address),
      ...streamRowsForScope(world, machines, incarnation, prefix, instance.address),
    ]),
  );

  return merged.size === 0
    ? Option.none<readonly [AddressKey, ScopeOpsMap]>()
    : Option.some<readonly [AddressKey, ScopeOpsMap]>([instance.at, merged]);
};

/**
 * Snapshots root and live fragment operation rows for one actor's incarnation at the current
 * transaction cut. Shares {@link EMPTY_ACTOR_OPS} without allocation when no rules or operations
 * exist.
 */
// RETURN_TYPE: explicit ActorOpsSnapshot ensures zero-op fallback shares EMPTY_ACTOR_OPS contract.
export const captureActorOps = (
  world: World,
  machines: Machines,
  incarnation: Incarnation,
): ActorOpsSnapshot => {
  const compiled = machines.get(incarnation.actor.machine);

  if (compiled === undefined || !hasAnyRules(compiled)) return EMPTY_ACTOR_OPS;

  const root =
    Option.isSome(compiled.rules) && compiled.operations.size > 0
      ? mergeOps(
          operationsOf(world, machines, incarnation.actor),
          new Map<string, ReadonlyMap<string, AnyRow>>([
            ...readRowsOf(world, machines, incarnation),
            ...streamRowsOf(world, machines, incarnation),
          ]),
        )
      : EMPTY_SCOPE_OPS;

  if (!hasInstanceRules(compiled)) return { root, byInstance: EMPTY_BY_INSTANCE };

  const instanceEntries = [...incarnation.instances.values()].flatMap((instance) =>
    Option.toArray(captureInstanceOps(world, machines, incarnation, instance)),
  );

  return {
    root,
    byInstance: instanceEntries.length === 0 ? EMPTY_BY_INSTANCE : new Map(instanceEntries),
  };
};

export const attachApplyJudgeMeta = (
  world: World,
  machines: Machines,
  change: Change,
  before: Option.Option<Incarnation>,
  after: Incarnation,
  beforeOps: ActorOpsSnapshot,
  emitted: ReadonlyArray<Evidence>,
) => {
  if (emitted.length === 0) return;

  const afterOps = captureActorOps(world, machines, after);
  const turnChanged = Change.$is("Turn")(change);

  for (const ev of emitted) {
    if (Evidence.$is("Published")(ev)) {
      PUBLISHED_META.set(ev, { incarnation: after, ops: afterOps });
    } else if (Evidence.$is("Turn")(ev) && turnChanged) {
      TURN_META.set(ev, {
        before: Option.getOrUndefined(before),
        beforeOps,
        after,
        afterOps,
        parts: change.turn.parts.map((p) => ({
          address: p.address,
          tag: p.event.tag,
          payload: p.event.payload,
          cause: p.cause,
        })),
      });
    }
  }
};

const CARRIES_JUDGE_META = {
  Incarnated: false,
  Published: true,
  Turn: true,
  ListRepair: false,
  Exited: false,
  Called: false,
  Minted: false,
  Sent: false,
  Ended: false,
  Delivered: false,
  Parked: false,
  Unparked: false,
  Recorded: false,
  Unhandled: false,
  InvalidInput: false,
  RefetchDropped: false,
  InvalidUpdate: false,
  InvalidKey: false,
  SendTargetAbsent: false,
  Denied: false,
  Schedule: false,
  Lane: false,
  Issue: false,
  RuntimeDisposed: false,
  Emitted: false,
  Heard: false,
  PropsChanged: false,
  Reported: false,
  HoldForgotten: false,
  SlowWork: false,
  TurnStorm: false,
  EndedWithWork: false,
  Finished: false,
  DiscardedOnRelease: false,
  DeliveryDenied: false,
  Stale: false,
  ContestedField: false,
  HiddenOrder: false,
  VersionRequiredOnDelta: false,
  PredictionFault: false,
  RecordHeld: false,
  RepairOverdue: false,
  GuardContradicted: false,
  StreamDown: false,
  StreamFlagged: false,
} as const satisfies Record<Evidence["_tag"], boolean>;

/**
 * Attaches internal snapshot and turn-part metadata onto `Evidence.Published` and `Evidence.Turn`
 * records emitted during one `apply` transition without intermediate slice allocation.
 */
export const attachApplyRangeMeta = (
  tx: Tx,
  change: Change,
  before: Option.Option<Incarnation>,
  after: Incarnation,
  beforeOps: ActorOpsSnapshot,
  evStart: number,
  evEnd: number,
) => {
  const compiled = tx.machines.get(after.actor.machine);

  if (compiled === undefined || !hasAnyRules(compiled)) return;

  const emitted: Array<Evidence> = [];

  for (let i = evStart; i < evEnd; i += 1) {
    const ev = tx.evidenceAt(i);

    if (Option.isSome(ev) && CARRIES_JUDGE_META[ev.value._tag]) emitted.push(ev.value);
  }

  if (emitted.length > 0) {
    attachApplyJudgeMeta(tx.world(), tx.machines, change, before, after, beforeOps, emitted);
  }
};

/**
 * Reads internal judge metadata previously attached to an `Evidence.Published` record.
 */
export const publishedMetaOf = (evidence: Evidence) =>
  Option.fromUndefinedOr(PUBLISHED_META.get(evidence));

/**
 * Reads internal judge metadata previously attached to an `Evidence.Turn` record.
 */
export const turnMetaOf = (evidence: Evidence) => Option.fromUndefinedOr(TURN_META.get(evidence));

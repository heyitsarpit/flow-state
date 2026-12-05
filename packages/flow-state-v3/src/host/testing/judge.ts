import { Cause, Option, Predicate, Result } from "effect";
import type {
  Compiled,
  CompiledInvariantRule,
  CompiledRules,
  Values,
} from "../../core/compiled.ts";
import { Evidence } from "../../core/evidence.ts";
import { addressKey, type AddressKey, type Instance, ROOT } from "../../core/instances.ts";
import {
  publishedMetaOf,
  type ScopeOpsMap,
  turnMetaOf,
  type TurnJudgeMeta,
  type TurnPartMeta,
} from "../../core/judge-meta.ts";
import { shownMemory, shownState } from "../../core/shown.ts";
import { atOrBelow } from "../../core/tree.ts";
import { type ActorId, actorKey, type Incarnation } from "../../core/world.ts";
import { projectedOps } from "../snapshot.ts";
import { NO_TIMERS, timersOfSchedules } from "../snapshot-timers.ts";
import { type TraceEvent, TraceRecord } from "../trace.ts";
import type { TabOpen } from "./steps.ts";

/**
 * Raw broken shape produced internally by machine/fragment judging before sorting and expectation
 * matching in verdict evaluation.
 */
export type JudgeBreak = {
  readonly rule: string;
  readonly step: number;
  readonly tab: TabOpen;
  readonly at: string;
  readonly evidence: ReadonlyArray<TraceRecord>;
  readonly summary: string;
  readonly actor: Option.Option<ActorId>;
};

/**
 * Exercised rule counter entry accumulated during one Story's machine/fragment rule fold.
 */
export type RuleObservation = {
  readonly ruleId: string;
  readonly at: string;
  readonly seen: number;
};

type EvalEnv = {
  readonly machines: ReadonlyMap<string, Compiled>;
  readonly rulesById: ReadonlyMap<string, CompiledRules>;
  readonly off: ReadonlySet<string>;
  readonly checked: Map<string, RuleObservation>;
  readonly placed: Set<string>;
  readonly broken: Array<JudgeBreak>;
};

type LastChecked = {
  readonly incarnation: Incarnation;
  readonly opsByInstance: ReadonlyMap<AddressKey, ScopeOpsMap>;
};

type PendingTurnItem = {
  readonly meta: TurnJudgeMeta;
  readonly step: number;
  readonly tab: TabOpen;
  readonly record: TraceRecord;
};

type OpenState = {
  readonly lastPub: Map<string, LastChecked>;
  readonly pendingTurns: Map<string, Array<PendingTurnItem>>;
};

const EMPTY_SCOPE_OPS: ScopeOpsMap = new Map();

const faultSummary = (fault: unknown) => {
  if (fault instanceof Error) return fault.message;

  if (Predicate.isString(fault)) return fault;

  return Cause.pretty(Cause.die(fault));
};

const recordObservation = (env: EvalEnv, ruleId: string, at: string) => {
  const key = `${at}\0${ruleId}`;
  const prev = env.checked.get(key);

  env.checked.set(key, { ruleId, at, seen: (prev?.seen ?? 0) + 1 });
};

const evalRule = (
  env: EvalEnv,
  ruleId: string,
  checkSlot: CompiledInvariantRule["check"],
  input: Values,
  meta: {
    readonly step: number;
    readonly tab: TabOpen;
    readonly at: string;
    readonly placement: string;
    readonly record: TraceRecord;
    readonly actor: ActorId;
  },
) => {
  if (env.off.has(ruleId)) return;

  recordObservation(env, ruleId, meta.placement);

  const checkFn = checkSlot.run;

  const ran = Result.try({
    try: () => checkFn(input),
    catch: (error) => error,
  });

  if (Result.isFailure(ran)) {
    env.broken.push({
      rule: "RuleThrew",
      step: meta.step,
      tab: meta.tab,
      at: meta.at,
      evidence: [meta.record],
      summary: `Rule ${ruleId} threw: ${faultSummary(ran.failure)}`,
      actor: Option.some(meta.actor),
    });

    return;
  }

  if (!ran.success) {
    env.broken.push({
      rule: ruleId,
      step: meta.step,
      tab: meta.tab,
      at: meta.at,
      evidence: [meta.record],
      summary: `${ruleId} returned false at step ${meta.step}`,
      actor: Option.some(meta.actor),
    });
  }
};

const contextValues = (incarnation: Incarnation) =>
  Object.fromEntries([...incarnation.context].map(([slotName, sel]) => [slotName, sel.value]));

// RETURN_TYPE: normalized machine invariant snapshot matching rule callback input contract.
const machineInvSnapshot = (
  compiled: Compiled,
  incarnation: Incarnation,
  rawOps: ScopeOpsMap,
): Values => ({
  state: shownState(incarnation.state, incarnation.instances),
  memory: shownMemory(compiled, incarnation.memory, incarnation.instances),
  props: incarnation.props,
  operations: compiled.operations.size === 0 ? new Map() : projectedOps(compiled, rawOps),
  schedules:
    incarnation.schedules.size === 0 ? NO_TIMERS : timersOfSchedules(incarnation.schedules),
});

// RETURN_TYPE: normalized trait/subroutine snapshot differing only on whether `state` is present.
const instanceSnapshot = (
  incarnation: Incarnation,
  instance: Instance,
  rawOps: ScopeOpsMap,
): Values => {
  const frag = instance.slot.fragment;
  const ops = frag.operations.size === 0 ? new Map() : projectedOps(frag, rawOps);

  const schedules =
    instance.schedules.size === 0 ? NO_TIMERS : timersOfSchedules(instance.schedules);

  const memory = shownMemory(frag, instance.memory, incarnation.instances, instance.address);

  if (instance.slot.subroutine) {
    return {
      state: shownState(instance.state, incarnation.instances, instance.address),
      memory,
      operations: ops,
      schedules,
    };
  }

  return { memory, operations: ops, schedules };
};

const sameScopeOps = (a: Option.Option<ScopeOpsMap>, b: Option.Option<ScopeOpsMap>) => {
  const mapA = Option.getOrElse(a, () => EMPTY_SCOPE_OPS);
  const mapB = Option.getOrElse(b, () => EMPTY_SCOPE_OPS);

  if (mapA === mapB) return true;

  if (mapA.size !== mapB.size) return false;

  for (const [opName, rowsA] of mapA) {
    const rowsB = mapB.get(opName);

    if (rowsB === undefined || rowsA.size !== rowsB.size) return false;

    for (const [k, rowA] of rowsA) {
      if (rowsB.get(k) !== rowA) return false;
    }
  }

  return true;
};

const placementPath = (machineId: string, instance: Instance) =>
  `${machineId}/${instance.address.map((seg) => seg.slot).join("/")}`;

const checkRootInvariants = (
  env: EvalEnv,
  compiled: Compiled,
  rules: CompiledRules,
  incarnation: Incarnation,
  ops: ScopeOpsMap,
  event: { readonly step: number; readonly tab: TabOpen; readonly record: TraceRecord },
) => {
  if (rules.invariants.length === 0) return;

  const activeState = shownState(incarnation.state, incarnation.instances);
  let snapshot: Values | undefined;

  for (const inv of rules.invariants) {
    if (Option.isSome(inv.state) && !atOrBelow(activeState, inv.state.value)) continue;

    snapshot ??= machineInvSnapshot(compiled, incarnation, ops);

    evalRule(env, inv.id, inv.check, snapshot, {
      step: event.step,
      tab: event.tab,
      at: `${incarnation.actor.machine}/${incarnation.actor.name}`,
      placement: incarnation.actor.machine,
      record: event.record,
      actor: incarnation.actor,
    });
  }
};

const checkInstanceInvariants = (
  env: EvalEnv,
  incarnation: Incarnation,
  instance: Instance,
  ops: ScopeOpsMap,
  rules: CompiledRules,
  event: { readonly step: number; readonly tab: TabOpen; readonly record: TraceRecord },
) => {
  if (rules.invariants.length === 0 || instance.status !== "Live") return;

  const activeState = shownState(instance.state, incarnation.instances, instance.address);
  let snapshot: Values | undefined;

  for (const inv of rules.invariants) {
    if (Option.isSome(inv.state) && !atOrBelow(activeState, inv.state.value)) continue;

    snapshot ??= instanceSnapshot(incarnation, instance, ops);

    evalRule(env, inv.id, inv.check, snapshot, {
      step: event.step,
      tab: event.tab,
      at: `${incarnation.actor.machine}/${instance.at}`,
      placement: placementPath(incarnation.actor.machine, instance),
      record: event.record,
      actor: incarnation.actor,
    });
  }
};

const markAncestors = (into: Set<AddressKey>, address: Instance["address"]) => {
  for (let len = address.length; len >= 1; len -= 1) {
    into.add(len === address.length ? addressKey(address) : addressKey(address.slice(0, len)));
  }
};

const dirtyInstanceKeys = (
  incarnation: Incarnation,
  opsByInstance: ReadonlyMap<AddressKey, ScopeOpsMap>,
  prev: LastChecked,
) => {
  const dirty = new Set<AddressKey>();

  for (const [key, inst] of incarnation.instances) {
    const prevInst = prev.incarnation.instances.get(key);

    if (
      prevInst !== inst ||
      !sameScopeOps(
        Option.fromUndefinedOr(prev.opsByInstance.get(key)),
        Option.fromUndefinedOr(opsByInstance.get(key)),
      )
    ) {
      markAncestors(dirty, inst.address);
    }
  }

  for (const [key, prevInst] of prev.incarnation.instances) {
    if (!incarnation.instances.has(key)) markAncestors(dirty, prevInst.address);
  }

  return dirty;
};

const checkAllInstanceInvariants = (
  env: EvalEnv,
  incarnation: Incarnation,
  opsByInstance: ReadonlyMap<AddressKey, ScopeOpsMap>,
  prevChecked: Option.Option<LastChecked>,
  event: { readonly step: number; readonly tab: TabOpen; readonly record: TraceRecord },
) => {
  let dirty: Option.Option<ReadonlySet<AddressKey>> | undefined;

  for (const instance of incarnation.instances.values()) {
    const frag = instance.slot.fragment;
    const fragRules = env.rulesById.get(frag.id) ?? Option.getOrUndefined(frag.rules);

    if (fragRules === undefined || fragRules.invariants.length === 0) continue;

    dirty ??= Option.map(prevChecked, (prev) =>
      dirtyInstanceKeys(incarnation, opsByInstance, prev),
    );

    if (Option.isSome(dirty) && !dirty.value.has(instance.at)) continue;

    checkInstanceInvariants(
      env,
      incarnation,
      instance,
      opsByInstance.get(instance.at) ?? EMPTY_SCOPE_OPS,
      fragRules,
      event,
    );
  }
};

const matchingTurns = (rules: CompiledRules, tag: string) =>
  rules.turns.filter((trn) => Option.isNone(trn.on) || trn.on.value === tag);

const judgeRootTurnPart = (
  env: EvalEnv,
  compiled: Compiled,
  rules: CompiledRules,
  part: TurnPartMeta,
  meta: TurnJudgeMeta,
  event: { readonly step: number; readonly tab: TabOpen; readonly record: TraceRecord },
) => {
  const candidates = matchingTurns(rules, part.tag);

  if (candidates.length === 0) return;

  const beforeInc = meta.before ?? meta.after;

  const beforeSnap: Values = {
    ...machineInvSnapshot(compiled, beforeInc, meta.beforeOps.root),
    context: contextValues(beforeInc),
  };

  const afterSnap = machineInvSnapshot(compiled, meta.after, meta.afterOps.root);

  for (const trn of candidates) {
    const input: Values = Option.isSome(trn.on)
      ? { event: part.payload, before: beforeSnap, after: afterSnap }
      : { before: beforeSnap, after: afterSnap };

    evalRule(env, trn.id, trn.check, input, {
      step: event.step,
      tab: event.tab,
      at: `${meta.after.actor.machine}/${meta.after.actor.name}`,
      placement: meta.after.actor.machine,
      record: event.record,
      actor: meta.after.actor,
    });
  }
};

const isContinuingLiveCopy = (beforeInst: Instance, afterInst: Instance) =>
  beforeInst.id === afterInst.id && beforeInst.status === "Live" && afterInst.status === "Live";

const judgeInstanceTurnPart = (
  env: EvalEnv,
  part: TurnPartMeta,
  meta: TurnJudgeMeta,
  event: { readonly step: number; readonly tab: TabOpen; readonly record: TraceRecord },
) => {
  const beforeInst = meta.before?.instances.get(part.address);
  const afterInst = meta.after.instances.get(part.address);

  // Skip copy entry, resetOn recreation, exit/abandonment, and frozen resumable periods.
  if (
    beforeInst === undefined ||
    afterInst === undefined ||
    !isContinuingLiveCopy(beforeInst, afterInst)
  ) {
    return;
  }

  const rules =
    env.rulesById.get(afterInst.slot.fragment.id) ??
    Option.getOrUndefined(afterInst.slot.fragment.rules);

  const candidates = rules === undefined ? [] : matchingTurns(rules, part.tag);
  const placement = placementPath(meta.after.actor.machine, afterInst);

  env.placed.add(placement);

  if (candidates.length === 0) return;

  const beforeSnap = instanceSnapshot(
    meta.before ?? meta.after,
    beforeInst,
    meta.beforeOps.byInstance.get(part.address) ?? EMPTY_SCOPE_OPS,
  );

  const afterSnap = instanceSnapshot(
    meta.after,
    afterInst,
    meta.afterOps.byInstance.get(part.address) ?? EMPTY_SCOPE_OPS,
  );

  for (const trn of candidates) {
    const input: Values = Option.isSome(trn.on)
      ? { event: part.payload, before: beforeSnap, after: afterSnap }
      : { before: beforeSnap, after: afterSnap };

    evalRule(env, trn.id, trn.check, input, {
      step: event.step,
      tab: event.tab,
      at: `${meta.after.actor.machine}/${afterInst.at}`,
      placement,
      record: event.record,
      actor: meta.after.actor,
    });
  }
};

const judgeTurnParts = (
  env: EvalEnv,
  meta: TurnJudgeMeta,
  event: { readonly step: number; readonly tab: TabOpen; readonly record: TraceRecord },
) => {
  const compiled = env.machines.get(meta.after.actor.machine);

  const rootRules =
    compiled === undefined
      ? undefined
      : (env.rulesById.get(compiled.id) ?? Option.getOrUndefined(compiled.rules));

  for (const part of meta.parts) {
    if (part.address !== ROOT) {
      judgeInstanceTurnPart(env, part, meta, event);

      continue;
    }

    if (compiled !== undefined && rootRules !== undefined && rootRules.turns.length > 0) {
      judgeRootTurnPart(env, compiled, rootRules, part, meta, event);
    }
  }
};

const stateOfOpen = (byOpen: Map<string, OpenState>, tab: TabOpen) => {
  const key = `${tab.name}:${tab.open}`;
  const known = byOpen.get(key);

  if (known !== undefined) return known;

  const created: OpenState = { lastPub: new Map(), pendingTurns: new Map() };

  byOpen.set(key, created);

  return created;
};

const flushPendingActor = (env: EvalEnv, open: OpenState, key: string) => {
  const turns = open.pendingTurns.get(key);

  if (turns === undefined || turns.length === 0) return;

  open.pendingTurns.delete(key);

  for (const item of turns) judgeTurnParts(env, item.meta, item);
};

const flushAllPending = (env: EvalEnv, byOpen: ReadonlyMap<string, OpenState>) => {
  for (const open of byOpen.values()) {
    for (const key of open.pendingTurns.keys()) flushPendingActor(env, open, key);
  }
};

const handlePublishedEvent = (
  env: EvalEnv,
  open: OpenState,
  ev: Extract<
    Extract<TraceRecord, { readonly _tag: "Runtime" }>["evidence"],
    { readonly _tag: "Published" }
  >,
  event: TraceEvent,
) => {
  const pubMeta = publishedMetaOf(ev);

  if (Option.isNone(pubMeta)) return;

  const { incarnation, ops } = pubMeta.value;
  const key = actorKey(incarnation.actor);
  const compiled = env.machines.get(incarnation.actor.machine);

  if (ev.why !== "Turn") flushPendingActor(env, open, key);

  if (compiled !== undefined) {
    const rootRules = env.rulesById.get(compiled.id) ?? Option.getOrUndefined(compiled.rules);

    if (rootRules !== undefined) {
      checkRootInvariants(env, compiled, rootRules, incarnation, ops.root, event);
    }
  }

  const prevChecked =
    ev.why === "Turn" ? Option.fromUndefinedOr(open.lastPub.get(key)) : Option.none<LastChecked>();

  env.placed.add(incarnation.actor.machine);

  if (
    Option.isNone(prevChecked) ||
    prevChecked.value.incarnation.instances !== incarnation.instances
  ) {
    for (const inst of incarnation.instances.values()) {
      env.placed.add(placementPath(incarnation.actor.machine, inst));
    }
  }

  checkAllInstanceInvariants(env, incarnation, ops.byInstance, prevChecked, event);
  open.lastPub.set(key, { incarnation, opsByInstance: ops.byInstance });

  if (ev.why === "Turn") flushPendingActor(env, open, key);
};

const handleRuntimeEvidence = (
  env: EvalEnv,
  byOpen: Map<string, OpenState>,
  event: TraceEvent,
  ev: Evidence,
) => {
  const open = stateOfOpen(byOpen, event.tab);
  const ignore = () => undefined;

  Evidence.$match(ev, {
    Turn: (turnEv) => {
      const tMeta = turnMetaOf(turnEv);

      if (Option.isSome(tMeta)) {
        const key = actorKey(tMeta.value.after.actor);
        const list = open.pendingTurns.get(key) ?? [];

        list.push({ meta: tMeta.value, step: event.step, tab: event.tab, record: event.record });
        open.pendingTurns.set(key, list);
      }
    },
    Published: (pubEv) => handlePublishedEvent(env, open, pubEv, event),
    Finished: ({ actor }) => {
      const key = actorKey(actor);

      flushPendingActor(env, open, key);
      open.lastPub.delete(key);
    },
    ListRepair: ignore,
    Exited: ignore,
    Called: ignore,
    Minted: ignore,
    Sent: ignore,
    Ended: ignore,
    Delivered: ignore,
    Parked: ignore,
    Unparked: ignore,
    Recorded: ignore,
    Unhandled: ignore,
    InvalidInput: ignore,
    RefetchDropped: ignore,
    InvalidUpdate: ignore,
    InvalidKey: ignore,
    SendTargetAbsent: ignore,
    Denied: ignore,
    Schedule: ignore,
    Lane: ignore,
    Issue: ignore,
    Incarnated: ignore,
    RuntimeDisposed: ignore,
    Emitted: ignore,
    Heard: ignore,
    PropsChanged: ignore,
    Reported: ignore,
    HoldForgotten: ignore,
    SlowWork: ignore,
    TurnStorm: ignore,
    EndedWithWork: ignore,
    DiscardedOnRelease: ignore,
    DeliveryDenied: ignore,
    Stale: ignore,
    ContestedField: ignore,
    HiddenOrder: ignore,
    VersionRequiredOnDelta: ignore,
    PredictionFault: ignore,
    RecordHeld: ignore,
    RepairOverdue: ignore,
    GuardContradicted: ignore,
    StreamDown: ignore,
    StreamFlagged: ignore,
  });
};

/**
 * Evaluates machine and fragment invariants and turns rules over a run's recorded trace events in
 * causal step order, accumulating rule observations and broken entries cleanly.
 */
export const judgeMachineRules = (options: {
  readonly events: ReadonlyArray<TraceEvent>;
  readonly machines: ReadonlyMap<string, Compiled>;
  readonly rulesById: ReadonlyMap<string, CompiledRules>;
  readonly off: ReadonlySet<string>;
}) => {
  const env: EvalEnv = {
    machines: options.machines,
    rulesById: options.rulesById,
    off: options.off,
    checked: new Map(),
    placed: new Set(),
    broken: [],
  };

  const byOpen = new Map<string, OpenState>();
  const ignore = () => undefined;

  for (const event of options.events) {
    TraceRecord.$match(event.record, {
      Step: () => flushAllPending(env, byOpen),
      Runtime: ({ evidence }) => handleRuntimeEvidence(env, byOpen, event, evidence),
      Commit: ignore,
      SelectorThrow: ignore,
      Request: ignore,
      Write: ignore,
      Task: ignore,
      Report: ignore,
    });
  }

  flushAllPending(env, byOpen);

  return {
    broken: env.broken,
    observations: [...env.checked.values()],
    placed: env.placed,
  };
};

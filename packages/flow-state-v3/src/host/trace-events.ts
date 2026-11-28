import { entityDetail } from "../core/evidence.ts";
import { Option, Predicate } from "effect";
import { Evidence, MemberTarget, type Part, StepShown } from "../core/evidence.ts";
import { PartCause } from "../core/walk-types.ts";
import { actorKey } from "../core/world.ts";
import type { AnyDefinition } from "../definition.ts";
import { escaped } from "../render.ts";
import { type Aliases, sanitizeKey } from "./trace-labels.ts";
import type {
  JsonRecord,
  StateName,
  TraceViewDiff,
  TraceViewDiffEntry,
  TraceViewEvent,
  TraceViewEventBase,
  TraceViewInstanceStep,
  TraceViewIssueEnding,
  TraceViewTurnMember,
  TraceViewTurnPart,
} from "./trace-event-types.ts";
import {
  sameJsonValue,
  stripClosureSuffix,
  stripPrivateFields,
  toJsonRecord,
  toJsonValue,
} from "./trace-sanitize.ts";

export type {
  JsonRecord,
  StateName,
  TraceViewDiff,
  TraceViewDiffEntry,
  TraceViewEvent,
  TraceViewEventBase,
  TraceViewInstanceStep,
  TraceViewIssueEnding,
  TraceViewTurnMember,
  TraceViewTurnPart,
};

const partCauseLabel = (why: PartCause) =>
  PartCause.$match(why, {
    Source: () => "source",
    Raise: ({ from }) => `raise:${from}`,
    Notify: ({ from }) => `notify:${from}`,
    Exit: ({ from }) => `exit:${from}`,
    Abandoned: ({ of }) => `abandoned:${escaped(of)}`,
  });

// RETURN_TYPE: closes StepShown literal kinds into TraceViewInstanceStep.
const stepShownPlain = (stepShown: StepShown): TraceViewInstanceStep =>
  StepShown.$match(stepShown, {
    Start: ({ address }) => ({ kind: "start" as const, address: escaped(address), reason: null }),
    // oxlint-disable-next-line flow-state/owners-only -- reading EndCause enum on core Evidence DTO, not an Owner Task Cause
    End: ({ address, cause }) => ({
      kind: "end" as const,
      address: escaped(address),
      reason: cause,
    }),
    Freeze: ({ address }) => ({ kind: "freeze" as const, address: escaped(address), reason: null }),
    Thaw: ({ address }) => ({ kind: "thaw" as const, address: escaped(address), reason: null }),
  });

const memberTargetPlain = (target: MemberTarget, mapString: (text: string) => string) =>
  MemberTarget.$match(target, {
    Only: () => ({ target: "only" as const, key: null }),
    Key: ({ key }) => ({ target: "key" as const, key: toJsonValue(key, mapString) }),
    Nothing: () => ({ target: "nothing" as const, key: null }),
  });

const computeDiff = (previous: Option.Option<JsonRecord>, next: JsonRecord) => {
  if (Option.isNone(previous)) return {};

  const prev = previous.value;
  const entries: Array<readonly [string, TraceViewDiffEntry]> = [];

  for (const key of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    const prevVal = prev[key] ?? null;
    const nextVal = next[key] ?? null;

    if (Object.hasOwn(prev, key) !== Object.hasOwn(next, key) || !sameJsonValue(prevVal, nextVal))
      entries.push([key, { from: prevVal, to: nextVal }]);
  }

  return Object.fromEntries(entries);
};

export const actorOfEvent = (event: TraceViewEvent<AnyDefinition, boolean, boolean>) => {
  if (Predicate.hasProperty(event, "actor") && Predicate.isString(event.actor))
    return Option.some(event.actor);

  if (event.kind === "issue" && event.ending !== null) return Option.some(event.ending.actor);

  if (event.kind === "task" || event.kind === "report") return Option.some(event.owner);

  return Option.none<string>();
};

const ISSUE_KINDS = new Set<string>([
  "issue",
  "denied",
  "unhandled",
  "invalidInput",
  "refetchDropped",
  "invalidUpdate",
  "sendTargetAbsent",
  "listRepair",
  "holdForgotten",
  "slowWork",
  "reported",
]);

export const isIssueEvent = (event: TraceViewEvent<AnyDefinition, boolean, boolean>) => {
  if (ISSUE_KINDS.has(event.kind)) return true;

  if (event.kind === "ended") return event.channel !== "success";

  if (event.kind === "request") return event.status !== "answered";

  if (event.kind === "write") return event.status === "refused" || event.status === "aborted";

  if (event.kind === "task") return event.failed;

  if (event.kind === "report") return event.causes > 0;

  return false;
};

// RETURN_TYPE: widens per-variant literal kinds to the exported TraceViewEvent union.
export const buildEvidenceEvent = (
  base: TraceViewEventBase,
  evidence: Evidence,
  aliases: Aliases,
  includeAll: boolean,
  includeFull: boolean,
  includePrivate: boolean,
  privateFields: Readonly<Record<string, ReadonlyArray<string>>>,
  publishedBaselines: Map<string, JsonRecord>,
): TraceViewEvent<AnyDefinition, boolean, boolean> => {
  const mapStr = aliases.mapString;

  const aliasOpt = (op: string, id: Option.Option<string>) =>
    Option.match(id, {
      onNone: () => ({
        alias: Option.none<string>(),
        raw: Option.none<string>(),
      }),
      onSome: (raw) => {
        const clean = escaped(raw);

        return { alias: Option.some(aliases.aliasOf(op, raw)), raw: Option.some(clean) };
      },
    });

  const optAlias = (alias: Option.Option<string>) => Option.getOrElse(alias, () => null);

  const optAttemptId = (raw: Option.Option<string>) =>
    includeAll ? { attemptId: Option.getOrElse(raw, () => null) } : {};

  const reqAttemptId = (raw: string) => (includeAll ? { attemptId: raw } : {});

  return Evidence.$match(evidence, {
    Turn: ({ actor, event, from, to, parts, steps, skipped, members }) => ({
      ...base,
      kind: "turn" as const,
      actor: escaped(actorKey(actor)),
      event: escaped(event),
      from: escaped(from),
      to: escaped(to),
      parts: parts.map((part: Part) => ({
        at: stripClosureSuffix(part.at),
        node: escaped(part.node),
        to: escaped(part.target),
        address: escaped(part.address),
        // oxlint-disable-next-line flow-state/owners-only -- reading PartCause enum on core Evidence DTO, not an Owner Task Cause
        why: partCauseLabel(part.cause),
        emits: part.emits.map(escaped),
      })),
      members: members.map((m) => ({
        kind: m.kind,
        op: escaped(m.operation),
        ...memberTargetPlain(m.target, mapStr),
      })),
      steps: steps.map(stepShownPlain),
      skipped: skipped.map(escaped),
    }),
    Published: ({ actor, why, state, memory }) => {
      const key = escaped(actorKey(actor));

      const cleanMemory = toJsonRecord(
        stripPrivateFields(actor.machine, memory, privateFields, includePrivate),
        mapStr,
      );

      const baselineKey = `${base.tab}\u0000${key}`;

      const diff =
        why === "Begin"
          ? {}
          : computeDiff(Option.fromUndefinedOr(publishedBaselines.get(baselineKey)), cleanMemory);

      publishedBaselines.set(baselineKey, cleanMemory);

      return includeFull || includeAll
        ? {
            ...base,
            kind: "published" as const,
            actor: key,
            state: escaped(state),
            why,
            diff,
            memory: cleanMemory,
          }
        : {
            ...base,
            kind: "published" as const,
            actor: key,
            state: escaped(state),
            why,
            diff,
          };
    },
    Minted: ({ operation, attempt, actor, key }) => ({
      ...base,
      kind: "minted" as const,
      actor: escaped(actorKey(actor)),
      op: escaped(operation),
      attempt: aliases.aliasOf(operation, attempt),
      ...reqAttemptId(escaped(attempt)),
      key: toJsonValue(key, mapStr),
    }),
    Sent: ({ operation, attempt }) => ({
      ...base,
      kind: "sent" as const,
      op: escaped(operation),
      attempt: aliases.aliasOf(operation, attempt),
      ...reqAttemptId(escaped(attempt)),
    }),
    Ended: ({ operation, attempt, channel, reason, actor }) => {
      const resolved = aliasOpt(operation, attempt);

      return {
        ...base,
        kind: "ended" as const,
        actor: escaped(actorKey(actor)),
        op: escaped(operation),
        attempt: optAlias(resolved.alias),
        ...optAttemptId(resolved.raw),
        channel,
        reason: escaped(reason),
      };
    },
    Delivered: ({ operation, attempt, event, actor }) => {
      const resolved = aliasOpt(operation, attempt);

      return {
        ...base,
        kind: "delivered" as const,
        actor: escaped(actorKey(actor)),
        op: escaped(operation),
        attempt: optAlias(resolved.alias),
        ...optAttemptId(resolved.raw),
        event: escaped(event),
      };
    },
    Parked: ({ operation, attempt }) => {
      const resolved = aliasOpt(operation, attempt);

      return {
        ...base,
        kind: "parked" as const,
        op: escaped(operation),
        attempt: optAlias(resolved.alias),
        ...optAttemptId(resolved.raw),
      };
    },
    Unparked: ({ operation, attempt }) => {
      const resolved = aliasOpt(operation, attempt);

      return {
        ...base,
        kind: "unparked" as const,
        op: escaped(operation),
        attempt: optAlias(resolved.alias),
        ...optAttemptId(resolved.raw),
      };
    },
    Recorded: ({ operation, attempt, why }) => {
      const resolved = aliasOpt(operation, attempt);

      return {
        ...base,
        kind: "recorded" as const,
        op: escaped(operation),
        attempt: optAlias(resolved.alias),
        ...optAttemptId(resolved.raw),
        why,
      };
    },
    Unhandled: ({ actor, event }) => ({
      ...base,
      kind: "unhandled" as const,
      actor: escaped(actorKey(actor)),
      event: escaped(event),
    }),
    InvalidInput: ({ actor, operation }) => ({
      ...base,
      kind: "invalidInput" as const,
      actor: escaped(actorKey(actor)),
      op: escaped(operation),
    }),
    RefetchDropped: ({ actor, operation }) => ({
      ...base,
      kind: "refetchDropped" as const,
      actor: escaped(actorKey(actor)),
      op: escaped(operation),
    }),
    InvalidUpdate: ({ actor, store, operation }) => ({
      ...base,
      kind: "invalidUpdate" as const,
      actor: escaped(Option.getOrElse(store, () => actorKey(actor))),
      op: escaped(operation),
    }),
    SendTargetAbsent: ({ actor, event, reason, sender }) => ({
      ...base,
      kind: "sendTargetAbsent" as const,
      actor: escaped(actorKey(actor)),
      event: escaped(event),
      reason,
      sender: Option.match(sender, {
        onNone: () => null,
        onSome: (s) => escaped(actorKey(s)),
      }),
    }),
    Denied: ({ actor, event, reasons }) => ({
      ...base,
      kind: "denied" as const,
      actor: escaped(actorKey(actor)),
      event: escaped(event),
      reasons: reasons.map(stripClosureSuffix),
    }),
    Paused: ({ actor, schedule, key, reasons, left }) => ({
      ...base,
      kind: "paused" as const,
      actor: escaped(actorKey(actor)),
      schedule: escaped(schedule),
      key: Option.match(key, { onNone: () => null, onSome: (k) => toJsonValue(k, mapStr) }),
      reasons: reasons.map(stripClosureSuffix),
      left,
    }),
    Resumed: ({ actor, schedule, key, dueAt }) => ({
      ...base,
      kind: "resumed" as const,
      actor: escaped(actorKey(actor)),
      schedule: escaped(schedule),
      key: Option.match(key, { onNone: () => null, onSome: (k) => toJsonValue(k, mapStr) }),
      dueAt,
    }),
    Lane: ({ kind, operation, attempt }) => {
      const resolved = aliasOpt(operation, attempt);

      return {
        ...base,
        kind: "lane" as const,
        laneKind: kind,
        op: escaped(operation),
        attempt: optAlias(resolved.alias),
        ...optAttemptId(resolved.raw),
      };
    },
    Reported: ({ code, record, reason }) => ({
      ...base,
      kind: "reported" as const,
      code,
      record: Option.match(record, {
        onNone: () => null,
        onSome: (r) => sanitizeKey(r, includeAll),
      }),
      reason: escaped(reason),
    }),
    Issue: ({ code, ending, slot }) => ({
      ...base,
      kind: "issue" as const,
      code,
      slot: Option.match(slot, { onNone: () => null, onSome: stripClosureSuffix }),
      ending: Option.match(ending, {
        onNone: () => null,
        onSome: (item) => {
          const resolved = aliasOpt(item.operation, item.attempt);

          return {
            op: escaped(item.operation),
            attempt: optAlias(resolved.alias),
            actor: escaped(Option.getOrElse(item.store, () => actorKey(item.actor))),
            ...optAttemptId(resolved.raw),
          };
        },
      }),
    }),
    Incarnated: ({ actor }) => ({
      ...base,
      kind: "incarnated" as const,
      actor: escaped(actorKey(actor)),
    }),
    Finished: ({ actor }) => ({
      ...base,
      kind: "finished" as const,
      actor: escaped(actorKey(actor)),
    }),
    RuntimeDisposed: () => ({ ...base, kind: "runtimeDisposed" as const }),
    HoldForgotten: ({ actor, operation, record }) => ({
      ...base,
      kind: "holdForgotten" as const,
      actor: escaped(actorKey(actor)),
      op: escaped(operation),
      record: sanitizeKey(record, includeAll),
    }),
    SlowWork: ({ work, input, ms, budgetMs }) => ({
      ...base,
      kind: "slowWork" as const,
      work,
      input,
      ms,
      budgetMs,
    }),
    ListRepair: ({ actor, address, keys }) => ({
      ...base,
      kind: "listRepair" as const,
      actor: escaped(actorKey(actor)),
      address: escaped(address),
      keys: keys.map(escaped),
    }),
    Exited: ({ actor, address, fragment, exit }) => ({
      ...base,
      kind: "exited" as const,
      actor: escaped(actorKey(actor)),
      address: escaped(address),
      fragment: escaped(fragment),
      exit: escaped(exit),
    }),
    Called: ({ actor, address, fragment, callback }) => ({
      ...base,
      kind: "called" as const,
      actor: escaped(actorKey(actor)),
      address: escaped(address),
      fragment: escaped(fragment),
      callback: escaped(callback),
    }),
    PropsChanged: ({ actor, props }) => ({
      ...base,
      kind: "propsChanged" as const,
      actor: escaped(actorKey(actor)),
      props: toJsonRecord(props, mapStr),
    }),
    Emitted: ({ actor, address, name, payload }) => ({
      ...base,
      kind: "emitted" as const,
      actor: escaped(actorKey(actor)),
      address: escaped(address),
      name: escaped(name),
      payload: toJsonValue(payload, mapStr),
    }),
    DiscardedOnRelease: ({ actor, store, operation, count }) => ({
      ...base,
      kind: "discardedOnRelease" as const,
      actor: escaped(Option.getOrElse(store, () => actorKey(actor))),
      op: escaped(operation),
      count,
    }),
    DeliveryDenied: ({ actor, operation, event }) => ({
      ...base,
      kind: "deliveryDenied" as const,
      actor: escaped(actorKey(actor)),
      op: escaped(operation),
      event: escaped(event),
    }),
    Stale: (e) => ({
      ...base,
      kind: "entity" as const,
      code: "Stale",
      detail: escaped(entityDetail(e)),
    }),
    ContestedField: (e) => ({
      ...base,
      kind: "entity" as const,
      code: "ContestedField",
      detail: escaped(entityDetail(e)),
    }),
    HiddenOrder: (e) => ({
      ...base,
      kind: "entity" as const,
      code: "HiddenOrder",
      detail: escaped(entityDetail(e)),
    }),
    VersionRequiredOnDelta: (e) => ({
      ...base,
      kind: "entity" as const,
      code: "VersionRequiredOnDelta",
      detail: escaped(entityDetail(e)),
    }),
    PredictionFault: (e) => ({
      ...base,
      kind: "entity" as const,
      code: "PredictionFault",
      detail: escaped(entityDetail(e)),
    }),
    RecordHeld: (e) => ({
      ...base,
      kind: "entity" as const,
      code: "RecordHeld",
      detail: escaped(entityDetail(e)),
    }),
    RepairOverdue: (e) => ({
      ...base,
      kind: "entity" as const,
      code: "RepairOverdue",
      detail: escaped(entityDetail(e)),
    }),
    GuardContradicted: (e) => ({
      ...base,
      kind: "entity" as const,
      code: "GuardContradicted",
      detail: escaped(entityDetail(e)),
    }),
    StreamDown: ({ actor, store, operation, reason }) => ({
      ...base,
      kind: "streamDown" as const,
      actor: escaped(Option.getOrElse(store, () => actorKey(actor))),
      op: escaped(operation),
      reason: escaped(reason),
    }),
  });
};

import { Option } from "effect";
import type { Values } from "../core/compiled.ts";
import { Evidence } from "../core/evidence.ts";
import { actorKey } from "../core/world.ts";
import { escaped } from "../render.ts";
import {
  flushHydrate,
  type MetaAcc,
  type MetaCursor,
  type PendingRequest,
  processStepRecord,
} from "./trace-meta-step.ts";
import { type TraceEvent, TraceRecord } from "./trace-record.ts";
import { encodeJson, toJsonRecord, toJsonValue } from "./trace-sanitize.ts";

const scheduleIdKey = (
  actor: string,
  schedule: string,
  address: string,
  key: Option.Option<Values>,
) =>
  `${actor}\u0000${schedule}\u0000${address}\u0000${Option.match(key, {
    onNone: () => "",
    onSome: (k) => encodeJson(toJsonValue(k)),
  })}`;

const EMPTY_REQUEST: PendingRequest = { server: "", endpoint: "", dropped: false };

const setLiveState = (ctx: MetaAcc, actor: string, state: string) => {
  if (!ctx.liveStates.has(actor)) ctx.liveOrder.push(actor);
  ctx.liveStates.set(actor, state);
};

const resolveOpenReloads = (ctx: MetaAcc, ev: TraceEvent) => {
  const tabStr = `${escaped(ev.tab.name)}:${ev.tab.open}`;

  for (let i = ctx.openReloadSteps.length - 1; i >= 0; i -= 1) {
    const pending = ctx.openReloadSteps[i];

    if (pending !== undefined && ev.tab.name === pending.tabName && ev.tab.open > 1) {
      ctx.reloadNextTab.set(pending.step, tabStr);
      ctx.openReloadSteps.splice(i, 1);
    }
  }
};

const settlePendingUnknown = (ctx: MetaAcc, op: string, step: number) => {
  const unknownSeqs = ctx.pendingUnknownByOp.get(op);

  if (unknownSeqs === undefined) return;

  for (const seq of unknownSeqs) ctx.unknownSettledSteps.set(seq, step);

  ctx.pendingUnknownByOp.delete(op);
};

const recordEndedUnknown = (
  ctx: MetaAcc,
  ev: TraceEvent,
  op: string,
  attempt: Option.Option<string>,
) => {
  const attKey = Option.match(attempt, {
    onNone: () => "",
    onSome: (id) => `${op}\u0000${escaped(id)}`,
  });

  const startNow = attKey === "" ? undefined : ctx.mintedAt.get(attKey);

  if (startNow !== undefined) ctx.endedElapsedMs.set(ev.sequence, Math.max(0, ev.now - startNow));

  const list = ctx.pendingUnknownByOp.get(op);

  if (list === undefined) ctx.pendingUnknownByOp.set(op, [ev.sequence]);
  else list.push(ev.sequence);
};

const resolveEndpointInfo = (ctx: MetaAcc, lastRequest: PendingRequest, op: string) => {
  if (lastRequest.server !== "") return lastRequest;

  const known = ctx.lastEndpointByOp.get(op);

  return {
    server: known?.server ?? "",
    endpoint: known?.endpoint ?? "",
    dropped: false,
  };
};

const recordEndedEvidence = (
  ctx: MetaAcc,
  cursor: MetaCursor,
  ev: TraceEvent,
  actorKeyStr: string,
  op: string,
  attempt: Option.Option<string>,
  channel: "success" | "failure" | "unknown" | "notSent",
) => {
  const endpointInfo = resolveEndpointInfo(ctx, cursor.lastRequest, op);

  if (endpointInfo.server !== "")
    ctx.lastEndpointByOp.set(op, { server: endpointInfo.server, endpoint: endpointInfo.endpoint });

  ctx.endedCorrelation.set(ev.sequence, { ...endpointInfo, deliveredEvent: "" });
  ctx.pendingEndedSeqByOp.set(`${actorKeyStr}\u0000${op}`, ev.sequence);

  if (channel === "unknown") recordEndedUnknown(ctx, ev, op, attempt);
  else if (channel === "success" || channel === "failure") settlePendingUnknown(ctx, op, ev.step);

  return { lastRequest: EMPTY_REQUEST, currentHydrate: cursor.currentHydrate };
};

const applyScheduleEvidence = (
  ctx: MetaAcc,
  ev: TraceEvent,
  sk: string,
  action: "arm" | "restart" | "resume" | "pause" | "fire" | "disarm",
  dueAt: Option.Option<number>,
) => {
  if ((action === "arm" || action === "restart" || action === "resume") && Option.isSome(dueAt)) {
    ctx.timerDue.set(sk, dueAt.value);

    return;
  }

  if (action === "fire") {
    const armed = ctx.timerDue.get(sk);

    if (armed !== undefined) ctx.timerDueAtFire.set(ev.sequence, armed);

    return;
  }

  if (action === "disarm") ctx.timerDue.delete(sk);
};

const applyRuntimeEvidence = (
  ctx: MetaAcc,
  cursor: MetaCursor,
  ev: TraceEvent,
  evidence: Evidence,
) => {
  let nextCursor = cursor;
  const ignoreEvidence = () => {};

  Evidence.$match(evidence, {
    Incarnated: ({ actor }) => {
      const rawKey = actorKey(actor);
      const key = escaped(rawKey);

      if (ctx.storedActors.has(rawKey)) ctx.incarnationOrigins.set(ev.sequence, "restored");
      else if (ev.tab.open > 1 || ctx.reloadedTabs.has(ev.tab.name))
        ctx.incarnationOrigins.set(ev.sequence, "fresh");

      if (
        Option.isSome(cursor.currentHydrate) &&
        ev.tab.name === cursor.currentHydrate.value.clientTab
      )
        cursor.currentHydrate.value.adoptedOnClient.add(key);
    },
    Finished: ({ actor }) => {
      const key = escaped(actorKey(actor));

      ctx.liveStates.delete(key);
      const idx = ctx.liveOrder.indexOf(key);

      if (idx >= 0) ctx.liveOrder.splice(idx, 1);
    },
    RuntimeDisposed: () => {
      ctx.liveStates.clear();
      ctx.liveOrder.splice(0, ctx.liveOrder.length);
    },
    Published: ({ actor, state, memory }) => {
      const key = escaped(actorKey(actor));
      const escapedState = escaped(state);

      setLiveState(ctx, key, escapedState);

      if (
        Option.isSome(cursor.currentHydrate) &&
        ev.tab.name !== cursor.currentHydrate.value.clientTab
      ) {
        cursor.currentHydrate.value.serverActors.set(key, {
          state: escapedState,
          memory: toJsonRecord(memory),
        });
      } else {
        ctx.clientStates.set(key, escapedState);
        ctx.clientMemories.set(key, toJsonRecord(memory));
      }
    },
    Turn: ({ actor, to, members }) => {
      setLiveState(ctx, escaped(actorKey(actor)), escaped(to));

      for (const m of members)
        if (m.kind === "cancel") settlePendingUnknown(ctx, escaped(m.operation), ev.step);
    },
    Denied: ({ actor }) => {
      const state = ctx.liveStates.get(escaped(actorKey(actor)));

      if (state !== undefined) ctx.deniedStates.set(ev.sequence, state);
    },
    Minted: ({ operation, attempt }) => {
      ctx.mintedAt.set(`${escaped(operation)}\u0000${escaped(attempt)}`, ev.now);
    },
    Ended: ({ operation, attempt, channel, actor }) => {
      nextCursor = recordEndedEvidence(
        ctx,
        cursor,
        ev,
        escaped(actorKey(actor)),
        escaped(operation),
        attempt,
        channel,
      );
    },
    Schedule: ({ actor, schedule, address, action, key, dueAt }) =>
      applyScheduleEvidence(
        ctx,
        ev,
        scheduleIdKey(escaped(actorKey(actor)), escaped(schedule), escaped(address), key),
        action,
        dueAt,
      ),
    Delivered: ({ operation, event: delivEvent, actor }) => {
      const key = `${escaped(actorKey(actor))}\u0000${escaped(operation)}`;
      const endedSeq = ctx.pendingEndedSeqByOp.get(key);

      if (endedSeq === undefined) return;

      const existing = ctx.endedCorrelation.get(endedSeq);

      if (existing !== undefined)
        ctx.endedCorrelation.set(endedSeq, { ...existing, deliveredEvent: escaped(delivEvent) });

      ctx.pendingEndedSeqByOp.delete(key);
    },
    ListRepair: ignoreEvidence,
    Exited: ignoreEvidence,
    Called: ignoreEvidence,
    Sent: ignoreEvidence,
    Parked: ignoreEvidence,
    Unparked: ignoreEvidence,
    Recorded: ignoreEvidence,
    Unhandled: ignoreEvidence,
    InvalidInput: ignoreEvidence,
    RefetchDropped: ignoreEvidence,
    InvalidUpdate: ignoreEvidence,
    InvalidKey: ignoreEvidence,
    SendTargetAbsent: ignoreEvidence,
    Lane: ignoreEvidence,
    Issue: ignoreEvidence,
    Emitted: ignoreEvidence,
    Heard: ignoreEvidence,
    PropsChanged: ignoreEvidence,
    Reported: ignoreEvidence,
    HoldForgotten: ignoreEvidence,
    SlowWork: ignoreEvidence,
    TurnStorm: ignoreEvidence,
    EndedWithWork: ignoreEvidence,
    DiscardedOnRelease: ignoreEvidence,
    DeliveryDenied: ignoreEvidence,
    Stale: ignoreEvidence,
    ContestedField: ignoreEvidence,
    HiddenOrder: ignoreEvidence,
    VersionRequiredOnDelta: ignoreEvidence,
    PredictionFault: ignoreEvidence,
    RecordHeld: ignoreEvidence,
    RepairOverdue: ignoreEvidence,
    GuardContradicted: ignoreEvidence,
    StreamDown: ignoreEvidence,
    StreamFlagged: ignoreEvidence,
  });

  return nextCursor;
};

const applyTraceEvent = (ctx: MetaAcc, cursor: MetaCursor, ev: TraceEvent) => {
  resolveOpenReloads(ctx, ev);
  const keepCursor = () => cursor;

  return TraceRecord.$match(ev.record, {
    Step: ({ index, step }) => processStepRecord(ctx, cursor, ev, index, step),
    Request: ({ server, endpoint, status }) => ({
      lastRequest: {
        server: escaped(server),
        endpoint: escaped(endpoint),
        dropped: status.startsWith("dropped"),
      },
      currentHydrate: cursor.currentHydrate,
    }),
    Write: ({ status, keys, removes }) => {
      if (status === "landed") {
        for (const k of keys) if (k.startsWith("actor/")) ctx.storedActors.add(k.slice(6));

        for (const k of removes) if (k.startsWith("actor/")) ctx.storedActors.delete(k.slice(6));
      }

      return cursor;
    },
    Runtime: ({ evidence }) => applyRuntimeEvidence(ctx, cursor, ev, evidence),
    Commit: keepCursor,
    SelectorThrow: keepCursor,
    Task: keepCursor,
    Report: keepCursor,
  });
};

/**
 * Computes full-trace metadata across unfiltered {@link TraceEvent} records for default CLI
 * formatting without altering {@link TraceView}'s JSON contract.
 */
export const buildTraceMeta = (events: ReadonlyArray<TraceEvent>) => {
  const ctx: MetaAcc = {
    incarnationOrigins: new Map(),
    unknownSettledSteps: new Map(),
    timerDueAtFire: new Map(),
    deniedStates: new Map(),
    endedElapsedMs: new Map(),
    endedCorrelation: new Map(),
    checkpointActors: new Map(),
    hydrateSummaries: new Map(),
    reloadNextTab: new Map(),
    storedActors: new Set(),
    reloadedTabs: new Set(),
    timerDue: new Map(),
    liveStates: new Map(),
    liveOrder: [],
    clientStates: new Map(),
    clientMemories: new Map(),
    mintedAt: new Map(),
    pendingUnknownByOp: new Map(),
    openReloadSteps: [],
    lastEndpointByOp: new Map(),
    pendingEndedSeqByOp: new Map(),
  };

  let cursor: MetaCursor = { lastRequest: EMPTY_REQUEST, currentHydrate: Option.none() };

  for (const ev of events) cursor = applyTraceEvent(ctx, cursor, ev);

  if (Option.isSome(cursor.currentHydrate))
    flushHydrate(
      cursor.currentHydrate.value,
      ctx.clientStates,
      ctx.clientMemories,
      ctx.hydrateSummaries,
    );

  return {
    incarnationOrigins: ctx.incarnationOrigins,
    unknownSettledSteps: ctx.unknownSettledSteps,
    timerDueAtFire: ctx.timerDueAtFire,
    deniedStates: ctx.deniedStates,
    endedElapsedMs: ctx.endedElapsedMs,
    endedCorrelation: ctx.endedCorrelation,
    checkpointActors: ctx.checkpointActors,
    hydrateSummaries: ctx.hydrateSummaries,
    reloadNextTab: ctx.reloadNextTab,
  };
};

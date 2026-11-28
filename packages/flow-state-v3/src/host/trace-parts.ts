import { Option } from "effect";
import { MemberTarget, StepShown } from "../core/evidence.ts";
import { PartCause } from "../core/walk-types.ts";
import { escaped } from "../render.ts";
import type { JsonRecord, TraceViewDiffEntry, TraceViewInstanceStep } from "./trace-event-types.ts";
import { sameJsonValue, toJsonValue } from "./trace-sanitize.ts";

/**
 * Why a turn's part ran, as a trace label.
 */
export const partCauseLabel = (why: PartCause) =>
  PartCause.$match(why, {
    Source: () => "source",
    Raise: ({ from }) => `raise:${from}`,
    Notify: ({ from }) => `notify:${from}`,
    Exit: ({ from }) => `exit:${from}`,
    Abandoned: ({ of }) => `abandoned:${escaped(of)}`,
  });

/**
 * An instance step as the trace shows it.
 */
// RETURN_TYPE: closes StepShown literal kinds into TraceViewInstanceStep.
export const stepShownPlain = (stepShown: StepShown): TraceViewInstanceStep =>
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

/**
 * The lanes a member acts on, as the trace shows them.
 */
export const memberTargetPlain = (target: MemberTarget, mapString: (text: string) => string) =>
  MemberTarget.$match(target, {
    Only: () => ({ target: "only" as const, key: null }),
    Key: ({ key }) => ({ target: "key" as const, key: toJsonValue(key, mapString) }),
    Nothing: () => ({ target: "nothing" as const, key: null }),
  });

/**
 * The fields a publication changed since the last one, each from and to; none for the first.
 */
export const computeDiff = (previous: Option.Option<JsonRecord>, next: JsonRecord) => {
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

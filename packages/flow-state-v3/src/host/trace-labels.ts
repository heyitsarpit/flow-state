import { Duration, Option } from "effect";
import { Evidence } from "../core/evidence.ts";
import { actorKey } from "../core/world.ts";
import { escaped } from "../render.ts";
import { isStreamWord, StepData, type Step, StreamWord, WorldWord } from "./testing/steps.ts";
import { hydrateText } from "./trace-record.ts";
import { matchText, TraceRecord, type TraceEvent } from "./trace-record.ts";
import { actorDisplayName } from "./trace-filters.ts";
import {
  compactTextValue,
  isInternalRecordKey,
  toJsonRecord,
  toJsonValue,
} from "./trace-sanitize.ts";

/**
 * Deterministic run-local alias table mapping minted `AttemptId` and call ids to concise labels.
 */
export type Aliases = {
  readonly aliasOf: (operation: string, attempt: string) => string;
  readonly mapString: (text: string) => string;
};

const MINTED_HEX_RE = /^(?:att|call)-[0-9a-f]{16,}$/u;

/**
 * Collects deterministic run-local aliases (`op#1`, `op#2`) across the full trace before filtering.
 */
// RETURN_TYPE: returns the Aliases contract mapping minted attempt ids to short run-local tags.
export const buildAliases = (events: ReadonlyArray<TraceEvent>, includeAll: boolean): Aliases => {
  const byId = new Map<string, string>();
  const opCount = new Map<string, number>();
  const miscCount = { att: 0, call: 0 };

  const register = (op: string, attempt: string) => {
    const existing = byId.get(attempt);

    if (existing !== undefined) return existing;

    const next = (opCount.get(op) ?? 0) + 1;

    opCount.set(op, next);
    const alias = `${escaped(op)}#${next}`;

    byId.set(attempt, alias);

    return alias;
  };

  for (const { record } of events) {
    if (!TraceRecord.$is("Runtime")(record)) continue;

    Evidence.$match(record.evidence, {
      Minted: ({ operation, attempt }) => void register(operation, attempt),
      Sent: ({ operation, attempt }) => void register(operation, attempt),
      Ended: ({ operation, attempt }) => void Option.map(attempt, (id) => register(operation, id)),
      Delivered: ({ operation, attempt }) =>
        void Option.map(attempt, (id) => register(operation, id)),
      Parked: ({ operation, attempt }) => void Option.map(attempt, (id) => register(operation, id)),
      Unparked: ({ operation, attempt }) =>
        void Option.map(attempt, (id) => register(operation, id)),
      Recorded: ({ operation, attempt }) =>
        void Option.map(attempt, (id) => register(operation, id)),
      Lane: ({ operation, attempt }) => void Option.map(attempt, (id) => register(operation, id)),
      Issue: ({ ending }) =>
        void Option.map(ending, (item) =>
          Option.map(item.attempt, (id) => register(item.operation, id)),
        ),
      Turn: () => undefined,
      ListRepair: () => undefined,
      Exited: () => undefined,
      Called: () => undefined,
      Unhandled: () => undefined,
      InvalidInput: () => undefined,
      RefetchDropped: () => undefined,
      InvalidUpdate: () => undefined,
      InvalidKey: () => undefined,
      SendTargetAbsent: () => undefined,
      Denied: () => undefined,
      Schedule: () => undefined,
      Incarnated: () => undefined,
      Finished: () => undefined,
      RuntimeDisposed: () => undefined,
      Published: () => undefined,
      Emitted: () => undefined,
      Heard: () => undefined,
      PropsChanged: () => undefined,
      Reported: () => undefined,
      HoldForgotten: () => undefined,
      SlowWork: () => undefined,
      TurnStorm: () => undefined,
      EndedWithWork: () => undefined,
      DiscardedOnRelease: () => undefined,
      DeliveryDenied: () => undefined,
      Stale: () => undefined,
      ContestedField: () => undefined,
      HiddenOrder: () => undefined,
      VersionRequiredOnDelta: () => undefined,
      PredictionFault: () => undefined,
      RecordHeld: () => undefined,
      RepairOverdue: () => undefined,
      GuardContradicted: () => undefined,
      StreamDown: () => undefined,
      StreamFlagged: () => undefined,
    });
  }

  return {
    aliasOf: register,
    mapString: (text) => {
      if (includeAll) return text;

      const known = byId.get(text);

      if (known !== undefined) return known;

      if (!MINTED_HEX_RE.test(text)) return text;

      if (text.startsWith("call-")) {
        miscCount.call += 1;
        const alias = `call#${miscCount.call}`;

        byId.set(text, alias);

        return alias;
      }

      miscCount.att += 1;
      const alias = `attempt#${miscCount.att}`;

      byId.set(text, alias);

      return alias;
    },
  };
};

/**
 * Strips internal record key segments (`actor/...`, `work/...`, ...) unless `includeAll` is set.
 */
export const sanitizeKey = (key: string, includeAll: boolean) =>
  !includeAll && isInternalRecordKey(key) ? (key.split("/")[0] ?? "record") : escaped(key);

const sanitizeWorldWord = (
  word: WorldWord | StreamWord,
  mapString: (text: string) => string,
  includeAll: boolean,
) =>
  isStreamWord(word)
    ? StreamWord.$match(word, {
        streamEmit: ({ streamId, keyText }) =>
          `stream emit ${escaped(streamId)} ${escaped(mapString(keyText))}`,
        streamLive: ({ streamId, keyText }) =>
          `stream live ${escaped(streamId)} ${escaped(mapString(keyText))}`,
        streamPing: ({ streamId, keyText }) =>
          `stream ping ${escaped(streamId)} ${escaped(mapString(keyText))}`,
        streamDown: ({ streamId, keyText, summary }) =>
          `stream down ${escaped(streamId)} ${escaped(mapString(keyText))}${summary === "" ? "" : ` ${escaped(mapString(summary))}`}`,
        streamFail: ({ streamId, keyText, summary }) =>
          `stream fail ${escaped(streamId)} ${escaped(mapString(keyText))} ${escaped(mapString(summary))}`,
        streamClose: ({ streamId, keyText }) =>
          `stream close ${escaped(streamId)} ${escaped(mapString(keyText))}`,
        streamCatchUpPage: ({ streamId, keyText }) =>
          `stream catchUpPage ${escaped(streamId)} ${escaped(mapString(keyText))}`,
        streamIgnoreAbort: ({ streamId, keyText }) =>
          `stream ignoreAbort ${escaped(streamId)} ${escaped(mapString(keyText))}`,
      })
    : WorldWord.$match(word, {
        control: ({ server, control, input }) =>
          `${escaped(server.name)}.${escaped(control)} ${compactTextValue(toJsonValue(input, mapString))}`,
        wire: ({ server, endpoint, word: kind, at, times }) =>
          `${escaped(server.name)}.${escaped(endpoint)} ${kind}${kind === "release" ? "" : ` at ${at}`}${times > 1 ? ` ${times} times` : ""}`,
        late: ({ server, endpoint, after }) =>
          `${escaped(server.name)}.${escaped(endpoint)} late ${Duration.toMillis(Duration.fromInputUnsafe(after))}ms`,
        cleanup: ({ server, endpoint, outcome }) =>
          `${escaped(server.name)}.${escaped(endpoint)} cleanup ${outcome}`,
        storage: ({ word: kind, reason }) =>
          `storage ${kind}${kind === "refuse" ? ` ${reason}` : ""}`,
        stored: ({ key, text }) =>
          `storage put ${sanitizeKey(key, includeAll)} ${escaped(mapString(text))}`,
        mutated: ({ kind }) => `storage mutate ${kind}`,
        network: ({ word: kind }) => `network ${kind}`,
        lockLost: ({ tab }) => `lock lost ${escaped(tab.name)}`,
        locksAbsent: () => "locks absent",
      });

const deathSummary = (inflight: string, hide: boolean, lostAcked: Option.Option<number>) =>
  `${inflight === "land" ? ", inflight land" : ""}${hide ? "" : ", crash"}${Option.match(lostAcked, { onNone: () => "", onSome: (n) => `, ${n} acknowledged lost` })}`;

/**
 * Renders a Story {@link Step} as a sanitized single-line label for step headers and JSON summaries.
 */
// RETURN_TYPE: recursive over scoped tab steps.
export const sanitizedStepLabel = (
  step: Step,
  mapString: (text: string) => string,
  includeAll: boolean,
): string =>
  StepData.$match(step, {
    ensure: ({ actor, context }) => {
      const slotRecords = [...context.entries()].map(
        ([slot, entries]) =>
          [
            escaped(slot),
            Object.fromEntries(
              [...entries.entries()].map(([k, ref]) => [
                escaped(k),
                actorDisplayName(actorKey(ref), includeAll),
              ]),
            ),
          ] as const,
      );

      const wiring =
        slotRecords.length === 0 ? "" : ` ${compactTextValue(Object.fromEntries(slotRecords))}`;

      return `ensure ${actorDisplayName(actorKey(actor), includeAll)}${wiring}`;
    },
    create: ({ machine, input, props }) => {
      const cleanInput = toJsonRecord(input, mapString);
      const cleanProps = toJsonRecord(props, mapString);
      const hasInput = Object.keys(cleanInput).length > 0;
      const hasProps = Object.keys(cleanProps).length > 0;

      return `create ${escaped(machine)}${hasInput ? ` ${compactTextValue(cleanInput)}` : ""}${hasProps ? ` props=${compactTextValue(cleanProps)}` : ""}`;
    },
    props: ({ actor, patch }) =>
      `props ${actorDisplayName(actorKey(actor), includeAll)} ${compactTextValue(toJsonRecord(patch, mapString))}`,
    detach: ({ actor }) => `detach ${actorDisplayName(actorKey(actor), includeAll)}`,
    send: ({ actor, event: { _tag, ...payload } }) => {
      const cleanPayload = toJsonRecord(payload, mapString);

      const suffix =
        Object.keys(cleanPayload).length === 0 ? "" : ` ${compactTextValue(cleanPayload)}`;

      return `send ${actorDisplayName(actorKey(actor), includeAll)} ${escaped(_tag)}${suffix}`;
    },
    dispose: ({ actor, how }) => `${how} ${actorDisplayName(actorKey(actor), includeAll)}`,
    disposeRuntime: ({ forget }) => (forget ? "disposeRuntime with forget" : "disposeRuntime"),
    world: ({ words }) =>
      `world ${words.map((word) => sanitizeWorldWord(word, mapString, includeAll)).join(", ")}`,
    advance: ({ duration, suspended }) =>
      `advance ${Duration.toMillis(duration)}ms${suspended === true ? " suspended" : ""}`,
    advanceTo: ({ to }) => `advance to ${to}ms`,
    advanceNext: ({ next }) => `advance to the next deadline${matchText(next)}`,
    together: ({ steps }) =>
      `together [${steps.map((s) => sanitizedStepLabel(s, mapString, includeAll)).join("; ")}]`,
    setContext: ({ actor, context }) =>
      `setContext ${actorDisplayName(actorKey(actor), includeAll)} ${compactTextValue(toJsonRecord(context, mapString))}`,
    reload: ({ tab, reattach, inflight, hide, lostAcked }) =>
      `reload ${escaped(tab.name)}${reattach ? "" : " without reattach"}${deathSummary(inflight, hide, Option.fromUndefinedOr(lostAcked))}`,
    closeTab: ({ tab, inflight, hide, lostAcked }) =>
      `closeTab ${escaped(tab.name)}${deathSummary(inflight, hide, Option.fromUndefinedOr(lostAcked))}`,
    openTab: ({ tab, steps }) =>
      `openTab ${escaped(tab.name)} [${steps.map((s) => sanitizedStepLabel(s, mapString, includeAll)).join("; ")}]`,
    inTab: ({ tab, steps }) =>
      `inTab ${escaped(tab.name)} [${steps.map((s) => sanitizedStepLabel(s, mapString, includeAll)).join("; ")}]`,
    hide: ({ tab }) => `hide ${escaped(tab.name)}`,
    show: ({ tab }) => `show ${escaped(tab.name)}`,
    freeze: ({ tab }) => `freeze ${escaped(tab.name)}`,
    resume: ({ tab }) => `resume ${escaped(tab.name)}`,
    checkpoint: ({ name, settled }) =>
      `checkpoint ${escaped(name)}${settled === undefined ? "" : ` at ${escaped(settled.operation)} settled`}`,
    dehydrate: ({ label }) => `dehydrate ${escaped(label)}`,
    hydrate: ({ from }) => `hydrate ${escaped(hydrateText(from))}`,
    emits: ({ actor, emits }) =>
      `emits ${actorDisplayName(actorKey(actor), includeAll)} ${compactTextValue(toJsonValue(emits, mapString))}`,
    render: ({ component, transition }) =>
      `render ${escaped(component)}${transition ? " (transition)" : ""}`,
  });

/**
 * Returns an actor identity hint associated directly with a Story {@link Step}, or `""`.
 */
export const eventActorHint = (step: Step) =>
  StepData.$match(step, {
    ensure: ({ actor }) => escaped(actorKey(actor)),
    create: ({ machine }) => escaped(machine),
    props: ({ actor }) => escaped(actorKey(actor)),
    detach: ({ actor }) => escaped(actorKey(actor)),
    send: ({ actor }) => escaped(actorKey(actor)),
    dispose: ({ actor }) => escaped(actorKey(actor)),
    emits: ({ actor }) => escaped(actorKey(actor)),
    render: () => "",
    disposeRuntime: () => "",
    world: () => "",
    advance: () => "",
    advanceTo: () => "",
    advanceNext: () => "",
    together: () => "",
    setContext: ({ actor }) => escaped(actorKey(actor)),
    reload: () => "",
    closeTab: () => "",
    openTab: () => "",
    inTab: () => "",
    hide: () => "",
    show: () => "",
    freeze: () => "",
    resume: () => "",
    checkpoint: () => "",
    dehydrate: () => "",
    hydrate: () => "",
  });

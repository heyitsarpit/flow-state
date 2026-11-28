import { Match, Option } from "effect";
import type { AnyDefinition } from "../definition.ts";
import { escaped } from "../render.ts";
import {
  actorDisplayName,
  compactTextValue,
  encodeJson,
  type JsonValue,
} from "./trace-sanitize.ts";
import {
  type TraceView,
  type TraceViewDiff,
  type TraceViewEvent,
  type TraceViewOptions,
  traceViewOfTrace,
} from "./trace-view.ts";
import type { Trace } from "./trace-record.ts";

/**
 * Formatting options for step-grouped text rendering of a {@link Trace}.
 */
export type TraceTextOptions = TraceViewOptions & {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted text limit defaults to 200 lines
  readonly limit?: number;
};

type AnyEvent = TraceViewEvent<AnyDefinition, boolean, boolean>;

type TextFormatContext = { readonly all: boolean; readonly full: boolean };

const DEFAULT_TEXT_LIMIT = 200;

const diffText = (diff: TraceViewDiff) =>
  Object.entries(diff)
    .map(
      ([field, entry]) =>
        `${field}=${compactTextValue(entry.from)} -> ${compactTextValue(entry.to)}`,
    )
    .join(", ");

const keyPart = (value: Option.Option<JsonValue>) =>
  Option.match(value, { onNone: () => "", onSome: (v) => ` key ${compactTextValue(v)}` });

const optIdSuffix = (attemptId: Option.Option<string>) =>
  Option.match(attemptId, { onNone: () => "", onSome: (id) => ` (${id})` });

const formatTurn = (event: Extract<AnyEvent, { readonly kind: "turn" }>, all: boolean) => {
  const actor = actorDisplayName(event.actor, all);

  const parts =
    event.parts.length === 0
      ? ""
      : `  (${event.parts
          .map((part) => {
            const addr = part.address === "" ? "" : `@${part.address}`;
            const why = part.why === "source" ? "" : `[${part.why}]`;
            const emits = part.emits.length === 0 ? "" : ` emit ${part.emits.join(",")}`;

            return `${part.at}${addr}${why}${emits}`;
          })
          .join(", ")})`;

  const members =
    event.members.length === 0
      ? ""
      : `  [${event.members
          .map((m) => {
            if (m.target === "key") return `${m.kind} ${m.op} ${compactTextValue(m.key)}`;

            if (m.target === "nothing") return `${m.kind} ${m.op} nothing`;

            return `${m.kind} ${m.op}`;
          })
          .join(", ")}]`;

  const steps =
    event.steps.length === 0
      ? ""
      : `  {${event.steps
          .map(
            (item) =>
              `${item.kind} ${item.address}${item.reason === null ? "" : `(${item.reason})`}`,
          )
          .join(", ")}}`;

  const skipped = event.skipped.length === 0 ? "" : `  skipped [${event.skipped.join(", ")}]`;

  return `turn ${actor} ${event.event}  ${event.from} -> ${event.to}${parts}${members}${steps}${skipped}`;
};

const formatWriteBody = (event: Extract<AnyEvent, { readonly kind: "write" }>, all: boolean) => {
  const reason = event.reason === null ? "" : ` (${event.reason})`;
  const ack = event.acknowledges.length === 0 ? "-" : event.acknowledges.join(",");

  if (!all && event.keys.length === 0 && event.removes.length === 0) {
    const prefix = event.purpose === "acknowledge" ? `ack ${ack}` : event.purpose;

    return `${prefix} ${event.status}${reason}`;
  }

  const keys = event.keys.length === 0 ? "" : ` [${event.keys.join(", ")}]`;
  const acks = event.acknowledges.length === 0 ? "" : ` ack [${event.acknowledges.join(", ")}]`;
  const removes = event.removes.length === 0 ? "" : ` removes [${event.removes.join(", ")}]`;

  return `write ${event.purpose}${keys}${acks}${removes} ${event.status}${reason}`;
};

const formatEventWith = ({ all, full }: TextFormatContext) =>
  Match.type<AnyEvent>().pipe(
    Match.discriminatorsExhaustive("kind")({
      step: (e) => e.label,
      request: (e) => `request ${e.server}.${e.endpoint} ${compactTextValue(e.input)}  ${e.status}`,
      write: (e) => formatWriteBody(e, all),
      task: (e) => {
        const ownerId = all ? `${e.owner}#${e.task}` : e.owner;
        const failedText = e.failed ? ", cleanup failed" : "";

        return `task ${ownerId} ${e.key} ${e.phase}${failedText}`;
      },
      report: (e) => `report ${e.owner} to ${e.heardBy}: ${e.causes} causes`,
      turn: (e) => formatTurn(e, all),
      published: (e) => {
        const diff = diffText(e.diff);
        const memory = (full || all) && e.memory !== undefined ? ` ${encodeJson(e.memory)}` : "";

        return diff !== ""
          ? `diff ${diff}${memory}`
          : `published ${actorDisplayName(e.actor, all)} ${e.state} (${e.why})${memory}`;
      },
      minted: (e) =>
        `minted ${e.attempt}${optIdSuffix(Option.fromUndefinedOr(e.attemptId))}${keyPart(Option.fromNullishOr(e.key))}`,
      sent: (e) => `sent ${e.attempt}${optIdSuffix(Option.fromUndefinedOr(e.attemptId))}`,
      ended: (e) =>
        `ended ${e.attempt ?? e.op}${optIdSuffix(Option.fromNullishOr(e.attemptId))}  ${e.channel} ${e.reason}  -> ${actorDisplayName(e.actor, all)}`,
      delivered: (e) =>
        `delivered ${e.attempt ?? e.op}${optIdSuffix(Option.fromNullishOr(e.attemptId))} as ${e.event} -> ${actorDisplayName(e.actor, all)}`,
      parked: (e) => `parked ${e.attempt ?? e.op}${optIdSuffix(Option.fromNullishOr(e.attemptId))}`,
      unparked: (e) =>
        `unparked ${e.attempt ?? e.op}${optIdSuffix(Option.fromNullishOr(e.attemptId))}`,
      recorded: (e) =>
        `recorded ${e.attempt ?? e.op}${optIdSuffix(Option.fromNullishOr(e.attemptId))} ${e.why}`,
      unhandled: (e) => `unhandled ${e.event} at ${actorDisplayName(e.actor, all)}`,
      invalidInput: (e) => `invalid input to ${e.op} at ${actorDisplayName(e.actor, all)}`,
      refetchDropped: (e) => `dropped refetch of ${e.op} at ${actorDisplayName(e.actor, all)}`,
      invalidUpdate: (e) => `invalid update of ${e.op} at ${actorDisplayName(e.actor, all)}`,
      invalidKey: (e) =>
        `success writes of ${e.op} name a key with no form at ${actorDisplayName(e.actor, all)}`,
      sendTargetAbsent: (e) => {
        const from = e.sender === null ? "" : ` from ${actorDisplayName(e.sender, all)}`;

        return `send ${e.event} -> ${actorDisplayName(e.actor, all)}${from} dropped (${e.reason})`;
      },
      denied: (e) =>
        `denied ${e.event} at ${actorDisplayName(e.actor, all)}  [${e.reasons.join(", ")}]`,
      paused: (e) =>
        `paused ${e.schedule}${keyPart(Option.fromNullishOr(e.key))} at ${actorDisplayName(e.actor, all)} (${e.left}ms left)`,
      resumed: (e) =>
        `resumed ${e.schedule}${keyPart(Option.fromNullishOr(e.key))} at ${actorDisplayName(e.actor, all)} (due ${e.dueAt}ms)`,
      lane: (e) =>
        `lane ${e.laneKind} ${e.attempt ?? e.op}${optIdSuffix(Option.fromNullishOr(e.attemptId))}`,
      reported: (e) => `reported ${e.code}${e.record === null ? "" : ` ${e.record}`}: ${e.reason}`,
      issue: (e) => {
        const slot = e.slot === null ? "" : ` at ${e.slot}`;

        if (e.ending === null) return `issue ${e.code}${slot}`;

        const suffix = optIdSuffix(Option.fromNullishOr(e.ending.attemptId));

        return `issue ${e.code}${slot} for ${e.ending.attempt ?? e.ending.op}${suffix} of ${actorDisplayName(e.ending.actor, all)}`;
      },
      incarnated: (e) => `incarnated ${actorDisplayName(e.actor, all)}`,
      finished: (e) => `finished ${actorDisplayName(e.actor, all)}`,
      runtimeDisposed: () => "runtime disposed",
      holdForgotten: (e) =>
        `hold forgotten ${e.op} of ${actorDisplayName(e.actor, all)}: ${e.record}`,
      slowWork: (e) => `slow ${e.work} ${e.input}: ${e.ms}ms (budget ${e.budgetMs}ms)`,
      turnStorm: (e) =>
        `turn storm ${e.op} of ${actorDisplayName(e.actor, all)}: ${e.failures} failing endings for one input`,
      endedWithWork: (e) =>
        `ended with work ${actorDisplayName(e.actor, all)}: ${e.work} ${e.op} stopped`,
      listRepair: (e) => {
        const keys = e.keys.length === 0 ? "" : ` dropped [${e.keys.join(", ")}]`;

        return `list repair ${e.address} at ${actorDisplayName(e.actor, all)}${keys}`;
      },
      exited: (e) =>
        `exit ${e.fragment}.${e.exit} of ${e.address} at ${actorDisplayName(e.actor, all)}`,
      called: (e) =>
        `callback ${e.fragment}.${e.callback} of ${e.address} at ${actorDisplayName(e.actor, all)}`,
      propsChanged: (e) => `props ${actorDisplayName(e.actor, all)} ${compactTextValue(e.props)}`,
      emitted: (e) => {
        const address = e.address === "" ? "" : ` of ${e.address}`;

        return `emitted ${e.name}${address}  ${compactTextValue(e.payload)}  at ${actorDisplayName(e.actor, all)}`;
      },
      discardedOnRelease: (e) =>
        `discarded ${e.count} chunk(s) of ${e.op} at ${actorDisplayName(e.actor, all)} on release`,
      deliveryDenied: (e) =>
        `delivery of ${e.op} (${e.event}) denied at ${actorDisplayName(e.actor, all)}`,
      streamDown: (e) => `stream ${e.op} down at ${actorDisplayName(e.actor, all)}: ${e.reason}`,
      entity: (e) => `${e.code} ${e.detail}`,
    }),
  );

/**
 * Formats one flattened {@link TraceViewEvent} as a concise single line (without leading `#seq`).
 */
export const formatTraceEventBody = (event: AnyEvent, options: TextFormatContext) =>
  formatEventWith(options)(event);

const formatSeqEvent = (event: AnyEvent, tabPrefix: string, body: string) =>
  `  #${String(event.seq).padEnd(3)} ${tabPrefix}${body}`;

const isEmptyTurnPublish = (event: AnyEvent, prev: Option.Option<AnyEvent>, compact: boolean) => {
  if (!compact || event.kind !== "published" || Object.keys(event.diff).length > 0) return false;

  if (Option.isNone(prev)) return false;

  const p = prev.value;

  if (p.step !== event.step || p.tab !== event.tab) return false;

  return p.kind === "turn" && p.actor === event.actor && p.to === event.state;
};

const mergedBeginState = (event: AnyEvent, next: Option.Option<AnyEvent>, compact: boolean) => {
  if (!compact || event.kind !== "incarnated" || Option.isNone(next))
    return Option.none<{ readonly actor: string; readonly state: string }>();

  const candidate = next.value;

  return candidate.kind === "published" &&
    candidate.why === "Begin" &&
    candidate.actor === event.actor &&
    candidate.step === event.step &&
    candidate.tab === event.tab
    ? Option.some({ actor: event.actor, state: candidate.state })
    : Option.none<{ readonly actor: string; readonly state: string }>();
};

const formatHeaderTabs = (tabs: ReadonlyArray<string>) => {
  if (tabs.length === 0) return "0 tabs";

  if (tabs.length === 1) return `1 tab: ${tabs[0] ?? ""}`;

  return `${tabs.length} tabs: ${tabs.join(", ")}`;
};

const formatGroupLines = (
  events: ReadonlyArray<AnyEvent>,
  startTab: string,
  multiTab: boolean,
  includeAll: boolean,
  includeFull: boolean,
) => {
  const lines: Array<string> = [];
  const compact = !includeFull && !includeAll;
  let prevTab = startTab;

  for (let i = 0; i < events.length; i += 1) {
    const event = events[i];

    if (event === undefined) continue;

    const tabPrefix = multiTab && event.tab !== prevTab ? `[${event.tab}]  ` : "";

    prevTab = event.tab;
    const mergedState = mergedBeginState(event, Option.fromUndefinedOr(events[i + 1]), compact);

    if (Option.isSome(mergedState)) {
      lines.push(
        formatSeqEvent(
          event,
          tabPrefix,
          `incarnated ${actorDisplayName(mergedState.value.actor, includeAll)} -> ${mergedState.value.state}`,
        ),
      );
      i += 1;
      continue;
    }

    const prev = Option.fromUndefinedOr(events[i - 1]);

    if (!isEmptyTurnPublish(event, prev, compact))
      lines.push(
        formatSeqEvent(
          event,
          tabPrefix,
          formatTraceEventBody(event, { all: includeAll, full: includeFull }),
        ),
      );
  }

  return lines;
};

const collectStepBodyLines = (
  view: TraceView<string, AnyDefinition, boolean, boolean>,
  multiTab: boolean,
  includeAll: boolean,
  includeFull: boolean,
) => {
  const childEvents = view.events.filter((event) => event.kind !== "step");

  if (view.steps.length === 0)
    return formatGroupLines(
      childEvents,
      view.summary.tabs[0] ?? "",
      multiTab,
      includeAll,
      includeFull,
    );

  const stepByNumber = new Set(view.steps.map((s) => s.step));
  const eventsByStep = new Map<number, Array<AnyEvent>>();

  for (const event of childEvents) {
    const group = eventsByStep.get(event.step);

    if (group === undefined) eventsByStep.set(event.step, [event]);
    else group.push(event);
  }

  const lines = formatGroupLines(
    childEvents.filter((e) => !stepByNumber.has(e.step)),
    view.summary.tabs[0] ?? "",
    multiTab,
    includeAll,
    includeFull,
  );

  let prevHadChildren = lines.length > 0;

  for (const s of view.steps) {
    if (prevHadChildren) lines.push("");

    const tabPrefix = multiTab ? `[${s.tab}]  ` : "";

    lines.push(`step ${s.step}  @${s.now}ms  ${tabPrefix}${s.label}`);

    const groupLines = formatGroupLines(
      eventsByStep.get(s.step) ?? [],
      s.tab,
      multiTab,
      includeAll,
      includeFull,
    );

    lines.push(...groupLines);
    prevHadChildren = groupLines.length > 0;
  }

  return lines;
};

/**
 * Renders a {@link TraceView} in compacted, step-grouped `--format text` layout.
 */
export const formatTraceViewText = (
  view: TraceView<string, AnyDefinition, boolean, boolean>,
  options: TraceTextOptions = {},
) => {
  const includeAll = options.all ?? false;
  const includeFull = options.full ?? false;
  const limit = options.limit ?? DEFAULT_TEXT_LIMIT;
  const header = `story ${view.summary.story}  (${formatHeaderTabs(view.summary.tabs)})`;
  const multiTab = view.summary.tabs.length > 1;
  const bodyLines = collectStepBodyLines(view, multiTab, includeAll, includeFull);

  const trimmed =
    limit > 0 && bodyLines.length > limit
      ? [
          ...bodyLines.slice(0, limit),
          `... ${bodyLines.length - limit} more lines; pass --step, --actor, --issues, or --limit 0`,
        ]
      : bodyLines;

  return trimmed.length === 0 ? `${header}\n` : `${[header, "", ...trimmed].join("\n")}\n`;
};

/**
 * Renders a {@link Trace} directly in step-grouped `--format text` layout.
 */
export const renderTraceText = (trace: Trace, options: TraceTextOptions = {}) =>
  formatTraceViewText(traceViewOfTrace(trace, {}, options), options);

/**
 * Returns the last `count` formatted non-step trace lines from a run or partial trace for failure
 * summaries.
 */
export const recentTraceLines = (trace: Trace, count = 10) => {
  const view = traceViewOfTrace(trace, {}, {});
  const nonStep = view.events.filter((event) => event.kind !== "step").slice(-count);
  const events = nonStep.length > 0 ? nonStep : view.events.slice(-count);

  return events.map(
    (event) =>
      `  #${String(event.seq).padEnd(3)} ${escaped(formatTraceEventBody(event, { all: false, full: false }))}`,
  );
};

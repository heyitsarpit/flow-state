import { Match, Option } from "effect";
import type { AnyDefinition } from "../definition.ts";
import { escaped } from "../render.ts";
import { formatTraceEventBody } from "./trace-event-text.ts";
import { actorDisplayName, isIssueEvent } from "./trace-filters.ts";
import type { TraceMeta } from "./trace-meta.ts";
import {
  formatDurationCompact,
  formatFullDiffLines,
  formatInlineDiff,
  formatMembers,
  scheduleBracket,
} from "./trace-diff-text.ts";
import type { TraceViewEvent, TraceViewOptions } from "./trace-view.ts";
import { type Mark, present } from "./text-layout.ts";

type AnyEvent = TraceViewEvent<AnyDefinition, boolean, boolean>;

export type CompactRow = {
  readonly mark: Option.Option<Mark>;
  readonly tab: string;
  readonly body: string;
  readonly details: ReadonlyArray<string>;
};

const HIDDEN_COMPACT = new Set([
  "minted",
  "sent",
  "delivered",
  "parked",
  "unparked",
  "recorded",
  "lane",
  "emitted",
  "commit",
  "exited",
  "called",
  "heard",
]);

const isHiddenCompactEvent = (event: AnyEvent) => {
  if (HIDDEN_COMPACT.has(event.kind)) return true;

  if (event.kind === "write") return event.status !== "refused" && event.status !== "aborted";

  if (event.kind === "task") return !event.failed;

  if (event.kind === "report") return event.causes === 0;

  return false;
};

const markOfCompact = (event: AnyEvent) => {
  if (!isIssueEvent(event)) return Option.none<Mark>();

  const isError =
    event.kind === "issue" ||
    event.kind === "denied" ||
    event.kind === "sendTargetAbsent" ||
    (event.kind === "ended" && event.channel === "failure");

  return Option.some<Mark>(isError ? "error" : "warn");
};

export const stepTargetActor = (label: string) => {
  if (label.startsWith("ensure "))
    return Option.some(label.slice("ensure ".length).split(" ")[0] ?? "");

  if (label.startsWith("send "))
    return Option.some(label.slice("send ".length).split(" ")[0] ?? "");

  return Option.none<string>();
};

const activeCommitOp = (events: ReadonlyArray<AnyEvent>, beforeIndex: number) => {
  for (let i = beforeIndex - 1; i >= 0; i -= 1) {
    const candidate = events[i];

    if (candidate !== undefined && candidate.kind === "turn") {
      const commit = candidate.members.find((m) => m.kind === "commit" || m.kind === "retry");

      if (commit !== undefined) return commit.op;
    }
  }

  return "";
};

type BuildCtx = {
  readonly meta: TraceMeta;
  readonly multiTab: boolean;
  readonly full: boolean;
  readonly stepActorName: string;
  readonly announced: Set<string>;
  readonly consumed: Set<number>;
  readonly rows: Array<CompactRow>;
};

const maybeAddTells = (ctx: BuildCtx, actor: string, tab: string) => {
  const display = actorDisplayName(actor, false);

  if (ctx.stepActorName === "" || ctx.announced.has(display)) return;

  ctx.announced.add(display);
  ctx.rows.push({ mark: Option.none(), tab, body: `tells ${display}`, details: [] });
};

const EMPTY_DETAILS: ReadonlyArray<string> = [];

const isTimeoutReason = (reason: string) =>
  reason === "TimedOut" ||
  reason === "Timeout" ||
  reason === "TimeoutError" ||
  /timeout/iu.test(reason);

const unknownReasonText = (reason: string, elapsed: Option.Option<number>) => {
  if (isTimeoutReason(reason))
    return Option.match(elapsed, {
      onNone: () => `timed out (${reason})`,
      onSome: (ms) => `timed out after ${formatDurationCompact(ms)}`,
    });

  if (reason === "Restored") return "restored";

  if (reason === "Disposed") return "disposed";

  if (reason === "Abandoned") return "abandoned";

  return reason;
};

const formatUnknownEndedRow = (
  event: Extract<AnyEvent, { readonly kind: "ended" }>,
  tab: string,
  meta: TraceMeta,
  endpoint: string,
  deliveredSuffix: string,
) => {
  const corr = meta.endedCorrelation.get(event.seq);
  const dropped = corr?.dropped ?? false;
  const elapsed = Option.fromUndefinedOr(meta.endedElapsedMs.get(event.seq));
  const why = dropped ? "got no response (dropped)" : unknownReasonText(event.reason, elapsed);
  const target = endpoint === "" ? why : `${endpoint} ${why}`;

  return {
    mark: Option.some<Mark>("warn"),
    tab,
    body: `${event.op}: ${target}, ending unknown${deliveredSuffix}`,
    details: EMPTY_DETAILS,
  };
};

const formatEndedRow = (
  event: Extract<AnyEvent, { readonly kind: "ended" }>,
  tab: string,
  meta: TraceMeta,
) => {
  const corr = meta.endedCorrelation.get(event.seq);

  const endpoint =
    corr !== undefined && corr.server !== "" ? `${corr.server}.${corr.endpoint}` : "";

  const delivered = corr?.deliveredEvent ?? "";
  const deliveredSuffix = delivered === "" ? "" : ` -> ${delivered}`;

  if (event.channel === "unknown")
    return formatUnknownEndedRow(event, tab, meta, endpoint, deliveredSuffix);

  if (event.channel === "success") {
    const target = endpoint === "" ? "" : `${endpoint} `;

    return {
      mark: Option.none<Mark>(),
      tab,
      body: `${event.op}: ${target}answered, ending success${deliveredSuffix}`,
      details: EMPTY_DETAILS,
    };
  }

  const actorTail =
    deliveredSuffix === "" ? ` -> ${actorDisplayName(event.actor, false)}` : deliveredSuffix;

  const mark: Mark = event.channel === "notSent" ? "warn" : "error";

  const prefix =
    event.channel === "notSent" ? `not sent (${event.reason})` : `failed (${event.reason})`;

  return {
    mark: Option.some(mark),
    tab,
    body: `${event.op}: ${prefix}${actorTail}`,
    details: EMPTY_DETAILS,
  };
};

const formatScheduleRow = (
  event: Extract<AnyEvent, { readonly kind: "schedule" }>,
  tab: string,
  meta: TraceMeta,
) => {
  if (event.action === "disarm") return Option.none<CompactRow>();

  const actor = actorDisplayName(event.actor, false);
  const timer = `${event.schedule}${scheduleBracket(event.key)}`;

  if (event.action === "fire") {
    const due = meta.timerDueAtFire.get(event.seq);
    const dueText = due === undefined ? "" : ` (@${due}ms)`;

    return Option.some<CompactRow>({
      mark: Option.none(),
      tab,
      body: `${actor}  timer ${timer} fired${dueText}`,
      details: EMPTY_DETAILS,
    });
  }

  if (event.action === "pause") {
    const reason = event.reasons.join(", ");
    const left = event.left === null ? "" : ` (${formatDurationCompact(event.left)} left)`;

    return Option.some<CompactRow>({
      mark: Option.none(),
      tab,
      body: `${actor}  timer ${timer} paused by ${reason}${left}`,
      details: EMPTY_DETAILS,
    });
  }

  const verb = event.action === "resume" ? "resumed" : "set";
  const dueText = event.dueAt === null ? "" : `, due @${event.dueAt}ms`;

  return Option.some<CompactRow>({
    mark: Option.none(),
    tab,
    body: `${actor}  timer ${timer} ${verb}${dueText}`,
    details: EMPTY_DETAILS,
  });
};

const formatReportedRow = (
  event: Extract<AnyEvent, { readonly kind: "reported" }>,
  tab: string,
  multiTab: boolean,
) => {
  if (event.code === "SecondTabNoPersistence") {
    const tabPrefix = multiTab ? `[${event.tab}] ` : "";

    return {
      mark: Option.some<Mark>("warn"),
      tab: "",
      body: `${tabPrefix}read-only: another tab owns persistence (SecondTabNoPersistence)`,
      details: EMPTY_DETAILS,
    };
  }

  if (event.code === "RecordKept") {
    const rec = event.record === null ? "" : ` (${event.record})`;

    return {
      mark: Option.some<Mark>("warn"),
      tab,
      body: `lane quarantined: newer format on disk${rec}`,
      details: EMPTY_DETAILS,
    };
  }

  return {
    mark: Option.some<Mark>("warn"),
    tab,
    body: `${event.code}: ${event.reason}`,
    details: EMPTY_DETAILS,
  };
};

const handleRequest = (
  event: Extract<AnyEvent, { readonly kind: "request" }>,
  events: ReadonlyArray<AnyEvent>,
  index: number,
  tab: string,
  ctx: BuildCtx,
) => {
  if (event.status.startsWith("held")) {
    const op = activeCommitOp(events, index);
    const prefix = op === "" ? "" : `${op}: `;

    ctx.rows.push({
      mark: Option.some("warn"),
      tab,
      body: `${prefix}${event.server}.${event.endpoint} is held, no response yet`,
      details: [],
    });

    return;
  }

  const hasMatchingEnded = events.slice(index + 1).some((candidate) => candidate.kind === "ended");

  if (!hasMatchingEnded && event.status.startsWith("dropped")) {
    ctx.rows.push({
      mark: Option.some("warn"),
      tab,
      body: `${event.server}.${event.endpoint} got no response (dropped)`,
      details: [],
    });
  }
};

const shortBrokenRule = (rule: string) => {
  const slash = rule.indexOf("/");
  const dot = slash >= 0 ? rule.indexOf(".", slash) : rule.indexOf(".");

  return dot >= 0 ? rule.slice(dot + 1) : rule;
};

/**
 * Formats visible non-plumbing rows for a single step in default `--format text`.
 */
export const buildStepRows = (
  events: ReadonlyArray<AnyEvent>,
  startTab: string,
  brokenRules: ReadonlyArray<string>,
  meta: TraceMeta,
  options: TraceViewOptions,
  multiTab: boolean,
  stepActorName: string,
) => {
  const ctx: BuildCtx = {
    meta,
    multiTab,
    full: options.full ?? false,
    stepActorName,
    announced: new Set(stepActorName === "" ? [] : [stepActorName]),
    consumed: new Set(),
    rows: [],
  };

  let prevTab = startTab;

  for (let i = 0; i < events.length; i += 1) {
    if (ctx.consumed.has(i)) continue;

    const event = events[i];

    if (event === undefined) continue;

    const tab = multiTab && event.tab !== prevTab ? event.tab : "";

    prevTab = event.tab;

    if (isHiddenCompactEvent(event)) continue;

    Match.value(event).pipe(
      Match.when({ kind: "request" }, (e) => handleRequest(e, events, i, tab, ctx)),
      Match.when({ kind: "ended" }, (e) => void ctx.rows.push(formatEndedRow(e, tab, meta))),
      Match.when({ kind: "incarnated" }, (e) => {
        const origin = meta.incarnationOrigins.get(e.seq);
        const originTag = origin === undefined ? "" : `  ${origin}`;
        const next = events[i + 1];

        if (next?.kind === "published" && next.why === "Begin" && next.actor === e.actor) {
          ctx.consumed.add(i + 1);
          ctx.rows.push({
            mark: Option.none(),
            tab,
            body: `${actorDisplayName(e.actor, false)} ${next.state}${originTag}`,
            details: [],
          });
        } else {
          ctx.rows.push({
            mark: Option.none(),
            tab,
            body: `${actorDisplayName(e.actor, false)}${originTag}`,
            details: [],
          });
        }
      }),
      Match.when({ kind: "published" }, (e) => {
        if (e.why === "Other" && Object.keys(e.diff).length === 0) {
          if (events[i - 1]?.kind !== "denied") maybeAddTells(ctx, e.actor, tab);

          return;
        }

        const inline = formatInlineDiff(e.diff);

        if (inline !== "")
          ctx.rows.push({
            mark: Option.none(),
            tab,
            body: `${actorDisplayName(e.actor, false)}  ${inline}`,
            details: [],
          });
      }),
      Match.when({ kind: "turn" }, (e) => {
        maybeAddTells(ctx, e.actor, tab);
        const actor = actorDisplayName(e.actor, false);
        const stateText = e.from === e.to ? `in ${e.to}` : `${e.from} -> ${e.to}`;
        const memberText = formatMembers(e.members);
        const next = events[i + 1];
        let diffInline = "";
        let detailLines: ReadonlyArray<string> = [];

        if (next?.kind === "published" && next.why === "Turn" && next.actor === e.actor) {
          ctx.consumed.add(i + 1);

          if (ctx.full) detailLines = formatFullDiffLines(next.diff);
          else diffInline = formatInlineDiff(next.diff);
        }

        ctx.rows.push({
          mark: Option.none(),
          tab,
          body: present([`${actor}  ${e.event}  ${stateText}`, memberText, diffInline]).join(" · "),
          details: detailLines,
        });
      }),
      Match.when({ kind: "denied" }, (e) => {
        const state = meta.deniedStates.get(e.seq);
        const statePart = state === undefined ? "" : ` in ${state}`;

        ctx.rows.push({
          mark: Option.some("error"),
          tab,
          body: `${actorDisplayName(e.actor, false)}${statePart} · ${e.event} denied: ${e.reasons.join(", ")}`,
          details: [],
        });
      }),
      Match.when({ kind: "schedule" }, (e) => {
        Option.map(formatScheduleRow(e, tab, meta), (row) => ctx.rows.push(row));
      }),
      Match.when({ kind: "sendTargetAbsent" }, (e) => {
        const reason = e.reason === "NotAdopted" ? "NotAdopted; ensure first" : e.reason;

        ctx.rows.push({
          mark: Option.some("error"),
          tab,
          body: `${actorDisplayName(e.actor, false)}  ${e.event}  dropped (${reason})`,
          details: [],
        });
      }),
      Match.when(
        { kind: "reported" },
        (e) => void ctx.rows.push(formatReportedRow(e, tab, multiTab)),
      ),
      Match.orElse(
        (e) =>
          void ctx.rows.push({
            mark: markOfCompact(e),
            tab,
            body: formatTraceEventBody(e, { all: false }),
            details: [],
          }),
      ),
    );
  }

  for (const rule of brokenRules)
    ctx.rows.push({
      mark: Option.some("error"),
      tab: "",
      body: `rule ${escaped(shortBrokenRule(rule))} broke here`,
      details: [],
    });

  return ctx.rows;
};

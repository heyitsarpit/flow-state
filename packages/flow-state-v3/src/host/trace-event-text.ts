import { Match, Option } from "effect";
import type { AnyDefinition } from "../definition.ts";
import { actorDisplayName } from "./trace-filters.ts";
import { compactTextValue, type JsonValue } from "./trace-sanitize.ts";
import type { TraceViewDiff, TraceViewEvent } from "./trace-view.ts";

type AnyEvent = TraceViewEvent<AnyDefinition, boolean, boolean>;

type TextFormatContext = { readonly all: boolean };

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

const formatEventWith = ({ all }: TextFormatContext) =>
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

        return diff !== ""
          ? `diff ${diff}`
          : `published ${actorDisplayName(e.actor, all)} ${e.state} (${e.why})`;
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
        `writes of ${e.op} name a key of ${e.contract} with no form at its field ${e.field}, at ${actorDisplayName(e.actor, all)}`,
      sendTargetAbsent: (e) => {
        const from = e.sender === null ? "" : ` from ${actorDisplayName(e.sender, all)}`;

        return `send ${e.event} -> ${actorDisplayName(e.actor, all)}${from} dropped (${e.reason})`;
      },
      denied: (e) =>
        `denied ${e.event} at ${actorDisplayName(e.actor, all)}  [${e.reasons.join(", ")}]`,
      schedule: (e) =>
        `schedule ${e.schedule}${keyPart(Option.fromNullishOr(e.key))}${e.address === "" ? "" : ` of ${e.address}`} ${e.action} at ${actorDisplayName(e.actor, all)}${e.left === null ? "" : ` (${e.left}ms left)`}${e.dueAt === null ? "" : ` (due ${e.dueAt}ms)`}${e.reasons.length === 0 ? "" : ` by ${e.reasons.join(", ")}`}`,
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
      heard: (e) => {
        const address = e.address === "" ? "" : ` of ${e.address}`;

        return `heard ${e.name}${address}  ${compactTextValue(e.payload)}  #${e.handler} turn=#${e.turn} commit=#${e.commit} at ${actorDisplayName(e.actor, all)}`;
      },
      commit: (e) =>
        // oxlint-disable-next-line flow-state/owners-only -- Commit.cause is the causing Turn trace sequence number, not an Owner Task Cause
        `commit v${e.version}${e.frame === null ? "" : ` frame=${e.frame}`}${e.cause > 0 ? ` cause=#${e.cause}` : ""}${e.nowReads.length === 0 ? "" : ` now=[${e.nowReads.join(",")}]`}`,
      selectorThrow: (e) =>
        `selectorThrow at ${actorDisplayName(e.actor, all)} selector=#${e.selector} snapshot=#${e.snapshot}${e.cached ? " (cached)" : ""}`,
      discardedOnRelease: (e) =>
        `discarded ${e.count} chunk(s) of ${e.op} at ${actorDisplayName(e.actor, all)} on release`,
      deliveryDenied: (e) =>
        `delivery of ${e.op} (${e.event}) denied at ${actorDisplayName(e.actor, all)}`,
      streamDown: (e) => `stream ${e.op} down at ${actorDisplayName(e.actor, all)}: ${e.reason}`,
      streamFlagged: (e) => `stream ${e.op} ${e.key} flagged ${e.flag}`,
      entity: (e) => `${e.code} ${e.detail}`,
    }),
  );

/**
 * Formats one flattened {@link TraceViewEvent} as a concise single line (without leading `#seq`).
 */
export const formatTraceEventBody = (event: AnyEvent, options: TextFormatContext) =>
  formatEventWith(options)(event);

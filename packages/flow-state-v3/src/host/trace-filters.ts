import { Option, Predicate, Result, Schema } from "effect";
import { LOCAL_PREFIX } from "../core/identity.ts";
import { parseOwner } from "../core/record-key.ts";
import type { AnyDefinition } from "../definition.ts";
import { escaped } from "../render.ts";
import type { TraceViewEvent } from "./trace-event-types.ts";
import { compactTextValue, type JsonValue, toJsonValue } from "./trace-sanitize.ts";

const LOCAL_NAME = new RegExp(`^${LOCAL_PREFIX}(\\d+)$`, "u");

const SIMPLE_TOKEN = /^[A-Za-z0-9._:#/@-]+$/u;

const RECORD_JSON = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));

const formatActorFieldValue = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null per RFC 8259
  value: JsonValue,
) =>
  Predicate.isString(value) && SIMPLE_TOKEN.test(value) ? escaped(value) : compactTextValue(value);

/**
 * Formats an actor key into a concise human-readable identity (`Shop/Cart[owner=main]`,
 * `Shop/Shopper[main]`, `Machine#1`) and escapes unsafe terminal characters.
 */
export const actorDisplayName = (key: string, all: boolean) => {
  const owner = parseOwner(key);

  if (Option.isNone(owner)) return escaped(key);

  const { machine, name } = owner.value;
  const local = LOCAL_NAME.exec(name);

  if (local !== null) return escaped(all ? `${machine}/${name}` : `${machine}#${local[1] ?? ""}`);

  if (name.startsWith("{")) {
    const decoded = Schema.decodeUnknownResult(RECORD_JSON)(name);

    if (Result.isSuccess(decoded)) {
      const entries = Object.entries(decoded.success);

      if (entries.length === 0) return escaped(machine);

      const fields = entries
        .map(([k, v]) => `${escaped(k)}=${formatActorFieldValue(toJsonValue(v))}`)
        .join(", ");

      return `${escaped(machine)}[${fields}]`;
    }
  }

  return `${escaped(machine)}[${escaped(name)}]`;
};

/**
 * Whether a trace actor key or readable display label contains the CLI `--actor` query.
 */
export const matchesActor = (actor: string, query: string) =>
  actor.includes(query) || actorDisplayName(actor, false).includes(query);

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
  "invalidKey",
  "sendTargetAbsent",
  "listRepair",
  "holdForgotten",
  "slowWork",
  "turnStorm",
  "endedWithWork",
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

export const isCountedIssue = (event: TraceViewEvent<AnyDefinition, boolean, boolean>) =>
  isIssueEvent(event) &&
  event.kind !== "denied" &&
  !(event.kind === "ended" && event.channel === "unknown") &&
  !(event.kind === "request" && event.status !== "answered");

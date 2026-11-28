import { Option, Predicate } from "effect";
import type { AnyDefinition } from "../definition.ts";
import type { TraceViewEvent } from "./trace-event-types.ts";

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

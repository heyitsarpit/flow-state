import { Option } from "effect";
import type { Values } from "./compiled.ts";
import type { At } from "./lane-adopt.ts";
import type { AttemptFacts } from "./ledger.ts";
import { subjectKeyOf } from "./instances.ts";
import { type AttemptId, type Head, type IncarnationId, OwnedBy, sentBefore } from "./world.ts";

/**
 * What a write's row says of its attempt: its retry count, whether it may have applied, and its
 * progress.
 */
export const attemptedOf = (head: Head) =>
  Option.some({
    retryCount: head.retryCount,
    mayHaveApplied: sentBefore(head),
    progress: head.progress,
  });

/**
 * A write's row: owed to the identity and heard by its owner's subject, whatever is at its lane.
 */
export const oweOf = (
  at: At,
  attempt: Option.Option<AttemptId>,
  input: Values,
  owner: OwnedBy,
  attempted: Option.Option<AttemptFacts> = Option.none(),
) => ({
  actor: at.actor,
  life: Option.none<IncarnationId>(),
  operation: at.operation,
  attempt,
  attempted,
  input: Option.some(input),
  scope: subjectKeyOf(owner),
});

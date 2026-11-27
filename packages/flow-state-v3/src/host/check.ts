import { Data, Option, Predicate, Result } from "effect";
import { admitted, lift } from "../core/intake.ts";
import type { Compiled, Values } from "../core/compiled.ts";
import { type Instances, ROOT } from "../core/instances.ts";
import { runTurn } from "../core/walk.ts";
import { NO_ASKS, type TurnInput, TurnResult } from "../core/walk-types.ts";
import type { ActivationId } from "../core/world.ts";
import type { AnyDefinition } from "../definition.ts";
import type { EventOf } from "../derive.ts";
import { entry } from "../entry.ts";
import { flowError, flowErrorOf, raise } from "../error.ts";
import type { Snapshot } from "./snapshot-types.ts";

/**
 * Internal snapshot state kept beside each snapshot for guard evaluation in {@link check}.
 */
export type SnapshotBacking = {
  readonly compiled: Compiled;
  readonly state: string;
  readonly activations: ReadonlyArray<ActivationId>;
  readonly history: ReadonlyMap<string, string>;
  readonly memory: Values;
  readonly context: Values;
  readonly instances: Instances;
  readonly lane: TurnInput["lane"];
  readonly owns: TurnInput["owns"];
};

const backings = new WeakMap<Snapshot, SnapshotBacking>();

/**
 * Associates a guard-evaluation backing with `snapshot` when available.
 */
export const backed = <T extends Snapshot>(
  snapshot: T,
  backing: Option.Option<SnapshotBacking>,
) => {
  if (Option.isSome(backing)) backings.set(snapshot, backing.value);

  return snapshot;
};

/**
 * Shares a snapshot's backing with a derived checkpoint wrapper that spreads its properties.
 */
export const shareSnapshotBacking = <T extends Snapshot>(source: Snapshot, target: T) => {
  const backing = backings.get(source);

  if (backing !== undefined) backings.set(target, backing);

  return target;
};

/**
 * What {@link check} returns: `Allowed` when the event would select and accept a transition,
 * `Denied` with every declined alternative's code and context, or `Unhandled` when no handler
 * applies.
 */
export type GuardOutcome = Data.TaggedEnum<{
  Allowed: {};
  Denied: {
    // FLOW_STATE_ALLOW_UNKNOWN: guard refusal context payload varies per machine denial
    reasons: ReadonlyArray<{ readonly code: string; readonly context: unknown }>;
  };
  Unhandled: {};
}>;

/**
 * Constructors and matchers for {@link GuardOutcome}.
 */
export const GuardOutcome = Data.taggedEnum<GuardOutcome>();

/**
 * Evaluates a public event's guards against a snapshot without mutating state or running a turn.
 */
// FLOW_STATE_ALLOW_UNKNOWN: external event value is decoded against Compiled at entry.
export const check: <D extends AnyDefinition, M extends "inside" | "outside" = "inside">(
  snapshot: Snapshot<D, M>,
  event: EventOf<D>,
) => GuardOutcome = entry("check", (snapshot: Snapshot, event: unknown) => {
  const backing = backings.get(snapshot);

  if (backing === undefined)
    return raise(
      flowError([
        {
          code: "InvalidUsage",
          path: ["check"],
          details: { reason: "Arguments", name: "snapshot" },
        },
      ]),
    );

  const lifted = lift(event, ["check"]);

  if (Result.isFailure(lifted))
    return raise(flowErrorOf([lifted.failure.finding], lifted.failure.thrown));

  const safe = lifted.success.value;

  if (
    lifted.success.cycles.length > 0 ||
    !Predicate.isReadonlyObject(safe) ||
    !Predicate.hasProperty(safe, "_tag") ||
    !Predicate.isString(safe._tag)
  )
    return raise(
      flowError([
        {
          code: "InvalidEvent",
          path: ["check"],
          details: { reason: "NotPublic", name: "", other: backing.compiled.id },
        },
      ]),
    );

  const tag = safe._tag;
  const { _tag: _, ...rest } = safe;
  const compiledEvent = backing.compiled.events.get(tag);

  if (compiledEvent === undefined || !compiledEvent.public)
    return raise(
      flowError([
        {
          code: "InvalidEvent",
          path: [backing.compiled.id, tag],
          details: { reason: "NotPublic", name: tag, other: backing.compiled.id },
        },
      ]),
    );

  const decoded = admitted(compiledEvent.walk, compiledEvent.names, rest);

  if (Option.isNone(decoded))
    return raise(
      flowError([
        {
          code: "InvalidEvent",
          path: [backing.compiled.id, tag],
          details: { reason: "PayloadRefused", name: tag, other: backing.compiled.id },
        },
      ]),
    );

  return TurnResult.$match(
    runTurn({
      compiled: backing.compiled,
      state: backing.state,
      activations: backing.activations,
      history: backing.history,
      memory: backing.memory,
      context: backing.context,
      props: snapshot.props,
      asks: NO_ASKS,
      instances: backing.instances,
      at: ROOT,
      tag,
      payload: decoded.value,
      late: false,
      unrepeatable: false,
      from: backing.activations.length,
      now: 0,
      lane: backing.lane,
      owns: backing.owns,
      step: () => Option.none(),
    }),
    {
      Accepted: () => GuardOutcome.Allowed(),
      Denied: ({ denials }) => GuardOutcome.Denied({ reasons: denials }),
      Unhandled: () => GuardOutcome.Unhandled(),
      Refused: ({ code, slot }) =>
        code === "GuardDefect"
          ? raise(
              flowError([
                {
                  code: "GuardDefect",
                  path: [backing.compiled.id, tag],
                  details: { refused: "GuardDefect", slot },
                },
              ]),
            )
          : GuardOutcome.Denied({ reasons: [{ code, context: { slot } }] }),
    },
  );
});

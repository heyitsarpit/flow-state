import { Data, Option, Predicate, Result, Schema } from "effect";
import { admitted, lift } from "../core/intake.ts";
import type { Compiled, Values } from "../core/compiled.ts";
import { type Instances, ROOT } from "../core/instances.ts";
import type { ReadRow as CoreReadRow } from "../core/rows.ts";
import { runTurn } from "../core/walk.ts";
import { NO_ASKS, type TurnInput, TurnResult } from "../core/walk-types.ts";
import type { ActivationId } from "../core/world.ts";
import type { AnyDefinition } from "../definition.ts";
import type { EventOf } from "../derive.ts";
import { type Callable, door, entry } from "../entry.ts";
import { flowError, flowErrorOf, invalid, raise } from "../error.ts";
import { frozen } from "../made.ts";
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

const RawGuardOutcome = Data.taggedEnum<GuardOutcome>();

// FLOW_STATE_ALLOW_UNKNOWN: external record fields checked once across Data.taggedEnum public entry doors.
type RawArg = unknown;

// FLOW_STATE_ALLOW_UNKNOWN: external record keys decoded cleanly at TaggedEnum constructor doors.
const UnknownRecord = Schema.Record(Schema.String, Schema.Unknown);

const decodeRecord = (value: RawArg) => Schema.decodeUnknownResult(UnknownRecord)(value);

const isPlainArg = (value: RawArg) =>
  Predicate.isObject(value) && !Array.isArray(value) && !Predicate.isFunction(value);

const caseDoor = <F extends Callable>(name: string, tag: string) =>
  door<F>(
    name,
    // FLOW_STATE_ALLOW_UNKNOWN: untrusted constructor argument verified before spreading.
    (args: unknown) => {
      if (!isPlainArg(args))
        return raise(flowError([invalid([name], "WrongKind", { about: "configuration" })]));

      const record = decodeRecord(args);

      if (Result.isFailure(record))
        return raise(flowError([invalid([name], "WrongKind", { about: "configuration" })]));

      // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- safe wrapper around Data.taggedEnum case objects
      return { ...record.success, _tag: tag };
    },
  );

const isDoor = <F extends Callable>(name: string) =>
  door<F>(
    name,
    // FLOW_STATE_ALLOW_UNKNOWN: tag name validated before returning Predicate.isTagged guard.
    (tag: unknown) => {
      if (!Predicate.isString(tag))
        return raise(flowError([invalid([name], "WrongKind", { about: "configuration" })]));

      const checkTag = Predicate.isTagged(tag);

      return entry(`${name}()`, (value: unknown) => checkTag(value));
    },
  );

const decodeCases = (name: string, rawCases: RawArg) => {
  if (!isPlainArg(rawCases))
    return raise(flowError([invalid([name], "WrongKind", { about: "configuration" })]));

  const lifted = lift(rawCases, [name]);

  if (Result.isFailure(lifted))
    return raise(flowErrorOf([lifted.failure.finding], lifted.failure.thrown));

  const record = decodeRecord(lifted.success.value);

  if (Result.isFailure(record) || lifted.success.cycles.length > 0)
    return raise(flowError([invalid([name], "WrongKind", { about: "configuration" })]));

  return record.success;
};

const isCaseFn = (value: RawArg): value is (v: RawArg) => RawArg => Predicate.isFunction(value);

const runMatch = (name: string, value: RawArg, cases: Readonly<Record<string, RawArg>>) => {
  if (!isPlainArg(value))
    return raise(flowError([invalid([name], "WrongKind", { about: "configuration" })]));

  const lifted = lift(value, [name]);

  if (Result.isFailure(lifted))
    return raise(flowErrorOf([lifted.failure.finding], lifted.failure.thrown));

  const valRecord = decodeRecord(lifted.success.value);

  if (Result.isFailure(valRecord) || lifted.success.cycles.length > 0)
    return raise(flowError([invalid([name], "WrongKind", { about: "configuration" })]));

  const tag = valRecord.success["_tag"];

  if (!Predicate.isString(tag))
    return raise(flowError([invalid([name], "WrongKind", { about: "configuration" })]));

  const handler = cases[tag];

  if (!isCaseFn(handler))
    return raise(flowError([invalid([name], "WrongKind", { about: "configuration" })]));

  return handler(value);
};

const matchDoor = <F extends Callable>(name: string) =>
  door<F>(
    name,
    // FLOW_STATE_ALLOW_UNKNOWN: overloaded match(cases)(value) or match(value, cases) verified once.
    (first: unknown, ...rest: ReadonlyArray<unknown>) => {
      if (rest.length === 0 || rest[0] === undefined) {
        const cases = decodeCases(name, first);

        // FLOW_STATE_ALLOW_UNKNOWN: matched value validated cleanly inside returned entry.
        return entry(`${name}()`, (value: unknown) => runMatch(name, value, cases));
      }

      return runMatch(name, first, decodeCases(name, rest[0]));
    },
  );

/**
 * Constructors and matchers for {@link GuardOutcome}.
 */
export const GuardOutcome: typeof RawGuardOutcome = frozen({
  Allowed: door<(typeof RawGuardOutcome)["Allowed"]>("GuardOutcome.Allowed", () =>
    RawGuardOutcome.Allowed(),
  ),
  Denied: caseDoor<(typeof RawGuardOutcome)["Denied"]>("GuardOutcome.Denied", "Denied"),
  Unhandled: door<(typeof RawGuardOutcome)["Unhandled"]>("GuardOutcome.Unhandled", () =>
    RawGuardOutcome.Unhandled(),
  ),
  $is: isDoor<(typeof RawGuardOutcome)["$is"]>("GuardOutcome.$is"),
  $match: matchDoor<(typeof RawGuardOutcome)["$match"]>("GuardOutcome.$match"),
});

/**
 * A read's row as a snapshot shows it: `Pending`, `Ready`, `Refreshing`, `Failure`, `Defect`, or
 * `Interrupted`.
 */
// FLOW_STATE_ALLOW_UNKNOWN: default unparameterized ReadRow data and error hold the contract's own types.
export type ReadRow<D = unknown, E = unknown, K = Values> = CoreReadRow<D, E, K>;

/**
 * Constructors and matchers for {@link ReadRow}.
 */
export const ReadRow: typeof CoreReadRow = frozen({
  Pending: caseDoor<(typeof CoreReadRow)["Pending"]>("ReadRow.Pending", "Pending"),
  Ready: caseDoor<(typeof CoreReadRow)["Ready"]>("ReadRow.Ready", "Ready"),
  Refreshing: caseDoor<(typeof CoreReadRow)["Refreshing"]>("ReadRow.Refreshing", "Refreshing"),
  Failure: caseDoor<(typeof CoreReadRow)["Failure"]>("ReadRow.Failure", "Failure"),
  Defect: caseDoor<(typeof CoreReadRow)["Defect"]>("ReadRow.Defect", "Defect"),
  Interrupted: caseDoor<(typeof CoreReadRow)["Interrupted"]>("ReadRow.Interrupted", "Interrupted"),
  $is: isDoor<(typeof CoreReadRow)["$is"]>("ReadRow.$is"),
  $match: matchDoor<(typeof CoreReadRow)["$match"]>("ReadRow.$match"),
});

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

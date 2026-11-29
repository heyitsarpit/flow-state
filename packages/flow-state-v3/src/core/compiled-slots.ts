import { Data, type Effect, Option, Predicate, Result, type Schema, type Stream } from "effect";
import type { Walker } from "./boundary.ts";

/**
 * The key under which a value Flow made keeps what the core calls, off its public face: a
 * registered symbol, so a second loaded copy of Flow reads the first copy's values.
 */
export const InternalsId: unique symbol = Symbol.for("flow-state/Internals");

/**
 * A user closure named by its place in the definition (`operations.pay.failure.CardDeclined`), so
 * tools read the name and only the runtime calls the function.
 */
export type Slot<F> = { readonly slot: string; readonly run: F };

/**
 * Calls a slot's closure, the one boundary a user callback crosses: what it returns, or its slot's
 * name when it throws.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a slot's closure takes and returns the application's own values.
export const callSlot = <A extends ReadonlyArray<unknown>, R>(
  slot: Slot<(...args: A) => R>,
  ...args: A
) => Result.try({ try: () => slot.run(...args), catch: () => slot.slot });

/**
 * A memory or payload value as the core holds it: a decoded record of the definition's fields.
 */
// FLOW_STATE_ALLOW_UNKNOWN: field values are the application's, typed only at the definition; the core passes them through.
export type Values = Readonly<Record<string, unknown>>;

/**
 * A guard's refusal: a literal code (`deny`).
 */
export type Denial = { readonly _tag: "Flow/Denial"; readonly code: string };

/**
 * What one guard element reads: the pre-turn state, memory, context and event.
 */
export type GuardInput = {
  readonly state: string;
  readonly memory: Values;
  readonly context: Values;
  readonly event: Values;
};

/**
 * One element of a guard array.
 */
export type Guard = Data.TaggedEnum<{
  InState: { state: string };
  Check: { check: Slot<(input: GuardInput) => true | Denial> };
  // A key-less idle, which only an untyped caller writes, is refused for a keyed operation.
  Idle: { operation: string; key: Option.Option<Slot<(input: GuardInput) => Values>> };
  Retryable: {
    operation: string;
    key: Option.Option<Slot<(input: GuardInput) => Values>>;
    times: number;
  };
  // A fragment's guard port, answered by its host's filling on the payload it maps.
  Port: { port: string; payload: Payload };
}>;

/**
 * Constructors and matchers for {@link Guard}.
 */
export const Guard = Data.taggedEnum<Guard>();

/**
 * What an action's select reads: the turn's after memory and its event.
 */
export type SelectInput = { readonly memory: Values; readonly event: Values };

/**
 * One action of an alternative, in written order: a lane member, a lookup, or a send of a public
 * event to another actor, whose ref and event are computed when the turn runs.
 */
export type Action = Data.TaggedEnum<{
  // `optimistic`: the commit's values on reads, from the starting turn's after memory and event.
  Commit: {
    operation: string;
    select: Slot<(input: SelectInput) => Values>;
    optimistic: Option.Option<Slot<(input: SelectInput) => ReadonlyArray<ReadWrite>>>;
  };
  Retry: {
    operation: string;
    key: Option.Option<Slot<(input: SelectInput) => Values>>;
  };
  // `onDispose`: whether a cancel listed in `whenAbandoned` applies at the actor's disposal;
  // `attempt`: the handle select naming the one Attempt a keyed cancel may act on.
  Cancel: {
    operation: string;
    key: Option.Option<Slot<(input: SelectInput) => Values>>;
    onDispose: boolean;
    // FLOW_STATE_ALLOW_UNKNOWN: a handle is the application's Attempt value or null, read when the turn runs.
    attempt: Option.Option<Slot<(input: SelectInput) => unknown>>;
  };
  Lookup: { operation: string; select: Slot<(input: SelectInput) => Values> };
  // A read or stream operation asked again (optionally for one key), or partial-key cache edits.
  Refetch: {
    operation: string;
    key: Option.Option<Slot<(input: SelectInput) => Values>>;
  };
  // Explicitly sets or rewinds a positioned `"every"` stream's persisted cursor bookmark.
  Bookmark: {
    operation: string;
    select: Slot<(input: SelectInput) => Values>;
  };
  Invalidate: { operation: string; key: Slot<(input: SelectInput) => Values> };
  Clear: { operation: string; key: Slot<(input: SelectInput) => Values> };
  // FLOW_STATE_ALLOW_UNKNOWN: a send's ref and event are the application's, checked when the turn resolves them.
  Send: { to: Slot<(input: SelectInput) => unknown>; event: Slot<(input: SelectInput) => unknown> };
}>;

/**
 * Constructors and matchers for {@link Action}.
 */
export const Action = Data.taggedEnum<Action>();

/**
 * What an `updateMemory` reads: the pre-turn memory and context, the event and the turn's time.
 */
export type UpdateInput = {
  readonly memory: Values;
  readonly context: Values;
  readonly event: Values;
  readonly now: number;
};

/**
 * Where an alternative goes: a state (a compound enters its default leaf), or a compound's history
 * (its last active child, through that child's defaults, else its default leaf).
 */
export type Target = Data.TaggedEnum<{
  State: { path: string };
  History: { path: string };
}>;

/**
 * Constructors and matchers for {@link Target}.
 */
export const Target = Data.taggedEnum<Target>();

/**
 * What a payload mapper reads: the before view's memory and the part's event.
 */
export type PayloadInput = {
  readonly memory: Values;
  readonly props: Values;
  readonly event: Values;
  readonly payload: Values;
};

/**
 * A payload a part hands on: constant, or mapped from the part's before view.
 */
export type Payload = Option.Option<Slot<(input: PayloadInput) => Values>>;

/**
 * An event a part raises into one of its scope's slots: the slot, the event and its payload.
 */
export type Raise = { readonly slot: string; readonly event: string; readonly payload: Payload };

/**
 * A callback a part notifies its host of, by the fragment's callback port, with its payload.
 */
export type Notify = { readonly callback: string; readonly payload: Payload };

/**
 * A subroutine's exit a part takes, with its payload: the host's exit filling runs, and the
 * subroutine ends by its exit.
 */
export type ExitTo = { readonly exit: string; readonly payload: Payload };

/**
 * An emit a part tells its actor's listeners, by its declared name, with its payload.
 */
export type EmitPort = { readonly name: string; readonly payload: Payload };

/**
 * One alternative of a handler: its place, its target, its guards, its memory patch, its actions,
 * the emits it tells, and, with fragments, the events it raises into its slots in written order,
 * the callbacks it notifies, and the exit it takes.
 */
export type Alternative = {
  readonly at: string;
  readonly target: Option.Option<Target>;
  readonly guards: ReadonlyArray<Guard>;
  readonly update: Option.Option<Slot<(input: UpdateInput) => Values>>;
  readonly actions: ReadonlyArray<Action>;
  readonly raises: ReadonlyArray<Raise>;
  readonly notifies: ReadonlyArray<Notify>;
  readonly emits: ReadonlyArray<EmitPort>;
  readonly exit: Option.Option<ExitTo>;
};

/**
 * One level's handlers: each event's alternatives in selection order.
 */
export type Level = ReadonlyMap<string, ReadonlyArray<Alternative>>;

/**
 * One change of a read's entry, as `resource.set` or `resource.update` names it: the read's
 * contract, its key's canonical text (or, when the key has no valid form, the first key field that
 * has none), the update of its current value, and whether it replaces the data (`set`), so it
 * needs no current value to apply.
 */
export type ReadWrite = {
  readonly contract: string;
  readonly key: Values;
  readonly keyText: Result.Result<string, string>;
  // FLOW_STATE_ALLOW_UNKNOWN: an update takes and returns the read's own value, typed at `write`.
  readonly update: (current: unknown) => unknown;
  readonly replaces: boolean;
};

/**
 * Whether a callback's value is a list of read changes; anything else is a defect of the callback.
 */
// RETURN_TYPE: a type guard states the type it narrows to.
export const isReadWrites = (value: Values[string]): value is ReadonlyArray<ReadWrite> =>
  Array.isArray(value) &&
  value.every(
    (w) =>
      Predicate.hasProperty(w, "contract") &&
      Predicate.hasProperty(w, "key") &&
      Predicate.hasProperty(w, "keyText") &&
      Result.isResult(w.keyText) &&
      Predicate.hasProperty(w, "update") &&
      Predicate.isFunction(w.update),
  );

/**
 * A write's success writes: the read changes its answer and input name, run once on success.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a contract's value is typed at the contract; the runtime only runs it.
export type Writes = (success: {
  readonly value: unknown;
  readonly input: Values;
}) => ReadonlyArray<ReadWrite>;

/**
 * A lookup's function, run by the host with its input alone: a read has no Attempt.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a contract's value, error and services are typed at the contract; the runtime only runs it.
export type Lookup = (input: Values) => Effect.Effect<unknown, unknown, unknown>;

/**
 * A stream contract's subscribe handler, invoked by the host driver with decoded input, cursor,
 * and open attempt count.
 */
// FLOW_STATE_ALLOW_UNKNOWN: stream items, errors and services are typed at the contract; the host runs it.
export type StreamSubscribe = (
  input: Values,
  cursor: {
    // FLOW_STATE_ALLOW_UNKNOWN: cursor position value matches contract position schema.
    readonly from: unknown;
    readonly attempt: number;
  },
) => Stream.Stream<unknown, unknown, unknown>;

/**
 * A stream contract's catch-up handler, invoked by the host driver during cursor repair.
 */
// FLOW_STATE_ALLOW_UNKNOWN: catch-up items, errors and services are typed at the contract; the host runs it.
export type StreamCatchUp = (
  input: Values,
  cursor: {
    // FLOW_STATE_ALLOW_UNKNOWN: cursor position value matches contract position schema.
    readonly from: unknown;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- catchUp cursor protocol passes string | undefined matching Effect Stream API
    readonly next: string | undefined;
  },
) => Effect.Effect<unknown, unknown, unknown>;

/**
 * An operation's walkers: its input's JSON form, and its key's text from a value's key fields
 * (none when they have no encoded form).
 */
export type OperationWalk = {
  readonly input: Walker<Values, Values>;
  readonly keyText: (value: Values) => Option.Option<string>;
};

/**
 * A persisted read's data as its `output` Schema writes it to JSON and reads it back.
 */
export type SavedCodec = {
  // FLOW_STATE_ALLOW_UNKNOWN: a read's data is the lookup's own value; its failure is the Schema's.
  readonly encode: (data: unknown) => Result.Result<Schema.Json, unknown>;
  // FLOW_STATE_ALLOW_UNKNOWN: as above.
  readonly decode: (json: Schema.Json) => Result.Result<unknown, unknown>;
};

/**
 * A write lane's concurrency policy.
 */
export type Concurrency = "reject" | "latest" | "serialize" | "cancel";

/**
 * What a context read takes from its provider's snapshot: a public memory field, whether the
 * provider is at a state or below it, or its state's name.
 */
export type Read =
  | { readonly kind: "memory"; readonly field: string }
  | { readonly kind: "state"; readonly path: string }
  | { readonly kind: "stateName" };

/**
 * A read named as its slot's select receives it.
 */
export type ContextRead = { readonly name: string } & Read;

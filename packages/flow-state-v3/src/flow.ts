import { Data, Effect, Option, Predicate, Result, Schema } from "effect";
import { lift, safeIsSchema } from "./core/intake.ts";
import type { Denial, Read, Values } from "./core/compiled.ts";
import type { Decline, Unknown as CoreUnknown } from "./core/vocabulary.ts";
import { builder, door } from "./entry.ts";
import { type Branded, madeMarker, madeOf, type Container } from "./made.ts";
import { type Finding, invalid } from "./error.ts";
import type { ContextOfTokens } from "./tokens.ts";
import type { Fields } from "./contract.ts";
import type { Placed } from "./fragment-types.ts";

/**
 * A Schema that decodes and encodes with no services, as every Flow field does.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a field Schema may have any type; it is read where the field is used.
export type Plain = Schema.Codec<unknown, unknown>;

/**
 * A field Schema that may be absent: the start of an optional memory key.
 */
export type OptionalField = Plain & { readonly "~type.optionality": "optional" };

/**
 * A memory field with a constant start (`Flow.initial(schema, value)`).
 */
export type Initial<S extends Plain = Plain> = Branded<"initial"> & {
  readonly schema: S;
  readonly value: S["Type"];
};

/**
 * A memory field the creator supplies (`Flow.input`): part of the definition's Input.
 */
export type Input<S extends Plain = Plain> = Branded<"input"> & { readonly schema: S };

/**
 * A memory field seen only by its owner (`Flow.private`): kept in records and Stories, omitted from
 * outside snapshots.
 */
export type Private<F extends Initial | OptionalField = Initial | OptionalField> =
  Branded<"private"> & {
    readonly field: F;
  };

/**
 * What `Flow.private` returns: a memory field's marker, or an event field's own Schema marked
 * sensitive, which exported evidence redacts.
 */
export type PrivateOf<F> = F extends Initial | OptionalField ? Private<F> : F;

// A memory field `Flow.private` takes: an initial marker or an optional key's Schema.
// RETURN_TYPE: a type guard states the type it narrows to.
const isMemoryField = (field: Initial | OptionalField | Plain): field is Initial | OptionalField =>
  Result.isSuccess(madeOf("initial")(field, [])) ||
  (Predicate.hasProperty(field, "~type.optionality") && field["~type.optionality"] === "optional");

/**
 * One memory field: its Schema with the one source it starts from.
 */
export type Field = Initial | Input | Private | OptionalField;

/**
 * An internal event an operation may name as its unknown ending (`Flow.uncertain`).
 */
export type Uncertain<F extends Fields = Fields> = Branded<"uncertain"> & {
  readonly fields: F;
};

/**
 * A subroutine's exit, as its declaration names it (`Flow.exit(fields)`): the payload the host's
 * exit filling hears.
 */
export type Exit<F extends Fields = Fields> = Branded<"exit"> & { readonly fields: F };

/**
 * A fragment's callback port, as its declaration names it (`Flow.callback(fields)`): the payload
 * the host's filling hears; `optional` when the host may leave it unfilled.
 */
export type Callback<F extends Fields = Fields> = Branded<"callback"> & { readonly fields: F };

/**
 * A callback port the host may leave unfilled (`Flow.optional(Flow.callback(fields))`).
 */
export type OptionalCallback<F extends Fields = Fields> = Branded<"optional"> & {
  readonly of: Callback<F>;
};

/**
 * A fragment's guard port, as its declaration names it (`Flow.guard(fields)`): a guard the
 * fragment asks and its host answers, true or a denial, on the payload the fragment maps.
 */
export type GuardPort<F extends Fields = Fields> = Branded<"guardPort"> & { readonly fields: F };

/**
 * A guard port the host may leave unfilled (`Flow.optional(Flow.guard(fields))`): unfilled, it
 * allows.
 */
export type OptionalGuard<F extends Fields = Fields> = Branded<"optional"> & {
  readonly of: GuardPort<F>;
};

/**
 * A state of a states list with what sits on it (`Flow.state(children, { traits })`): its children,
 * none for a leaf, and the traits placed on it.
 */
export type PlacedState<
  C = unknown,
  T extends Readonly<Record<string, Placed>> = Readonly<Record<string, Placed>>,
> = Branded<"placed"> & {
  readonly children: C;
  readonly options: { readonly traits: T };
};

/**
 * A marker refusing or ignoring an ending (`Flow.ignore`).
 */
export type Ignore = Branded<"ignore">;

type IgnoreMarker = Ignore;

/**
 * The entry of a schedule's owner state, as an `armOn` element (`Flow.entry`).
 */
export type Entry = Branded<"entry">;

// The owner of the markers no definition owns: none is ever compared by owner.
const FREE = Symbol("flow-state/free");

// A marker: a made value holding what it was given off its face in internals, owned by no definition.
const marker = <
  K extends
    | "initial"
    | "input"
    | "private"
    | "uncertain"
    | "entry"
    | "exit"
    | "callback"
    | "guardPort"
    | "optional"
    | "placed"
    | "ignore",
  A extends Container,
>(
  kind: K,
  internals: A,
) => madeMarker(kind, FREE, internals);

const entry: Entry = marker("entry", {});

const ignore: Ignore = marker("ignore", {});

// A port the host may leave unfilled: a callback, or a guard, which allows when unfilled.
// RETURN_TYPE: each overload keeps its port's payload and marks it optional.
function optionalOf<F extends Fields>(port: Callback<F>): OptionalCallback<F>;
// RETURN_TYPE: as above.
function optionalOf<F extends Fields>(port: GuardPort<F>): OptionalGuard<F>;
// RETURN_TYPE: the implementation's marker holds either port.
function optionalOf(
  port: Callback | GuardPort,
): Branded<"optional"> & { readonly of: Callback | GuardPort } {
  return marker("optional", { of: port });
}

/**
 * How a token reads its provider: the definition that made it, by identity and by id, the read's
 * Schema and what it reads; kept by the token's identity.
 */
export type Reader = {
  readonly owner: symbol;
  readonly provider: string;
  readonly schema: Plain;
  readonly read: Read;
};

/**
 * How a token Flow made reads its provider; none for any other value.
 */
// FLOW_STATE_ALLOW_UNKNOWN: an authored token, recognised as made.
export const readerOf = (token: unknown) =>
  Option.firstSomeOf(
    (["memory", "stateName", "state"] as const).map((kind) =>
      Option.map(
        Result.getSuccess(madeOf<{ readonly reader: Reader }>(kind)(token, [])),
        (card) => card.internals.reader,
      ),
    ),
  );

type ContextInternals = {
  // FLOW_STATE_ALLOW_UNKNOWN: captured unread by Flow.context; validated when definition reads the slot.
  readonly first: unknown;
  // FLOW_STATE_ALLOW_UNKNOWN: derived slot spec captured unread until definition compiles.
  readonly spec: ReadonlyArray<unknown>;
};

// A slot as written, captured completely unread until its definition reads it.
// FLOW_STATE_ALLOW_UNKNOWN: an authored token or Schema, and a derived slot's spec.
const contextSlot = (first: unknown, ...spec: ReadonlyArray<unknown>) =>
  madeMarker("context", FREE, { first, spec } satisfies ContextInternals);

/**
 * A context slot's spec, as `Flow.context` captured it: its first argument and any derived spec.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a slot as written; its spec is read when its definition reads it.
export const specOf = (slot: unknown) =>
  Result.map(madeOf<ContextInternals>("context")(slot, []), (card) => card.internals);

// A derived slot's reads and select, or undefined for a part its spec lacks or hides.
// FLOW_STATE_ALLOW_UNKNOWN: an authored spec, read by its fields.
const partsOf = (spec: unknown) =>
  Result.getOrElse(
    Result.try(() => ({
      reads: Predicate.hasProperty(spec, "reads") ? spec.reads : undefined,
      select: Predicate.hasProperty(spec, "select") ? spec.select : undefined,
    })),
    () => ({ reads: undefined, select: undefined }),
  );

type SlotFailure = {
  readonly findings: ReadonlyArray<Finding>;
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defect cause captured from context slot reads.
  readonly thrown: Option.Option<unknown>;
};

/**
 * A slot as its definition reads it: its one provider and each read by name (a pass-through's
 * one read is named by its slot), with its select; or the findings that refuse it.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a context slot marker validated here at compile time.
export const slotReadsOf = (name: string, slot: unknown) => {
  const at = ["context", name];
  const card = madeOf<ContextInternals>("context")(slot, at);

  if (Result.isFailure(card))
    return Result.fail<SlotFailure>({ findings: [card.failure], thrown: Option.none() });

  const { first, spec } = card.success.internals;

  if (spec.length === 0) {
    const reader = readerOf(first);

    if (Option.isSome(reader) && !safeIsSchema(reader.value.schema))
      return Result.fail<SlotFailure>({
        findings: [invalid([...at, "schema"], "WrongKind", { about: "contextSchema", name })],
        thrown: Option.none(),
      });

    return Result.mapError(passOf(name, first), (findings) => ({
      findings,
      thrown: Option.none(),
    }));
  }

  if (!safeIsSchema(first))
    return Result.fail<SlotFailure>({
      findings: [invalid([...at, "schema"], "WrongKind", { about: "contextSchema", name })],
      thrown: Option.none(),
    });

  return Result.map(derivedOf(name, spec[0]), (derived) => ({ ...derived, schema: first }));
};

// A pass-through's one read, named by its slot; refused at the slot when it is not a Flow token.
// FLOW_STATE_ALLOW_UNKNOWN: an authored token, recognised by identity.
const passOf = (name: string, token: unknown) => {
  const at = ["context", name];

  return Option.match(readerOf(token), {
    onNone: () => Result.fail([invalid(at, "WrongKind", { about: "contextSchema", name })]),
    onSome: (reader) =>
      Result.succeed({
        provider: reader,
        reads: [{ name, reader }],
        select: (values: Values) => values[name],
        schema: reader.schema,
      }),
  });
};

// A derived slot's reads by name, all of one provider, with its select; refused at each read that
// is not a Flow token or names a second provider, and at a missing select or reads.
// FLOW_STATE_ALLOW_UNKNOWN: an authored spec, read by its fields.
const derivedOf = (name: string, spec: unknown) => {
  const at = ["context", name];
  const lifted = lift(spec, at);

  if (Result.isFailure(lifted))
    return Result.fail<SlotFailure>({
      findings: [lifted.failure.finding],
      thrown: Option.some(lifted.failure.thrown),
    });

  if (lifted.success.cycles.length > 0)
    return Result.fail<SlotFailure>({
      findings: [invalid(at, "WrongKind", { about: "contextReads", name })],
      thrown: Option.none(),
    });

  const parts = partsOf(lifted.success.value);
  const select = parts.select;

  const reads =
    Predicate.isObject(parts.reads) && !Array.isArray(parts.reads)
      ? Object.entries(parts.reads)
      : [];

  const findings: Array<Finding> = [];

  if (!Predicate.isFunction(select))
    findings.push(invalid([...at, "select"], "WrongKind", { about: "contextSelect", name }));

  if (reads.length === 0)
    findings.push(invalid([...at, "reads"], "WrongKind", { about: "contextReads", name }));

  const known = readsOf(at, reads, findings);
  const first = known[0];

  return first === undefined || findings.length > 0 || !isSelect(select)
    ? Result.fail<SlotFailure>({ findings, thrown: Option.none() })
    : Result.succeed({ provider: first.reader, reads: known, select });
};

// Each read of one provider by name, the first read's; a read that is not a Flow token, or names a
// second provider, adds its finding instead.
const readsOf = (
  at: ReadonlyArray<string>,
  // FLOW_STATE_ALLOW_UNKNOWN: authored tokens, recognised by identity.
  reads: ReadonlyArray<readonly [string, unknown]>,
  findings: Array<Finding>,
) => {
  const known: Array<{ readonly name: string; readonly reader: Reader }> = [];

  for (const [key, token] of reads) {
    const reader = readerOf(token);
    const first = known[0];

    if (Option.isNone(reader)) findings.push(notAToken([...at, "reads", key]));
    else if (first !== undefined && reader.value.owner !== first.reader.owner)
      findings.push(secondProvider([...at, "reads", key], reader.value, first.reader));
    else known.push({ name: key, reader: reader.value });
  }

  return known;
};

const notAToken = (at: ReadonlyArray<string>) =>
  invalid(at, "WrongKind", { about: "contextToken" });

const secondProvider = (at: ReadonlyArray<string>, read: Reader, first: Reader) =>
  invalid(at, "TwoProviders", { name: read.provider, other: first.provider });

// FLOW_STATE_ALLOW_UNKNOWN: an authored select, of the signature its slot's declaration types.
type Select = (...args: ReadonlyArray<never>) => unknown;

// FLOW_STATE_ALLOW_UNKNOWN: an authored select, read before it is trusted.
// RETURN_TYPE: a type guard states the callback it narrows to.
const isSelect = (given: unknown): given is Select => Predicate.isFunction(given);

/**
 * The ending of a commit Flow never sent, by why: a tagged union by `_tag` and its Schema.
 *
 * **When to use**
 *
 * Match a `notSent:` ending by its tag, or keep one in memory or saved data.
 */
const NotSent = Schema.TaggedUnion({
  Cancelled: {},
  Restored: {},
  Rejected: {},
  StorageFailure: {},
  Disposed: {},
  NoPersistence: {},
  Unencodable: {},
} satisfies Record<Decline, Schema.Struct.Fields>);

/**
 * Every unknown ending, by reason: a tagged union by `_tag` and its Schema. `Outcome` holds the
 * commit's own `Outcome.unknown` error, `StillUnknown` a definite failure after an unknown send.
 *
 * **When to use**
 *
 * Match an `unknown:` ending by its tag, or keep one in memory or saved data.
 */
const Unknown = Schema.TaggedUnion({
  // FLOW_STATE_ALLOW_UNKNOWN: an Outcome.unknown error payload, typed at the contract.
  Outcome: { error: Schema.Unknown },
  // FLOW_STATE_ALLOW_UNKNOWN: a StillUnknown definite failure payload, typed at the contract.
  StillUnknown: { failure: Schema.Unknown },
  // FLOW_STATE_ALLOW_UNKNOWN: a Defect carries the Effect Cause of whatever the commit threw.
  Defect: { cause: Schema.Cause(Schema.Unknown, Schema.Unknown) },
  Cancelled: {},
  Restored: {},
  Interrupted: {},
  StorageFailure: {},
  Disposed: {},
  Abandoned: {},
} satisfies Record<CoreUnknown["_tag"], Schema.Struct.Fields>);

/**
 * Flow's markers for definitions and schedules.
 *
 * **When to use**
 *
 * - `Flow.initial(schema, value)`: a memory field that starts at a constant.
 * - `Flow.input(schema)`: a memory field the creator supplies; read-only afterwards.
 * - `Flow.private(field)`: a memory field kept from outside snapshots, or an event field redacted
 *   from exported evidence.
 * - `Flow.uncertain(fields)`: an internal event an operation's unknown ending maps to.
 * - `Flow.entry`: in a schedule's `armOn`, arm it on its state's entry too.
 * - `Flow.context(X.M.field)`: a context slot that passes a provider's public memory field
 *   through; `Flow.context(X.S.STATE)` reads whether the provider is in a state, and
 *   `Flow.context(X.state)` its state's name. `Flow.context(Schema, { reads, select })` derives a
 *   value from several reads of one provider, recomputed only when one of them changed.
 *
 * **Gotchas**
 *
 * - Every read of one slot comes from one provider: a type error, and a construction error past
 *   the types. Values from two machines need two slots.
 * - `Flow.initial` takes a constant, never a function: a value other fields determine is derived
 *   where it is read, or taken as an input.
 */
export const Flow = {
  initial: builder(
    "Flow.initial",
    // RETURN_TYPE: the marker's Schema type parameter types the memory field.
    <S extends Plain>(schema: S, value: S["Type"]): Initial<S> =>
      marker("initial", { schema, value }),
  ),
  input: builder(
    "Flow.input",
    // RETURN_TYPE: the marker's Schema type parameter types the memory field.
    <S extends Plain>(schema: S): Input<S> => marker("input", { schema }),
  ),
  private: builder(
    "Flow.private",
    // RETURN_TYPE: a memory field's marker keeps its field's type; an event field stays its Schema.
    <F extends Initial | OptionalField | Plain>(field: F): PrivateOf<F> => {
      if (isMemoryField(field)) {
        // SAFETY: a memory field's marker is the Private of that field.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the conditional result type is restored per branch
        return marker("private", { field }) as PrivateOf<F>;
      }

      // SAFETY: an event field's Schema, annotated, keeps its own type.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the conditional result type is restored per branch
      return field.annotate({ sensitive: true }) as PrivateOf<F>;
    },
  ),
  uncertain: builder(
    "Flow.uncertain",
    // RETURN_TYPE: the marker's fields type the event payload.
    <const F extends Fields>(fields: F): Uncertain<F> => marker("uncertain", { fields }),
  ),
  entry,
  context: door<ContextOfTokens>("Flow.context", contextSlot, "builder"),
  state: builder(
    "Flow.state",
    // RETURN_TYPE: the marker keeps its children's and traits' literal types for the tree.
    <const C, const T extends Readonly<Record<string, Placed>>>(
      children: C,
      options: { readonly traits: T },
    ): PlacedState<C, T> => marker("placed", { children, options }),
  ),
  exit: builder(
    "Flow.exit",
    // RETURN_TYPE: the marker's fields type the exit's payload.
    <const F extends Fields>(fields: F): Exit<F> => marker("exit", { fields }),
  ),
  callback: builder(
    "Flow.callback",
    // RETURN_TYPE: the marker's fields type the callback's payload.
    <const F extends Fields>(fields: F): Callback<F> => marker("callback", { fields }),
  ),
  guard: builder(
    "Flow.guard",
    // RETURN_TYPE: the marker's fields type the guard's payload.
    <const F extends Fields>(fields: F): GuardPort<F> => marker("guardPort", { fields }),
  ),
  optional: builder("Flow.optional", optionalOf),
  ignore,
  NotSent,
  Unknown,
};

/**
 * Types under the {@link Flow} namespace.
 */
// oxlint-disable-next-line typescript/no-namespace -- declaration merging exposes Flow.Unknown and Flow.Ignore types beside the Flow value
export namespace Flow {
  /**
   * The eight ways a write's outcome can be uncertain.
   */
  export type Unknown = CoreUnknown;

  /**
   * The ways a commit ends without being sent.
   */
  export type NotSent = typeof NotSent.Type;

  /**
   * Marker ignoring an ending (`Flow.ignore`).
   */
  export type Ignore = IgnoreMarker;
}

/**
 * A guard's refusal with a literal code.
 *
 * **When to use**
 *
 * Return it from a guard that declines: `memory.ready || deny("NotReady")`.
 */
export const deny = builder(
  "deny",
  // RETURN_TYPE: a denial is plain data, storable in memory.
  (code: string): Denial =>
    // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- Denial's own constructor implementation
    ({ _tag: "Flow/Denial", code }),
);

/**
 * A commit's definite failure, as `Outcome.failure` marks it.
 */
export class OutcomeFailure<E> extends Data.TaggedError("Flow/Failure")<{ readonly error: E }> {}

/**
 * A commit's unknown ending, as `Outcome.unknown` marks it: the write may have happened.
 */
export class OutcomeUnknown<E> extends Data.TaggedError("Flow/Unknown")<{ readonly error: E }> {}

/**
 * How a commit classifies its ending.
 *
 * **When to use**
 *
 * Inside a commit, `Outcome.success(value)` turns an answer into a success, `Outcome.failure(e)`
 * says this send definitely did not do it, and `Outcome.unknown(e)` says it may have happened. A
 * plain error is a failure; a defect is unknown `Defect`.
 */
export const Outcome = {
  success: builder("Outcome.success", <A>(value: A) => Effect.succeed(value)),
  failure: builder("Outcome.failure", <E>(error: E) => Effect.fail(new OutcomeFailure({ error }))),
  unknown: builder("Outcome.unknown", <E>(error: E) => Effect.fail(new OutcomeUnknown({ error }))),
};

/**
 * The reason an error names: its `_tag`, or `Error` for an untagged one.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a commit's error is the application's own value.
export const tagOf = (error: unknown) =>
  Predicate.hasProperty(error, "_tag") && Predicate.isString(error._tag) ? error._tag : "Error";

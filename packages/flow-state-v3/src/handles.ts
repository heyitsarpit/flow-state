import { type Array as Arr, Option, Result, Schema } from "effect";
import {
  Action,
  Guard,
  type GuardInput,
  type PlaceholderInput,
  type PlaceInput,
  type Placement,
  type ReadWrite,
  type SelectInput,
  type Slot,
  type Values,
} from "./core/compiled.ts";
import { intakeWithCause, isPlainCallback, lift, PlainFn } from "./core/intake.ts";
import type { Subject } from "./core/checks.ts";
import type { ActionToken, GuardToken, Operations } from "./definition.ts";
import { type Finding, invalid } from "./error.ts";
import { isStreamRow, isWriteRow } from "./core/rows.ts";
import { builder, entry } from "./entry.ts";
import { made, madeCallable } from "./made.ts";

/**
 * What a member's select or key callback reads: the memory, and its handler's event.
 */
export type SelectArg<M, P = unknown> = { readonly memory: M; readonly event: P };

/**
 * What a send's callbacks read: the turn's memory after its update, and its event.
 */
export type SendArg<M, P> = { readonly memory: M; readonly event: P };

/**
 * What a guard's callback reads: the leaf it runs in, of the definition's leaves `L`, the memory,
 * the event and the context `Cx`, the slots' values as the turn read them.
 */
export type GuardArg<M, P, L extends string = string, Cx = Values> = {
  readonly state: L;
  readonly memory: M;
  readonly event: P;
  readonly context: Cx;
};

/**
 * The one crossing of a typed callback into the erased core: the callback an author wrote, as the
 * Slot Compiled holds at its place `name`.
 *
 * **When to use**
 *
 * For every closure a body, a contract or a context slot hands the core: a select, a guard, a
 * memory update, a schedule's callback, a reaction's when, a commit or a lookup.
 *
 * **Gotchas**
 *
 * - `F` is the erased signature the core calls it with; what justifies it is that the public types
 *   wrote the callback for its place, and the core builds its input with Compiled's own codecs for
 *   that place.
 */
// FLOW_STATE_ALLOW_UNKNOWN: an author's callback, of any signature its place types.
// RETURN_TYPE: the Slot of the erased signature the core calls it with.
export const slot = <F extends (...args: ReadonlyArray<never>) => unknown>(
  name: string,
  // FLOW_STATE_ALLOW_UNKNOWN: an author's callback, of any signature its place types.
  run: (...args: ReadonlyArray<never>) => unknown,
): Slot<F> => ({
  slot: name,
  // SAFETY: a callback written for its place's input; the core passes exactly that input.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the definition's payload and memory types are erased in Compiled and restored by the core
  run: run as F,
});

/**
 * The outcome of validating and building a captured token inside machine or fragment compilation.
 */
export type TokenBuild<A> = Result.Result<
  A,
  {
    readonly findings: Arr.NonEmptyReadonlyArray<Finding>;
    // FLOW_STATE_ALLOW_UNKNOWN: what reading a caller getter or Proxy trap threw, kept whole.
    readonly thrown: Option.Option<unknown>;
  }
>;

/**
 * What an action token keeps for the core: how it compiles at its place in a body.
 */
export type ActionInternals = {
  readonly make: (at: string, path: ReadonlyArray<string | number>) => TokenBuild<Action>;
};

/**
 * What a guard token keeps for the core: how it compiles at its place in a body.
 */
export type GuardInternals = {
  readonly make: (at: string, path: ReadonlyArray<string | number>) => TokenBuild<Guard>;
};

/**
 * What an activity token keeps for the core: how it compiles at its place in a state.
 */
export type ActivityInternals = {
  readonly make: (at: string, path: ReadonlyArray<string | number>) => TokenBuild<Placement>;
};

const RetryableOptions = Schema.Struct({
  times: Schema.Number.check(Schema.isFinite().abort(), Schema.isGreaterThanOrEqualTo(0)),
});

const CancelOptions = Schema.Struct({ onDispose: Schema.Boolean });

const CommitOptionsSchema = Schema.Struct({ optimistic: Schema.optionalKey(PlainFn) });

const SubscribeOptionsSchema = Schema.Struct({
  placeholder: Schema.optionalKey(PlainFn),
  when: Schema.optionalKey(PlainFn),
});

const wrongToken = (path: ReadonlyArray<string | number>, about: Subject) =>
  Result.fail({
    findings: [invalid(path, "WrongKind", { about })] as const,
    thrown: Option.none(),
  });

const intakeToken = <S extends Schema.Constraint>(
  schema: S,
  // FLOW_STATE_ALLOW_UNKNOWN: an untrusted builder argument read here at compile time.
  input: unknown,
  path: ReadonlyArray<string | number>,
  about: "action" | "guard" | "activity",
) =>
  Result.mapError(intakeWithCause(schema, input, path, about), ({ findings, thrown }) => ({
    findings: Option.isSome(thrown) ? findings : ([invalid(path, "WrongKind", { about })] as const),
    thrown,
  }));

/**
 * Checks a builder callback argument captured unread, preserving thrown getter causes.
 */
export const checkCallbackArg = (
  // FLOW_STATE_ALLOW_UNKNOWN: a callback argument captured unread by a builder.
  input: unknown,
  path: ReadonlyArray<string | number>,
  about: Subject,
) => {
  if (isPlainCallback(input)) return Result.succeed(input);

  const lifted = lift(input, path);

  if (Result.isFailure(lifted))
    return Result.fail({
      findings: [lifted.failure.finding] as const,
      thrown: Option.some(lifted.failure.thrown),
    });

  return wrongToken(path, about);
};

// RETURN_TYPE: the ActionToken protocol every member returns.
const member = (owner: symbol, operation: string, make: ActionInternals["make"]): ActionToken =>
  made("action", owner, { operation }, { make } satisfies ActionInternals);

// RETURN_TYPE: the GuardToken protocol every guard returns.
const guard = (owner: symbol, operation: string, make: GuardInternals["make"]): GuardToken =>
  made("guard", owner, { operation }, { make } satisfies GuardInternals);

// A retry or cancel member, keyed or keyless; a cancel kept at the actor's disposal when
// `onDispose` is false.
const keyed =
  (kind: "Retry" | "Cancel", owner: symbol, operation: string, onDispose = true) =>
  (key: Option.Option<(input: SelectArg<Values>) => Values>) =>
    member(owner, operation, (at) => {
      const selected = Option.map(key, (run) =>
        slot<(input: SelectInput) => Values>(`${at}.key`, run),
      );

      return Result.succeed(
        kind === "Retry"
          ? Action.Retry({ operation, key: selected })
          : Action.Cancel({ operation, key: selected, onDispose }),
      );
    });

// A keyless member that is also the builder of its keyed form: one action token, callable. A
// cancel given `{ onDispose: false }` is keyless and kept at the actor's disposal.
const keylessOrKeyed = (kind: "Retry" | "Cancel", owner: symbol, operation: string) => {
  return madeCallable(
    "action",
    owner,
    builder(
      `O.${operation}.${kind === "Retry" ? "retry" : "cancel"}`,
      (key: ((input: SelectArg<Values>) => Values) | { readonly onDispose: false }) =>
        member(owner, operation, (at, path) => {
          if (isPlainCallback(key)) {
            const selected = Option.some(slot<(input: SelectInput) => Values>(`${at}.key`, key));

            return Result.succeed(
              kind === "Retry"
                ? Action.Retry({ operation, key: selected })
                : Action.Cancel({ operation, key: selected, onDispose: true }),
            );
          }

          if (kind === "Cancel")
            return Result.map(intakeToken(CancelOptions, key, path, "action"), ({ value }) =>
              Action.Cancel({ operation, key: Option.none(), onDispose: value.onDispose }),
            );

          const lifted = lift(key, path);

          return Result.isFailure(lifted)
            ? Result.fail({
                findings: [lifted.failure.finding] as const,
                thrown: Option.some(lifted.failure.thrown),
              })
            : wrongToken(path, "action");
        }),
    ),
    { operation },
    {
      make: () =>
        Result.succeed(
          kind === "Retry"
            ? Action.Retry({ operation, key: Option.none() })
            : Action.Cancel({ operation, key: Option.none(), onDispose: true }),
        ),
    } satisfies ActionInternals,
  );
};

export const writeHandle = (
  operation: string,
  keyText: (value: Values) => Option.Option<string>,
  owner: symbol,
) => ({
  commit: builder(
    `O.${operation}.commit`,
    (
      select: (input: SelectArg<Values>) => Values,
      ...rest: ReadonlyArray<{
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: `optimistic` is the commit's one option, and an omitted one applies nothing
        readonly optimistic?: (input: SelectArg<Values>) => ReadonlyArray<ReadWrite>;
      }>
    ) =>
      member(owner, operation, (at, path) => {
        const checkedSelect = checkCallbackArg(select, path, "action");

        if (Result.isFailure(checkedSelect)) return Result.fail(checkedSelect.failure);

        const options = rest[0];

        if (rest.length === 0 || options === undefined)
          return Result.succeed(
            Action.Commit({
              operation,
              select: slot<(input: SelectInput) => Values>(`${at}.select`, checkedSelect.success),
              optimistic: Option.none(),
            }),
          );

        return Result.map(intakeToken(CommitOptionsSchema, options, path, "action"), ({ value }) =>
          Action.Commit({
            operation,
            select: slot<(input: SelectInput) => Values>(`${at}.select`, checkedSelect.success),
            optimistic: Option.map(Option.fromUndefinedOr(value.optimistic), (optimistic) =>
              slot<(input: SelectInput) => ReadonlyArray<ReadWrite>>(
                `${at}.optimistic`,
                optimistic,
              ),
            ),
          }),
        );
      }),
  ),
  retry: keylessOrKeyed("Retry", owner, operation),
  cancel: keylessOrKeyed("Cancel", owner, operation),
  idle: builder(
    `O.${operation}.idle`,
    // RETURN_TYPE: the GuardToken protocol every guard returns.
    (select: (input: GuardArg<Values, never>) => Values): GuardToken =>
      guard(owner, operation, (at, path) =>
        Result.map(checkCallbackArg(select, path, "guard"), (fn) =>
          Guard.Idle({
            operation,
            key: slot<(input: GuardInput) => Values>(`${at}.key`, fn),
          }),
        ),
      ),
  ),
  retryable: builder(
    `O.${operation}.retryable`,
    // RETURN_TYPE: the GuardToken protocol every guard returns.
    (
      first: ((input: GuardArg<Values, never>) => Values) | { readonly times: number },
      ...rest: ReadonlyArray<{ readonly times: number }>
    ): GuardToken =>
      guard(owner, operation, (at, path) => {
        if (isPlainCallback(first)) {
          const second = rest.length === 0 ? { times: 0 } : rest[0];

          return Result.map(intakeToken(RetryableOptions, second, path, "guard"), ({ value }) =>
            Guard.Retryable({
              operation,
              key: Option.some(slot<(input: GuardInput) => Values>(`${at}.key`, first)),
              times: value.times,
            }),
          );
        }

        if (rest.length > 0) return wrongToken(path, "guard");

        return Result.map(intakeToken(RetryableOptions, first, path, "guard"), ({ value }) =>
          Guard.Retryable({ operation, key: Option.none(), times: value.times }),
        );
      }),
  ),
  get: entry(`O.${operation}.get`, (operations: Operations, value: Values = {}) =>
    Option.flatMap(Option.fromUndefinedOr(operations.get(operation)), (rows) =>
      Option.flatMap(keyText(value), (text) =>
        Option.filter(Option.fromUndefinedOr(rows.get(text)), isWriteRow),
      ),
    ),
  ),
});

// A member that names the entries of its read's contract by a partial key.
const partialKeyed = (kind: "Invalidate" | "Clear", owner: symbol, operation: string) =>
  builder(
    `O.${operation}.${kind === "Invalidate" ? "invalidate" : "clear"}`,
    (key: (input: SelectArg<Values>) => Values) =>
      member(owner, operation, (at, path) =>
        Result.map(checkCallbackArg(key, path, "action"), (fn) =>
          Action[kind]({ operation, key: slot<(input: SelectInput) => Values>(`${at}.key`, fn) }),
        ),
      ),
  );

const placementToken = (
  owner: symbol,
  operation: string,
  each: boolean,
  select: (input: PlaceInput) => Values | ReadonlyArray<Values>,
  rest: ReadonlyArray<{
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a placement without a placeholder shows nothing while a new key has no data
    readonly placeholder?: (input: PlaceholderInput) => unknown;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a placement without `when` is placed while its state is active
    readonly when?: (input: PlaceInput) => boolean;
  }>,
) =>
  made("activity", owner, { operation }, {
    make: (at, path) => {
      const checkedSelect = checkCallbackArg(select, path, "activity");

      if (Result.isFailure(checkedSelect)) return Result.fail(checkedSelect.failure);

      const options = rest[0];

      if (rest.length === 0 || options === undefined)
        return Result.succeed({
          operation,
          each,
          select: slot<(input: PlaceInput) => Values | ReadonlyArray<Values>>(
            `${at}.select`,
            checkedSelect.success,
          ),
          placeholder: Option.none(),
          when: Option.none(),
        });

      return Result.map(
        intakeToken(SubscribeOptionsSchema, options, path, "activity"),
        ({ value }) => ({
          operation,
          each,
          select: slot<(input: PlaceInput) => Values | ReadonlyArray<Values>>(
            `${at}.select`,
            checkedSelect.success,
          ),
          placeholder: Option.map(Option.fromUndefinedOr(value.placeholder), (placeholder) =>
            slot<(input: PlaceholderInput) => unknown>(`${at}.placeholder`, placeholder),
          ),
          when: Option.map(Option.fromUndefinedOr(value.when), (when) =>
            slot<(input: PlaceInput) => boolean>(`${at}.when`, when),
          ),
        }),
      );
    },
  } satisfies ActivityInternals);

const streamSubscribeOptionsSchema = Schema.Struct({
  when: Schema.optionalKey(Schema.UndefinedOr(PlainFn)),
});

// oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- stream placements may return undefined to stand down
type StreamSelectFn = (input: PlaceInput) => Values | undefined | ReadonlyArray<Values>;

const streamPlacementToken = (
  owner: symbol,
  operation: string,
  each: boolean,
  select: StreamSelectFn,
  rest: ReadonlyArray<{
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- stream placements allow optional when predicate
    readonly when?: (input: PlaceInput) => boolean;
  }>,
) =>
  made("activity", owner, { operation }, {
    make: (at, path) => {
      const checkedSelect = checkCallbackArg(select, path, "activity");

      if (Result.isFailure(checkedSelect)) return Result.fail(checkedSelect.failure);

      const options = rest[0];

      if (rest.length === 0 || options === undefined)
        return Result.succeed({
          operation,
          each,
          select: slot<StreamSelectFn>(`${at}.select`, checkedSelect.success),
          placeholder: Option.none(),
          when: Option.none(),
        });

      return Result.map(
        intakeToken(streamSubscribeOptionsSchema, options, path, "activity"),
        ({ value }) => ({
          operation,
          each,
          select: slot<StreamSelectFn>(`${at}.select`, checkedSelect.success),
          placeholder: Option.none(),
          when: Option.map(Option.fromUndefinedOr(value.when), (when) =>
            slot<(input: PlaceInput) => boolean>(`${at}.when`, when),
          ),
        }),
      );
    },
  } satisfies ActivityInternals);

/**
 * Runtime operation handle (`O.x`) built for a bound stream contract.
 */
export const streamHandle = (
  operation: string,
  keyText: (value: Values) => Option.Option<string>,
  owner: symbol,
  positioned: boolean,
) => {
  const base = {
    subscribe: Object.assign(
      builder(
        `O.${operation}.subscribe`,
        (
          // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- stream placements return undefined to stand down
          select: (input: PlaceInput) => Values | undefined,
          ...rest: ReadonlyArray<{
            // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- stream placements allow optional when predicate
            readonly when?: (input: PlaceInput) => boolean;
          }>
        ) => streamPlacementToken(owner, operation, false, select, rest),
      ),
      {
        each: builder(
          `O.${operation}.subscribe.each`,
          (
            select: (input: PlaceInput) => ReadonlyArray<Values>,
            ...rest: ReadonlyArray<{
              // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- stream placements allow optional when predicate
              readonly when?: (input: PlaceInput) => boolean;
            }>
          ) => streamPlacementToken(owner, operation, true, select, rest),
        ),
      },
    ),
    refetch: madeCallable(
      "action",
      owner,
      builder(`O.${operation}.refetch`, (key: (input: SelectArg<Values>) => Values) =>
        member(owner, operation, (at, path) =>
          Result.map(checkCallbackArg(key, path, "action"), (fn) =>
            Action.Refetch({
              operation,
              key: Option.some(slot<(input: SelectInput) => Values>(`${at}.key`, fn)),
            }),
          ),
        ),
      ),
      { operation },
      {
        make: () => Result.succeed(Action.Refetch({ operation, key: Option.none() })),
      } satisfies ActionInternals,
    ),
    get: entry(`O.${operation}.get`, (operations: Operations, value: Values = {}) =>
      Option.flatMap(Option.fromUndefinedOr(operations.get(operation)), (rows) =>
        Option.flatMap(keyText(value), (text) =>
          Option.filter(Option.fromUndefinedOr(rows.get(text)), isStreamRow),
        ),
      ),
    ),
  };

  return positioned
    ? {
        ...base,
        bookmark: builder(
          `O.${operation}.bookmark`,
          (select: (input: SelectArg<Values>) => Values) =>
            member(owner, operation, (at, path) =>
              Result.map(checkCallbackArg(select, path, "action"), (fn) =>
                Action.Bookmark({
                  operation,
                  select: slot<(input: SelectInput) => Values>(`${at}.select`, fn),
                }),
              ),
            ),
        ),
      }
    : base;
};

export const readHandle = (
  operation: string,
  keyText: (value: Values) => Option.Option<string>,
  owner: symbol,
) => ({
  lookup: builder(`O.${operation}.lookup`, (select: (input: SelectArg<Values>) => Values) =>
    member(owner, operation, (at, path) =>
      Result.map(checkCallbackArg(select, path, "action"), (fn) =>
        Action.Lookup({
          operation,
          select: slot<(input: SelectInput) => Values>(`${at}.select`, fn),
        }),
      ),
    ),
  ),
  cancel: keyed("Cancel", owner, operation)(Option.none()),
  subscribe: Object.assign(
    builder(
      `O.${operation}.subscribe`,
      (
        select: (input: PlaceInput) => Values,
        ...rest: ReadonlyArray<{
          // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a placement without a placeholder shows nothing while a new key has no data
          readonly placeholder?: (input: PlaceholderInput) => unknown;
          // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a placement without `when` is placed while its state is active
          readonly when?: (input: PlaceInput) => boolean;
        }>
      ) => placementToken(owner, operation, false, select, rest),
    ),
    {
      each: builder(
        `O.${operation}.subscribe.each`,
        (
          select: (input: PlaceInput) => ReadonlyArray<Values>,
          ...rest: ReadonlyArray<{
            // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a placement without a placeholder shows nothing while a new key has no data
            readonly placeholder?: (input: PlaceholderInput) => unknown;
            // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a placement without `when` is placed while its state is active
            readonly when?: (input: PlaceInput) => boolean;
          }>
        ) => placementToken(owner, operation, true, select, rest),
      ),
    },
  ),
  refetch: member(owner, operation, () =>
    Result.succeed(Action.Refetch({ operation, key: Option.none() })),
  ),
  invalidate: partialKeyed("Invalidate", owner, operation),
  clear: partialKeyed("Clear", owner, operation),
  get: entry(`O.${operation}.get`, (operations: Operations, value: Values = {}) =>
    Option.flatMap(Option.fromUndefinedOr(operations.get(operation)), (rows) =>
      Option.flatMap(keyText(value), (text) =>
        Option.filter(Option.fromUndefinedOr(rows.get(text)), (row) => !isWriteRow(row)),
      ),
    ),
  ),
});

import { Option, Result, Schema } from "effect";
import { Action, type PlaceInput, type SelectInput, type Values } from "./core/compiled.ts";
import { PlainFn } from "./core/intake.ts";
import type { Operations } from "./definition.ts";
import { isStreamRow } from "./core/rows.ts";
import { builder, entry } from "./entry.ts";
import { made, madeCallable } from "./made.ts";
import {
  type ActionInternals,
  type ActivityInternals,
  type SelectArg,
  checkCallbackArg,
  intakeToken,
  member,
  slot,
} from "./handles.ts";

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

import { Option, Predicate, Result, Schema, Struct } from "effect";
import { type Walker, walkerOf } from "./core/boundary.ts";
import { writeJson } from "./core/codec.ts";
import type { Values } from "./core/compiled.ts";
import type { Fields } from "./contract-types.ts";
import { flowError } from "./error.ts";
import { jsonStructOf } from "./events.ts";

// A key's text from a value's key fields, by its key's walker: its key fields in name order as
// JSON text, the bytes `JSON.stringify` writes, with no call stack; none when they have no encoded
// form.
export const keyTextBy =
  // FLOW_STATE_ALLOW_UNKNOWN: a key's walker, typed by its key fields.
  (key: Walker<unknown, unknown>, fields: ReadonlyArray<string>) => (value: Values) => {
    const picked = Struct.pick(value, fields);

    // A NaN or infinite number names no entry: it equals no key, not even itself.
    return Object.values(picked).some(nonFinite)
      ? Option.none()
      : Result.getSuccess(Result.flatMap(key.encode(picked), writeJson));
  };

// Whether a key field's value holds a NaN or infinite number, at any depth.
// FLOW_STATE_ALLOW_UNKNOWN: a key field's value, read before it is encoded.
const nonFinite = (value: unknown) => {
  const pending = [value];

  for (let next = pending.pop(); next !== undefined || pending.length > 0; next = pending.pop()) {
    if (Predicate.isNumber(next) && !Number.isFinite(next)) return true;

    if (Predicate.isObject(next)) pending.push(...Object.values(next));
  }

  return false;
};

// A key's text from a value's key fields, or the first key field, in name order, that has no
// encoded form: what a change of a read names when its key has none.
const keyResultBy =
  <F extends Fields>(
    fields: F,
    key: ReadonlyArray<keyof F & string>,
    text: (value: Values) => Option.Option<string>,
  ) =>
  (value: Values) =>
    Option.match(text(value), {
      onSome: Result.succeed,
      onNone: () => {
        const sorted = [...key].toSorted();

        const field = sorted.find((name) =>
          Option.isNone(
            keyTextBy(walkerOf(jsonStructOf(Struct.pick(fields, [name]))), [name])(value),
          ),
        );

        return Result.fail(field ?? sorted.join(", "));
      },
    });

/**
 * The refusal of a passive read whose key has no valid form, at the key field that has none.
 */
export const invalidKey = (read: string, field: string) =>
  flowError([
    {
      code: "InvalidKey",
      path: [read, "get", "key", field],
      details: { name: read, other: field },
    },
  ]);

/**
 * The codecs a bound contract carries: its input, its input as JSON, and its key's text (its key
 * fields in name order, as JSON), with the JSON form that text is written from, and that text or
 * the first key field with no encoded form.
 */
export const codecsOf = <F extends Fields>(fields: F, key: ReadonlyArray<keyof F & string>) => {
  const input = Schema.Struct(fields);
  const keyJson = jsonStructOf(Struct.pick(fields, [...key].toSorted()));
  const textOfKey = keyTextBy(walkerOf(keyJson), key);

  return {
    face: {
      input,
      inputJson: jsonStructOf(fields),
      keyText: Schema.fromJsonString(keyJson),
      keyJson,
    },
    textOfKey,
    keyResultOf: keyResultBy(fields, key, textOfKey),
  };
};

import { Option, Predicate, Result, Schema, Struct } from "effect";
import { type Walker, walkerOf } from "./core/boundary.ts";
import { writeJson } from "./core/codec.ts";
import type { Values } from "./core/compiled.ts";
import type { Fields } from "./contract-types.ts";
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

/**
 * The codecs a bound contract carries: its input, its input as JSON, and its key's text (its key
 * fields in name order, as JSON), with the JSON form that text is written from.
 */
export const codecsOf = <F extends Fields>(fields: F, key: ReadonlyArray<keyof F & string>) => {
  const input = Schema.Struct(fields);
  const keyJson = jsonStructOf(Struct.pick(fields, [...key].toSorted()));

  return {
    face: {
      input,
      inputJson: jsonStructOf(fields),
      keyText: Schema.fromJsonString(keyJson),
      keyJson,
    },
    textOfKey: keyTextBy(walkerOf(keyJson), key),
  };
};

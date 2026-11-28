import { Cause, Option, Predicate, Redacted, Result, type SchemaAST } from "effect";
import { writeCanonical } from "../core/codec.ts";
import { hex, hmacSha256 } from "./digest.ts";
import { randomBytes } from "./platform/entropy.ts";
import { isSensitiveAst, propertiesOf } from "./sensitive.ts";

// FLOW_STATE_ALLOW_UNKNOWN: a value on its way out is any input, key, memory or record a run holds.
type Value = unknown;

/**
 * What turns raw values into the digests that leave the process: `digest` keys a value's
 * canonical bytes, `learn` notes each sensitive string under a Schema so `text` replaces it
 * wherever it is quoted, and `value` copies a value with every sensitive part a digest.
 *
 * **Details**
 *
 * A digest is `hmac:` plus 64 lowercase hex characters of HMAC-SHA-256 over the canonical bytes; a
 * value with no canonical form leaves as `unencodable`. A string of one character is never looked
 * for inside other text: it would rewrite every word. `learnAll` notes every string a value holds
 * but those in `keep`: the run's own names (its tabs, machines, states and events), which a
 * request's input may repeat and which are never redacted.
 */
export type Redactor = {
  readonly digest: (value: Value) => string;
  readonly learn: (ast: SchemaAST.AST, value: Value) => void;
  readonly learnAll: (value: Value, keep: ReadonlySet<string>) => void;
  readonly text: (text: string) => string;
  readonly value: (value: Value) => Value;
};

const encoder = new TextEncoder();

const DIGEST = /^hmac:[0-9a-f]{64}$/u;

// The sensitive leaves under a Schema: each value a sensitive node holds, at any depth.
const sensitiveLeaves = (root: SchemaAST.AST, value: Value) => {
  const found: Array<Value> = [];
  const pending: Array<readonly [SchemaAST.AST, Value]> = [[root, value]];

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [ast, held] = next;

    if (isSensitiveAst(ast)) found.push(held);
    else if (Predicate.isObjectOrArray(held)) {
      const properties = propertiesOf(ast);

      for (const [name, type] of properties)
        if (Predicate.hasProperty(held, name)) pending.push([type, held[name]]);
    }
  }

  return found;
};

// The raw text a sensitive leaf stands for, when it is text.
const rawText = (leaf: Value) => {
  const raw = Redacted.isRedacted(leaf) ? Redacted.value(leaf) : leaf;

  return Predicate.isString(raw) ? Option.some(raw) : Option.none<string>();
};

const SPECIAL = /[.*+?^${}()|[\]\\]/gu;

// A pattern finding a text as a whole word.
const wholeWord = (form: string) =>
  new RegExp(`(?<![A-Za-z0-9])${form.replaceAll(SPECIAL, "\\$&")}(?![A-Za-z0-9])`, "gu");

// The text a quoted string takes in JSON, without its quotes.
const quoted = (text: string) => {
  const json = Result.getOrElse(writeCanonical(text), () => `"${text}"`);

  return json.slice(1, -1);
};

/**
 * A redactor over a key: Story runs share one per run, a live Runtime holds its own.
 */
export const makeRedactor = (key: Uint8Array): Redactor => {
  const secrets = new Map<string, string>();

  const digest = (value: Value) => {
    const raw = Redacted.isRedacted(value) ? Redacted.value(value) : value;

    return Result.match(writeCanonical(raw, "zero"), {
      onFailure: () => "unencodable",
      onSuccess: (canonical) => `hmac:${hex(hmacSha256(key, encoder.encode(canonical)))}`,
    });
  };

  const note = (text: string) => {
    if (text.length > 1 && !DIGEST.test(text) && !secrets.has(text))
      secrets.set(text, digest(text));
  };

  // A secret is found as a whole word: never inside a longer run of letters and digits.
  const text = (written: string) => {
    let out = written;

    for (const [secret, digested] of [...secrets].toSorted(([a], [b]) => b.length - a.length))
      for (const form of new Set([secret, quoted(secret)]))
        if (out.includes(form)) out = out.replace(wholeWord(form), digested);

    return out;
  };

  const learnRedacted = (root: Value) => {
    const seen = new Set<Value>();
    const pending = [root];

    for (let next = pending.pop(); next !== undefined; next = pending.pop())
      if (Redacted.isRedacted(next)) Option.map(rawText(next), note);
      else if (Predicate.isObjectOrArray(next) && !seen.has(next) && !Predicate.isFunction(next)) {
        seen.add(next);
        pending.push(...childrenOf(next));
      }
  };

  return {
    digest,
    text,
    learn: (ast, value) => {
      for (const leaf of sensitiveLeaves(ast, value)) Option.map(rawText(leaf), note);
    },
    learnAll: (value, keep) => {
      const seen = new Set<Value>();
      const pending = [value];

      for (let next = pending.pop(); next !== undefined; next = pending.pop())
        if (Predicate.isString(next)) {
          if (!keep.has(next)) note(next);
        }
        else if (Predicate.isObjectOrArray(next) && !seen.has(next) && !Predicate.isFunction(next)) {
          seen.add(next);
          pending.push(...childrenOf(next));
        }
    },
    value: (value) => {
      learnRedacted(value);

      return copied(value, { digest, text });
    },
  };
};

// The values an object holds, its Map keys and Option value included.
const childrenOf = (value: object): ReadonlyArray<Value> => {
  if (Option.isOption(value)) return Option.toArray(value);

  if (value instanceof Map) return [...value].flat();

  if (value instanceof Set || Array.isArray(value)) return [...value];

  return Object.values(value);
};

type Ways = { readonly digest: (value: Value) => string; readonly text: (text: string) => string };

// An object whose fields a copy rebuilds: an array, a plain object, or an instance with fields of
// its own (an event token, a tagged value), rebuilt over its own prototype; one with no field of
// its own (a Date, a typed buffer) is kept as it is.
const isPlain = (value: Value) =>
  Array.isArray(value) ||
  (Predicate.isObject(value) &&
    !Predicate.isFunction(value) &&
    ([Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Object.keys(value).length > 0));

// One value with each sensitive part digested and each learned secret replaced in its text,
// rebuilt with its own stack, so a value of any depth is copied.
const copied = (root: Value, ways: Ways) => {
  const done = new Map<Value, Value>();

  const pending: Array<{ readonly value: Value; readonly entered: boolean }> = [
    { value: root, entered: false },
  ];

  const leaf = (value: Value) => {
    if (Predicate.isString(value)) return Option.some<Value>(ways.text(value));

    if (Redacted.isRedacted(value)) return Option.some<Value>(ways.digest(value));

    if (value instanceof Error)
      return Option.some<Value>({ name: value.name, message: ways.text(value.message) });

    if (Cause.isCause(value)) return Option.some<Value>("[cause]");

    const container =
      Option.isOption(value) || value instanceof Map || value instanceof Set || isPlain(value);

    return container ? Option.none<Value>() : Option.some(value);
  };

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { value, entered } = next;

    if (!done.has(value)) {
      const shown = leaf(value);

      if (Option.isSome(shown)) done.set(value, shown.value);
      else if (!entered) {
        done.set(value, value);
        pending.push({ value, entered: true });
        pending.push(
          ...childrenOf(Predicate.isObjectOrArray(value) ? value : {}).map((child) => ({
            value: child,
            entered: false,
          })),
        );
      }
    } else if (entered)
      done.set(
        value,
        rebuilt(value, (child) => done.get(child) ?? child, ways),
      );
  }

  return done.get(root) ?? root;
};

// A container rebuilt from its children's copies.
const rebuilt = (value: Value, copy: (child: Value) => Value, ways: Ways) => {
  if (Option.isOption(value)) return Option.map(value, copy);

  if (value instanceof Map)
    return new Map(
      [...value].map(([k, v]) => [Predicate.isString(k) ? ways.text(k) : copy(k), copy(v)]),
    );

  if (value instanceof Set) return new Set([...value].map(copy));

  if (Array.isArray(value)) return value.map(copy);

  const fields = Object.fromEntries(
    Object.entries(Predicate.isObject(value) ? value : {}).map(([k, v]) => [ways.text(k), copy(v)]),
  );

  const prototype: object | null = Object.getPrototypeOf(value);

  return prototype === Object.prototype ? fields : Object.assign(Object.create(prototype), fields);
};

/**
 * The key Story runs digest with when the project gives none: drawn once per process, so digests
 * repeat within it and never across processes.
 */
export const processKey = randomBytes(32);

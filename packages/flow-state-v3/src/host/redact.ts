import { Cause, Option, Predicate, Redacted, Result, SchemaAST } from "effect";
import { writeCanonical } from "../core/codec.ts";
import { hmacSha256 } from "./digest.ts";
import { Hex } from "effect/encoding";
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
  readonly value: <A>(value: A) => A;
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
    else pending.push(...inner(ast, held));
  }

  return found;
};

// The pairs of Schema and value under one: a struct's fields, a record's entries, a list's items,
// and every member of a union (a value read through each, at worst noting too much).
// RETURN_TYPE: the pairs the walk's stack holds, each branch's literal tuples widened alike.
const inner = (ast: SchemaAST.AST, held: Value): ReadonlyArray<readonly [SchemaAST.AST, Value]> => {
  if (SchemaAST.isUnion(ast)) return ast.types.map((type) => [type, held] as const);

  if (SchemaAST.isSuspend(ast)) return [[ast.thunk(), held]];

  if (isList(held) && SchemaAST.isArrays(ast))
    return held.map((item, index) => [ast.elements[index] ?? ast.rest[0] ?? ast, item] as const);

  if (!Predicate.isObject(held) || isList(held)) return [];

  const fields = [...propertiesOf(ast)].flatMap(([name, type]) =>
    Predicate.hasProperty(held, name) ? [[type, held[name]] as const] : [],
  );

  const entries = SchemaAST.isObjects(ast)
    ? ast.indexSignatures.flatMap((signature) =>
        Object.values(held).map((item) => [signature.type, item] as const),
      )
    : [];

  return [...fields, ...entries];
};

// The raw text a sensitive leaf stands for, when it is text.
const rawText = (leaf: Value) => {
  const raw = Redacted.isRedacted(leaf) ? Redacted.value(leaf) : leaf;

  return Predicate.isString(raw) ? Option.some(raw) : Option.none<string>();
};

const SPECIAL = /[.*+?^${}()|[\]\\]/gu;

// The longest form one pattern looks for; a longer one is found by search.
const PATTERN_FORM = 256;

const WORD = /[A-Za-z0-9]/u;

// One pattern finding every form as a whole word: never inside a longer run of letters and digits.
const patternOf = (forms: ReadonlyArray<string>) =>
  new RegExp(
    `(?<![A-Za-z0-9])(?:${forms.map((form) => form.replaceAll(SPECIAL, "\\$&")).join("|")})(?![A-Za-z0-9])`,
    "gu",
  );

// A long form replaced as a whole word by search, where a pattern of it would be too large.
const replacedLong = (text: string, form: string, digested: string) => {
  const parts: Array<string> = [];
  let from = 0;

  for (let at = text.indexOf(form); at >= 0; at = text.indexOf(form, at + 1)) {
    const end = at + form.length;
    const whole = !WORD.test(text[at - 1] ?? "") && !WORD.test(text[end] ?? "");

    if (whole && at >= from) {
      parts.push(text.slice(from, at), digested);
      from = end;
    }
  }

  return parts.length === 0 ? text : [...parts, text.slice(from)].join("");
};

// The text a quoted string takes in JSON, without its quotes.
const quoted = (text: string) => {
  const json = Result.getOrElse(writeCanonical(text), () => `"${text}"`);

  return json.slice(1, -1);
};

/**
 * A redactor over a key: Story runs share one per run, a live Runtime holds its own.
 */
// RETURN_TYPE: the Redactor protocol the trace, the sinks and the CLI share.
export const makeRedactor = (key: Uint8Array): Redactor => {
  const digest = (value: Value) => {
    const raw = Redacted.isRedacted(value) ? Redacted.value(value) : value;

    return Result.match(writeCanonical(raw, "zero"), {
      onFailure: () => "unencodable",
      onSuccess: (canonical) => `hmac:${Hex.encode(hmacSha256(key, encoder.encode(canonical)))}`,
    });
  };

  // Each form a secret is quoted in, with its digest; the pattern is made again when one is noted.
  const forms = new Map<string, string>();
  let found = Option.none<{ readonly pattern: RegExp; readonly long: ReadonlyArray<string> }>();

  const note = (text: string) => {
    if (text.length > 1 && !DIGEST.test(text) && !forms.has(text)) {
      const digested = digest(text);

      forms.set(text, digested);
      forms.set(quoted(text), digested);
      found = Option.none();
    }
  };

  const finder = () =>
    Option.getOrElse(found, () => {
      const known = [...forms.keys()].toSorted((a, b) => b.length - a.length);
      const short = known.filter((form) => form.length <= PATTERN_FORM);

      const made = {
        pattern: patternOf(short),
        long: known.filter((form) => form.length > PATTERN_FORM),
      };

      found = Option.some(made);

      return made;
    });

  const text = (written: string) => {
    if (forms.size === 0) return written;

    const { pattern, long } = finder();
    const replaced = written.replace(pattern, (form) => forms.get(form) ?? form);

    return long.reduce(
      (out, form) => (out.includes(form) ? replacedLong(out, form, forms.get(form) ?? form) : out),
      replaced,
    );
  };

  const learnRedacted = (root: Value) =>
    walk(root, (leaf) => {
      if (Redacted.isRedacted(leaf)) Option.map(rawText(leaf), note);
    });

  return {
    digest,
    text,
    learn: (ast, value) => {
      for (const leaf of sensitiveLeaves(ast, value)) Option.map(rawText(leaf), note);
    },
    learnAll: (value, keep) =>
      walk(value, (leaf) => {
        if (Predicate.isString(leaf) && !keep.has(leaf)) note(leaf);
      }),
    value: (value) => {
      learnRedacted(value);

      return copiedAs(value, { digest, text });
    },
  };
};

/**
 * Whether a value is a list: an array, read as a readonly list of unknown values.
 */
// RETURN_TYPE: a type guard states the list it narrows to.
export const isList = (value: Value): value is ReadonlyArray<Value> => Array.isArray(value);

const mapItems = (map: ReadonlyMap<Value, Value>) => [...map.keys(), ...map.values()];

const setItems = (set: ReadonlySet<Value>) => [...set.values()];

// The values a value holds: its fields, items, Map keys and entries, and Option value.
const childrenOf = (value: Value) => {
  if (Option.isOption(value)) return Option.toArray<Value>(value);

  if (value instanceof Map) return mapItems(value);

  if (value instanceof Set) return setItems(value);

  if (isList(value)) return [...value];

  return Predicate.isObject(value) && !Predicate.isFunction(value) ? Object.values(value) : [];
};

// Visits every leaf a value holds, each object once, with its own stack.
const walk = (root: Value, visit: (leaf: Value) => void) => {
  const seen = new Set<Value>();
  const pending = [root];

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    visit(next);

    if (Predicate.isObjectOrArray(next) && !seen.has(next) && !Redacted.isRedacted(next)) {
      seen.add(next);
      pending.push(...childrenOf(next));
    }
  }
};

type Ways = { readonly digest: (value: Value) => string; readonly text: (text: string) => string };

// An object whose fields a copy rebuilds: an array, a plain object, or an instance with fields of
// its own (an event token, a tagged value), rebuilt over its own prototype; one with no field of
// its own (a Date, a typed buffer) is kept as it is.
const isPlain = (value: Value) =>
  Array.isArray(value) ||
  (Predicate.isObject(value) &&
    !Predicate.isFunction(value) &&
    ([Object.prototype, null].includes(Reflect.getPrototypeOf(value)) ||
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

  const enter = (value: Value) => {
    const shown = leaf(value);

    if (Option.isSome(shown)) {
      done.set(value, shown.value);

      return;
    }

    done.set(value, value);
    pending.push({ value, entered: true });
    pending.push(...childrenOf(value).map((child) => ({ value: child, entered: false })));
  };

  for (let next = pending.pop(); next !== undefined; next = pending.pop())
    if (!done.has(next.value)) enter(next.value);
    else if (next.entered)
      done.set(
        next.value,
        rebuilt(next.value, (child) => done.get(child) ?? child, ways),
      );

  return done.get(root) ?? root;
};

const rebuiltMap = (map: ReadonlyMap<Value, Value>, copy: (child: Value) => Value, ways: Ways) =>
  new Map([...map].map(([k, v]) => [Predicate.isString(k) ? ways.text(k) : copy(k), copy(v)]));

// A value's redacted copy as the value's own type: a copy keeps every field and only replaces
// sensitive leaves and quoted secrets with digest text, which every printer reads as it is.
const copiedAs = <A>(value: A, ways: Ways) =>
  // SAFETY: the copy has the value's every field; a sensitive leaf becomes its digest text.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a redacted copy, printed only
  copied(value, ways) as A;

// A container rebuilt from its children's copies.
const rebuilt = (value: Value, copy: (child: Value) => Value, ways: Ways) => {
  if (Option.isOption(value)) return Option.map(value, copy);

  if (value instanceof Map) return rebuiltMap(value, copy, ways);

  if (value instanceof Set) return new Set(setItems(value).map(copy));

  if (isList(value)) return value.map(copy);

  const own = Predicate.isObject(value) && !Predicate.isFunction(value) ? value : {};
  const fields = Object.fromEntries(Object.entries(own).map(([k, v]) => [ways.text(k), copy(v)]));
  const prototype = Reflect.getPrototypeOf(own);

  if (prototype !== Object.prototype) Reflect.setPrototypeOf(fields, prototype);

  return fields;
};

/**
 * The key Story runs digest with when the project gives none: drawn once per process, so digests
 * repeat within it and never across processes.
 */
export const processKey = randomBytes(32);

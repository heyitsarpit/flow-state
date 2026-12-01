import { Cause, Option, Predicate, Redacted, Result, Schema, SchemaAST } from "effect";
import { Hex } from "effect/encoding";
import { writeCanonical } from "../core/codec.ts";
import { randomBytes } from "./platform/entropy.ts";
import { hmacSha256 } from "./platform/hmac.ts";
import { holdsSensitive, isSensitiveAst, propertiesOf } from "./sensitive.ts";

// FLOW_STATE_ALLOW_UNKNOWN: a value on its way out is any input, key, memory or record a run holds.
type Value = unknown;

/**
 * What turns raw values into the digests that leave the process. `at` copies a value with every
 * part its Schema marks sensitive replaced by that part's digest, whatever its type or container;
 * `value` copies a record with every learned secret replaced in its text; `text` replaces every
 * learned secret in free text.
 *
 * **Details**
 *
 * A digest is `hmac:` plus 64 lowercase hex characters of HMAC-SHA-256 over the canonical bytes; a
 * value with no canonical form leaves as `unencodable`. Each value `at` digests is learned: a
 * string wherever it appears, glued to other letters too, and a number wherever its digits are not
 * part of a longer number. A one-character secret is never looked for inside text: it would
 * rewrite every word. A digest already in a text is never rewritten. `learnAll` learns every string
 * a value holds but those in `keep`: the run's own names (its tabs, machines, states and events),
 * which a request's input may repeat and which are never redacted.
 */
export type Redactor = {
  readonly digest: (value: Value) => string;
  readonly at: <A>(ast: SchemaAST.AST, value: A) => A;
  readonly learnAll: (value: Value, keep: ReadonlySet<string>) => void;
  readonly text: (text: string) => string;
  readonly value: <A>(value: A) => A;
};

const encoder = new TextEncoder();

const DIGEST = /^hmac:[0-9a-f]{64}$/u;

const DIGEST_SOURCE = "hmac:[0-9a-f]{64}";

const isDigest = (value: Value) => Predicate.isString(value) && DIGEST.test(value);

const SPECIAL = /[.*+?^${}()|[\]\\]/gu;

// The longest form one pattern looks for; a longer one is found by search.
const PATTERN_FORM = 256;

// How a learned form is found: a sensitive string anywhere, glued to other letters too; a run's
// secret (a request's input, a fake's truth) as a whole word; a number where no digit touches it.
type Bound = "glued" | "word" | "number";

type Form = { readonly digested: string; readonly bound: Bound };

const BOUNDS = {
  glued: ["", ""],
  word: ["(?<![A-Za-z0-9])", "(?![A-Za-z0-9])"],
  number: ["(?<![0-9])", "(?![0-9])"],
} as const satisfies Record<Bound, readonly [string, string]>;

const BOUND_RANK = { word: 1, number: 2, glued: 3 } as const satisfies Record<Bound, number>;

const sourceOf = (form: string, bound: Bound) => {
  const [before, after] = BOUNDS[bound];

  return `${before}${form.replaceAll(SPECIAL, "\\$&")}${after}`;
};

// One pattern finding a digest (kept as it is) or any learned form, longest first.
const patternOf = (forms: ReadonlyArray<readonly [string, Form]>) =>
  new RegExp(
    [DIGEST_SOURCE, ...forms.map(([form, { bound }]) => sourceOf(form, bound))].join("|"),
    "gu",
  );

// A long form replaced by search, where a pattern of it would be too large.
const replacedLong = (text: string, form: string, digested: string) =>
  text.split(form).join(digested);

// The text a quoted string takes in JSON, without its quotes.
const quoted = (text: string) => {
  const json = Result.getOrElse(writeCanonical(text), () => `"${text}"`);

  return json.slice(1, -1);
};

const sensitiveCache = new WeakMap<SchemaAST.AST, boolean>();

// Whether a Schema marks any part of its value sensitive, read once per node.
const holds = (ast: SchemaAST.AST) => {
  const known = sensitiveCache.get(ast);

  if (known !== undefined) return known;

  const found = holdsSensitive(ast);

  sensitiveCache.set(ast, found);

  return found;
};

// The Schema of a list's item: its element, a trailing element after the rest, or the rest.
const itemAst = (ast: SchemaAST.Arrays, index: number, length: number) => {
  const [rest = ast, ...after] = ast.rest;
  const fromEnd = length - index;

  return (
    ast.elements[index] ?? (fromEnd <= after.length ? after[after.length - fromEnd] : rest) ?? rest
  );
};

const isCache = new WeakMap<SchemaAST.AST, (value: Value) => boolean>();

// Whether a value is one a union member's Schema accepts.
const accepts = (ast: SchemaAST.AST, value: Value) => {
  const known = isCache.get(ast);
  const is = known ?? Schema.is(Schema.make<Schema.Top>(ast));

  if (known === undefined) isCache.set(ast, is);

  return is(value);
};

// RETURN_TYPE: a type guard states the record it narrows to.
const isPlainRecord = (value: Value): value is Readonly<Record<string, Value>> =>
  Predicate.isObject(value) &&
  !Predicate.isFunction(value) &&
  !isList(value) &&
  !Option.isOption(value) &&
  !(value instanceof Map) &&
  !(value instanceof Set) &&
  !Redacted.isRedacted(value);

// A struct's or record's copy: each field read through its Schema, each key a record's index
// signature marks sensitive its digest; an instance keeps its prototype.
// RETURN_TYPE: a copy with the value's own fields.
const objectAt = (
  ast: SchemaAST.Objects,
  held: Readonly<Record<string, Value>>,
  copy: (ast: SchemaAST.AST, value: Value) => Value,
  key: (value: Value) => string,
): Value => {
  const properties = propertiesOf(ast);

  const fields = Object.entries(held).map(([name, item]) => {
    const property = properties.get(name);

    if (property !== undefined) return [name, copy(property, item)] as const;

    const signature = ast.indexSignatures.find((s) => accepts(s.parameter, name));

    if (signature === undefined) return [name, item] as const;

    return [
      isSensitiveAst(signature.parameter) ? key(name) : name,
      copy(signature.type, item),
    ] as const;
  });

  const out = Object.fromEntries(fields);
  const prototype = Reflect.getPrototypeOf(held);

  if (prototype !== Object.prototype && prototype !== null) Reflect.setPrototypeOf(out, prototype);

  return out;
};

// A declared container's copy (Option, Map or Set), each part read through its type parameters.
const containerAt = (
  [first, second]: ReadonlyArray<SchemaAST.AST>,
  held: Value,
  copy: (ast: SchemaAST.AST, value: Value) => Value,
) => {
  if (first === undefined) return Option.none<Value>();

  if (Option.isOption(held)) return Option.some<Value>(Option.map(held, (v) => copy(first, v)));

  if (second !== undefined && held instanceof Map)
    return Option.some<Value>(
      new Map([...held].map(([k, v]) => [copy(first, k), copy(second, v)])),
    );

  if (held instanceof Set) return Option.some<Value>(new Set([...held].map((v) => copy(first, v))));

  return Option.none<Value>();
};

// A declaration's copy: a container's parts, or a class instance's fields, each read through its
// type parameter; a declaration of any other shape that holds a sensitive part leaves whole as a
// digest.
const declarationAt = (
  ast: SchemaAST.Declaration,
  held: Value,
  copy: (ast: SchemaAST.AST, value: Value) => Value,
  whole: (value: Value) => Value,
) => {
  const [fields] = ast.typeParameters;

  return Option.getOrElse(containerAt(ast.typeParameters, held, copy), () =>
    fields !== undefined && SchemaAST.isObjects(fields) && isPlainRecord(held)
      ? copy(fields, held)
      : whole(held),
  );
};

/**
 * What how a redactor formats digests: full `hmac:` 64-hex for exports, JSON and errors, or
 * short `#xxxx` 4-hex for interactive CLI terminal text.
 */
export type DigestMode = "digest" | "terminal";

const NO_KEEP: ReadonlySet<string> = new Set();

/**
 * A redactor over a key: Story runs share one per run, a live Runtime holds its own.
 */
// RETURN_TYPE: the Redactor protocol the trace, the sinks and the CLI share.
export const makeRedactor = (
  key: Uint8Array,
  digestMode: DigestMode = "digest",
  keep: ReadonlySet<string> = NO_KEEP,
): Redactor => {
  const digest = (value: Value) => {
    const raw = Redacted.isRedacted(value) ? Redacted.value(value) : value;

    return Result.match(writeCanonical(raw, "zero"), {
      onFailure: () => "unencodable",
      onSuccess: (canonical) => {
        const hex = Hex.encode(hmacSha256(key, encoder.encode(canonical)));

        return digestMode === "terminal" ? `#${hex.slice(0, 4)}` : `hmac:${hex}`;
      },
    });
  };

  // Each form a secret is quoted in, with its digest; the pattern is made again when one is noted.
  const forms = new Map<string, Form>();
  let found = Option.none<{ readonly pattern: RegExp; readonly long: ReadonlyArray<string> }>();

  const noteForm = (form: string, digested: string, bound: Bound) => {
    if (form.length <= 1 || isDigest(form)) return;

    const current = forms.get(form);

    if (current !== undefined && BOUND_RANK[bound] <= BOUND_RANK[current.bound]) return;

    forms.set(form, { digested, bound });
    found = Option.none();
  };

  // Learns a sensitive leaf: a string in its raw and JSON forms, a number by its digits, and every
  // string and number a sensitive container holds.
  const note = (leaf: Value) =>
    visit(
      leaf,
      (part) => {
        const raw = Redacted.isRedacted(part) ? Redacted.value(part) : part;

        if (Predicate.isString(raw) && raw.length > 1 && !keep.has(raw) && !isDigest(raw)) {
          const digested = digest(raw);

          noteForm(raw, digested, "glued");
          noteForm(quoted(raw), digested, "glued");
        }

        if (Predicate.isNumber(raw) && Number.isFinite(raw))
          noteForm(String(raw), digest(raw), "number");

        if (Predicate.isBigInt(raw)) noteForm(String(raw), digest(raw), "number");
      },
      secretPartsOf,
    );

  const sensitive = (value: Value) => {
    if (isDigest(value)) return value;

    note(value);

    return digest(value);
  };

  // RETURN_TYPE: the value's copy, recursive through its Schema.
  const copy = (ast: SchemaAST.AST, held: Value): Value => {
    if (!holds(ast)) return held;

    if (isSensitiveAst(ast)) return sensitive(held);

    if (SchemaAST.isSuspend(ast)) return copy(ast.thunk(), held);

    if (SchemaAST.isUnion(ast)) {
      const members = ast.types.filter((member) => accepts(member, held));

      return (members.length > 0 ? members : ast.types).reduce<Value>(
        (out, member) => copy(member, out),
        held,
      );
    }

    if (SchemaAST.isDeclaration(ast)) return declarationAt(ast, held, copy, sensitive);

    if (SchemaAST.isArrays(ast) && isList(held))
      return held.map((item, index) => copy(itemAst(ast, index, held.length), item));

    if (SchemaAST.isObjects(ast) && isPlainRecord(held))
      return objectAt(ast, held, copy, (name) => String(sensitive(name)));

    return held;
  };

  const finder = () =>
    Option.getOrElse(found, () => {
      const known = [...forms].toSorted(([a], [b]) => b.length - a.length);

      const made = {
        pattern: patternOf(known.filter(([form]) => form.length <= PATTERN_FORM)),
        long: known.flatMap(([form]) => (form.length > PATTERN_FORM ? [form] : [])),
      };

      found = Option.some(made);

      return made;
    });

  const text = (written: string) => {
    if (forms.size === 0) return written;

    const { pattern, long } = finder();

    const longDone = long.reduce(
      (out, form) =>
        out.includes(form) ? replacedLong(out, form, forms.get(form)?.digested ?? form) : out,
      written,
    );

    return longDone.replace(pattern, (form) => forms.get(form)?.digested ?? form);
  };

  return {
    digest,
    text,
    at: (ast, value) => copiedAs(value, (held) => copy(ast, held)),
    learnAll: (value, keep) =>
      visit(value, (leaf) => {
        if (Redacted.isRedacted(leaf)) note(leaf);

        if (Predicate.isString(leaf) && !keep.has(leaf) && leaf.length > 1 && !isDigest(leaf))
          noteForm(leaf, digest(leaf), "word");
      }),
    value: (value) => {
      visit(value, (leaf) => {
        if (Redacted.isRedacted(leaf)) note(leaf);
      });

      return copiedAs(value, (held) => copied(held, { digest, text }));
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

// The values a sensitive value holds: its children and, for a record, its keys, which are as
// secret as its values.
const secretPartsOf = (value: Value) =>
  isPlainRecord(value) ? [...Object.keys(value), ...childrenOf(value)] : childrenOf(value);

/**
 * Visits every part a value holds (its fields, items, Map keys and entries, and Option value),
 * each object once, with its own stack.
 */
export const visit = (root: Value, each: (part: Value) => void, parts = childrenOf) => {
  const seen = new Set<Value>();
  const pending = [root];

  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    each(next);

    if (Predicate.isObjectOrArray(next) && !seen.has(next) && !Redacted.isRedacted(next)) {
      seen.add(next);
      pending.push(...parts(next));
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

// An Error as it leaves: its name, and its message as free text (a FlowError's message is made
// from its details).
const errorShown = (error: Error, text: (text: string) => string) => ({
  name: error.name,
  message: text(error.message),
});

// One value with each Redacted part digested and each learned secret replaced in its text,
// rebuilt with its own stack, so a value of any depth is copied.
const copied = (root: Value, ways: Ways) => {
  const done = new Map<Value, Value>();

  const pending: Array<{ readonly value: Value; readonly entered: boolean }> = [
    { value: root, entered: false },
  ];

  const leaf = (value: Value) => {
    if (Predicate.isString(value)) return Option.some<Value>(ways.text(value));

    if (Redacted.isRedacted(value)) return Option.some<Value>(ways.digest(value));

    if (value instanceof Error) return Option.some<Value>(errorShown(value, ways.text));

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

const rebuiltMap = (map: ReadonlyMap<Value, Value>, copy: (child: Value) => Value) =>
  new Map([...map].map(([k, v]) => [copy(k), copy(v)]));

/**
 * A value's redacted copy as the value's own type: the one crossing every redaction passes. A
 * copy keeps every field and only replaces sensitive parts and learned secrets with digest text,
 * which every printer reads as it is.
 */
export const copiedAs = <A>(value: A, copy: (value: Value) => Value) =>
  // SAFETY: the copy has the value's every field; a sensitive leaf becomes its digest text.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a redacted copy, printed only
  copy(value) as A;

/**
 * Rewrites every string inside `value` through `mapText`, preserving containers and prototypes.
 */
export const rewriteText = <A>(value: A, mapText: (text: string) => string) =>
  copiedAs(value, (held) => copied(held, { digest: String, text: mapText }));

// A container rebuilt from its children's copies.
const rebuilt = (value: Value, copy: (child: Value) => Value, ways: Ways) => {
  if (Option.isOption(value)) return Option.map(value, copy);

  if (value instanceof Map) return rebuiltMap(value, copy);

  if (value instanceof Set) return new Set(setItems(value).map(copy));

  if (isList(value)) return value.map(copy);

  const own = Predicate.isObject(value) && !Predicate.isFunction(value) ? value : {};

  const fields = Object.fromEntries(
    Object.entries(own).map(([k, v]) =>
      k === "_tag" ? ([k, v] as const) : ([ways.text(k), copy(v)] as const),
    ),
  );

  const prototype = Reflect.getPrototypeOf(own);

  if (prototype !== Object.prototype) Reflect.setPrototypeOf(fields, prototype);

  return fields;
};

/**
 * The key Story runs digest with when the project gives none: drawn once per process, so digests
 * repeat within it and never across processes.
 */
export const processKey = randomBytes(32);

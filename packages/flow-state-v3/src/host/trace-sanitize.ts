import { makeRedactor, processKey } from "./redact.ts";
import { Cause, Formatter, Option, Predicate, Redactable, Redacted } from "effect";
import { LOCAL_PREFIX } from "../core/identity.ts";
import type { Values } from "../core/compiled.ts";
import { escaped } from "../render.ts";

/**
 * A JSON primitive value produced at the CLI and `traceView` boundary.
 */
export type JsonPrimitive = string | number | boolean | null;

/**
 * A plain, sanitized JSON-compatible value produced at the CLI and `traceView` boundary.
 */
export type JsonValue =
  | JsonPrimitive
  | ReadonlyArray<JsonValue>
  | { readonly [key: string]: JsonValue };

// FLOW_STATE_ALLOW_UNKNOWN: the sanitizer walks any decoded memory, input, payload or key value.
type RawValue = unknown;

type Container = ReadonlyArray<RawValue> | Readonly<Record<PropertyKey, RawValue>>;

type Frame = {
  readonly open: RawValue;
  readonly isArray: boolean;
  readonly entries: ReadonlyArray<readonly [string, RawValue]>;
  readonly collected: Array<readonly [string, JsonValue]>;
  readonly keyInParent: string;
  next: number;
};

const CLOSURE_SUFFIX =
  /(?:\.(?:actions|guard|guards|raise|notify|emit)\[\d+\])*\.(?:select|updateMemory|schedule|send|keys|restartOn|when|placeholder|payload|from|check|input|to|event|resetOn|paused\.[^.]+|(?:guard|guards)\[\d+\])$/u;

const INTERNAL_KEY = /^(?:actor|work|lane|owed|entry)\/[A-Z]/u;

const LOCAL_SUFFIX = new RegExp(`${LOCAL_PREFIX}(\\d+)$`, "u");

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/u;

const identity = (text: string) => text;

// RETURN_TYPE: narrows a recursive JsonValue array without ESLint `Array.isArray` any[] widening.
const isJsonArray = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null per RFC 8259
  value: JsonValue,
): value is ReadonlyArray<JsonValue> => Array.isArray(value);

/**
 * Strips internal closure-member suffixes from a slot path, leaving the owning alternative or
 * schedule place, and escapes unsafe terminal characters.
 */
export const stripClosureSuffix = (slot: string) => {
  let current = slot;

  for (
    let next = current.replace(CLOSURE_SUFFIX, "");
    next !== current;
    next = current.replace(CLOSURE_SUFFIX, "")
  )
    current = next;

  return escaped(current);
};

/**
 * Whether a key is an internal store record key (`actor/...`, `work/...`, `lane/...`, `owed/...`,
 * `entry/...`).
 */
export const isInternalRecordKey = (key: string) => INTERNAL_KEY.test(key);

/**
 * Formats an actor key for display: hides internal `~1` local prefixes in default text mode (`#1`)
 * and escapes unsafe characters.
 */
export const actorDisplayName = (key: string, all: boolean) =>
  escaped(all ? key : key.replace(LOCAL_SUFFIX, "#$1"));

/**
 * Removes a machine's `Flow.private` memory fields unless `includePrivate` is `true`.
 */
export const stripPrivateFields = (
  machine: string,
  memory: Values,
  privateFields: Readonly<Record<string, ReadonlyArray<string>>>,
  includePrivate: boolean,
) => {
  if (includePrivate) return memory;

  const hidden = privateFields[machine];

  if (hidden === undefined || hidden.length === 0) return memory;

  const drop = new Set(hidden);

  return Object.fromEntries(Object.entries(memory).filter(([name]) => !drop.has(name)));
};

const leafSanitized = (value: RawValue, mapString: (text: string) => string) => {
  if (value === null) return Option.some<JsonValue>(null);

  if (Predicate.isString(value)) return Option.some<JsonValue>(escaped(mapString(value)));

  if (Predicate.isNumber(value))
    return Option.some<JsonValue>(Number.isFinite(value) ? value : String(value));

  if (Predicate.isBoolean(value)) return Option.some<JsonValue>(value);

  if (Predicate.isBigInt(value)) return Option.some<JsonValue>(String(value));

  return Option.none<JsonValue>();
};

const unwrapOption = (value: RawValue) => {
  let current = value;

  while (Option.isOption(current)) {
    if (Option.isNone(current)) return Option.some<RawValue>(null);
    current = current.value;
  }

  return current === undefined ? Option.none<RawValue>() : Option.some(current);
};

// FLOW_STATE_ALLOW_UNKNOWN: a custom toJSON returns whatever JSON representation the object declares.
type ToJsonFn = (key: string) => unknown;

// RETURN_TYPE: a type guard narrows a candidate `toJSON` member before invocation.
const isToJson = (value: RawValue): value is ToJsonFn => Predicate.isFunction(value);

// A value printed outside a run's own redaction still leaves as a digest: under the process's key.
const processRedactor = makeRedactor(processKey);

const specialSanitized = (raw: RawValue) => {
  if (Redacted.isRedacted(raw)) return Option.some<JsonValue>(processRedactor.digest(raw));

  if (Predicate.hasProperty(raw, Redactable.symbolRedactable))
    return Option.some<JsonValue>("<redacted>");

  if (Cause.isCause(raw)) return Option.some<JsonValue>("[cause]");

  if (raw instanceof Error)
    return Option.some<JsonValue>({ name: escaped(raw.name), message: escaped(raw.message) });

  return Option.none<JsonValue>();
};

const containerEntries = (expanded: RawValue) => {
  if (expanded instanceof Set)
    return Option.some({
      isArray: true,
      entries: [...expanded].map((item, i) => [String(i), item] as const),
    });

  if (expanded instanceof Map)
    return Option.some({
      isArray: false,
      entries: [...expanded].map(([k, v]) => [String(k), v] as const),
    });

  if (!Predicate.isObjectOrArray(expanded) || Predicate.isFunction(expanded))
    return Option.none<{
      readonly isArray: boolean;
      readonly entries: ReadonlyArray<readonly [string, RawValue]>;
    }>();

  const container: Container = expanded;

  return Option.some(
    Array.isArray(container)
      ? { isArray: true, entries: container.map((v, i) => [String(i), v] as const) }
      : { isArray: false, entries: Object.entries(container) },
  );
};

const jsonExpanded = (val: RawValue, key: string) => {
  if (
    !Predicate.isObjectOrArray(val) ||
    val instanceof Set ||
    val instanceof Map ||
    !Predicate.hasProperty(val, "toJSON") ||
    !isToJson(val.toJSON)
  )
    return Option.some(val);

  return unwrapOption(val.toJSON(key));
};

type SanitizedLeaf = readonly ["omit"] | readonly ["value", JsonValue];

const sanitizeResolved = (
  val: RawValue,
  mapString: (text: string) => string,
  open: Set<RawValue>,
) => {
  if (Predicate.isFunction(val) || Predicate.isSymbol(val))
    return Option.some<SanitizedLeaf>(["omit"]);

  const leaf = leafSanitized(val, mapString);

  if (Option.isSome(leaf)) return Option.some<SanitizedLeaf>(["value", leaf.value]);

  const special = specialSanitized(val);

  if (Option.isSome(special)) return Option.some<SanitizedLeaf>(["value", special.value]);

  if (open.has(val)) return Option.some<SanitizedLeaf>(["omit"]);

  return Option.none<SanitizedLeaf>();
};

const toStep = (resolved: SanitizedLeaf) =>
  resolved[0] === "omit"
    ? ({ kind: "omit" } as const)
    : ({ kind: "value", value: resolved[1] } as const);

const resolveLeafOrOpen = (
  raw: RawValue,
  key: string,
  mapString: (text: string) => string,
  open: Set<RawValue>,
) => {
  const unwrapped = unwrapOption(raw);

  if (Option.isNone(unwrapped)) return { kind: "omit" as const };

  const val = unwrapped.value;
  const direct = sanitizeResolved(val, mapString, open);

  if (Option.isSome(direct)) return toStep(direct.value);

  const expandedOption = jsonExpanded(val, key);

  if (Option.isNone(expandedOption)) return { kind: "omit" as const };

  const expanded = expandedOption.value;

  if (expanded !== val) {
    const resolved = sanitizeResolved(expanded, mapString, open);

    if (Option.isSome(resolved)) return toStep(resolved.value);
  }

  const entriesMeta = containerEntries(expanded);

  if (Option.isNone(entriesMeta)) {
    const fallback = leafSanitized(
      Predicate.isObjectOrArray(expanded) ? null : expanded,
      mapString,
    );

    return Option.match(fallback, {
      onNone: () => ({ kind: "omit" as const }),
      onSome: (value) => ({ kind: "value" as const, value }),
    });
  }

  return {
    kind: "open" as const,
    open: val,
    isArray: entriesMeta.value.isArray,
    entries: entriesMeta.value.entries,
  };
};

const finalizeFrame = (frame: Frame) =>
  frame.isArray ? frame.collected.map(([, v]) => v) : Object.fromEntries(frame.collected);

/**
 * Sanitizes an arbitrary runtime value into a plain, cycle-safe {@link JsonValue}, stripping
 * `Redacted`, `Cause`, `Error` stacks, functions and symbols, converting `Option`/`Set`/`Map`/
 * `toJSON` values into plain JS equivalents, and escaping all `UNSAFE` characters.
 */
export const toJsonValue = (root: RawValue, mapString: (text: string) => string = identity) => {
  const stack: Array<Frame> = [];
  const open = new Set<RawValue>();
  let result: JsonValue = null;

  const pushChild = (frame: Frame, key: string, raw: RawValue) => {
    const step = resolveLeafOrOpen(raw, key, mapString, open);

    if (step.kind === "omit") {
      if (frame.isArray) frame.collected.push([key, null]);

      return;
    }

    if (step.kind === "value") {
      frame.collected.push([frame.isArray ? key : escaped(key), step.value]);

      return;
    }

    open.add(step.open);
    stack.push({
      open: step.open,
      isArray: step.isArray,
      entries: step.entries,
      collected: [],
      keyInParent: key,
      next: 0,
    });
  };

  const initial = resolveLeafOrOpen(root, "", mapString, open);

  if (initial.kind === "value") return initial.value;

  if (initial.kind === "omit") return null;

  open.add(initial.open);
  stack.push({
    open: initial.open,
    isArray: initial.isArray,
    entries: initial.entries,
    collected: [],
    keyInParent: "",
    next: 0,
  });

  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    if (frame.next < frame.entries.length) {
      const [key, raw] = frame.entries[frame.next] ?? ["", undefined];

      frame.next += 1;
      pushChild(frame, key, raw);
      continue;
    }

    stack.pop();
    open.delete(frame.open);
    const completed = finalizeFrame(frame);
    const parent = stack.at(-1);

    if (parent === undefined) result = completed;
    else
      parent.collected.push([
        parent.isArray ? frame.keyInParent : escaped(frame.keyInParent),
        completed,
      ]);
  }

  return result;
};

/**
 * Sanitizes a record value into a plain object `{ [key]: JsonValue }`.
 */
export const toJsonRecord = (record: Values, mapString: (text: string) => string = identity) => {
  const sanitized = toJsonValue(record, mapString);

  return Predicate.isObject(sanitized) && !Array.isArray(sanitized) ? sanitized : {};
};

const isJsonPrimitive = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null per RFC 8259
  value: JsonValue,
) =>
  value === null ||
  Predicate.isString(value) ||
  Predicate.isNumber(value) ||
  Predicate.isBoolean(value);

// RETURN_TYPE: validates and queues array elements onto the iterative equality stack.
const queueArrayPairs = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue array elements permit JSON null
  left: ReadonlyArray<JsonValue>,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue array elements permit JSON null
  right: ReadonlyArray<JsonValue>,
  pairs: Array<readonly [JsonValue, JsonValue]>,
) => {
  if (left.length !== right.length) return false;

  for (let i = 0; i < left.length; i += 1) {
    const lv = left[i];
    const rv = right[i];

    if (lv === undefined || rv === undefined) return false;

    pairs.push([lv, rv]);
  }

  return true;
};

// RETURN_TYPE: validates and queues object entries onto the iterative equality stack.
const queueObjectPairs = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue object members permit JSON null
  left: Readonly<Record<string, JsonValue>>,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue object members permit JSON null
  right: Readonly<Record<string, JsonValue>>,
  pairs: Array<readonly [JsonValue, JsonValue]>,
) => {
  const keys = Object.keys(left);

  if (keys.length !== Object.keys(right).length) return false;

  for (const key of keys) {
    if (!Object.hasOwn(right, key)) return false;

    const lv = left[key];
    const rv = right[key];

    if (lv === undefined || rv === undefined) return false;

    pairs.push([lv, rv]);
  }

  return true;
};

const stepSamePair = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null per RFC 8259
  left: JsonValue,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null per RFC 8259
  right: JsonValue,
  pairs: Array<readonly [JsonValue, JsonValue]>,
) => {
  if (left === right) return true;

  if (isJsonPrimitive(left) || isJsonPrimitive(right)) return false;

  if (isJsonArray(left)) return isJsonArray(right) && queueArrayPairs(left, right, pairs);

  return !isJsonArray(right) && queueObjectPairs(left, right, pairs);
};

/**
 * Iterative structural equality over sanitized {@link JsonValue} trees of any depth.
 */
export const sameJsonValue = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null per RFC 8259
  a: JsonValue,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null per RFC 8259
  b: JsonValue,
) => {
  const pairs: Array<readonly [JsonValue, JsonValue]> = [[a, b]];

  for (let next = pairs.pop(); next !== undefined; next = pairs.pop())
    if (!stepSamePair(next[0], next[1], pairs)) return false;

  return true;
};

const MAX_COMPACT_DEPTH = 6;

const truncateText = (text: string, maxLen: number) =>
  text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;

// RETURN_TYPE: mutually bounded with compactTextValue.
const compactArrayValue = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue array elements permit JSON null
  value: ReadonlyArray<JsonValue>,
  maxLen: number,
  depth: number,
): string => {
  if (value.length === 0) return "[]";

  if (depth >= MAX_COMPACT_DEPTH) return "[…]";

  if (value.length > 3)
    return `[${value
      .slice(0, 2)
      .map((item) => compactTextValue(item, maxLen, depth + 1))
      .join(", ")}, …+${value.length - 2}]`;

  return `[${value.map((item) => compactTextValue(item, maxLen, depth + 1)).join(", ")}]`;
};

// RETURN_TYPE: mutually bounded with compactTextValue.
const compactObjectValue = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue object members permit JSON null
  value: Readonly<Record<string, JsonValue>>,
  maxLen: number,
  depth: number,
): string => {
  const entries = Object.entries(value);

  if (entries.length === 0) return "{}";

  if (depth >= MAX_COMPACT_DEPTH) return "{…}";

  const rendered: Array<string> = [];
  let used = 2;

  for (const [k, v] of entries) {
    const piece = `${IDENTIFIER.test(k) ? k : Formatter.formatJson(k)}:${compactTextValue(v, 40, depth + 1)}`;

    if (rendered.length > 0 && used + 2 + piece.length > maxLen) return `{${rendered[0]}, …}`;

    rendered.push(piece);
    used += (rendered.length > 1 ? 2 : 0) + piece.length;
  }

  const joined = `{${rendered.join(", ")}}`;

  if (joined.length <= maxLen) return joined;

  const first = rendered[0];

  return first === undefined ? "{…}" : `{${first}, …}`;
};

/**
 * Renders a {@link JsonValue} concisely for `--format text` lines, truncating long strings (> 80
 * chars), long arrays (> 3 items), and nesting beyond six levels.
 */
// RETURN_TYPE: mutually bounded over JsonValue arrays and objects.
export const compactTextValue = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null per RFC 8259
  value: JsonValue,
  maxLen = 80,
  depth = 0,
): string => {
  if (value === null) return "null";

  if (Predicate.isBoolean(value) || Predicate.isNumber(value)) return String(value);

  if (Predicate.isString(value)) return Formatter.formatJson(truncateText(value, maxLen));

  if (isJsonArray(value)) return compactArrayValue(value, maxLen, depth);

  return compactObjectValue(value, maxLen, depth);
};

/**
 * Encodes a sanitized {@link JsonValue} into one single-line JSON string with all unsafe
 * characters escaped.
 */
export const encodeJson = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null per RFC 8259
  value: JsonValue,
) => escaped(Formatter.formatJson(value));

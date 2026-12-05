import { Option, Predicate } from "effect";
import type { AnyDefinition } from "../definition.ts";
import { escaped } from "../render.ts";
import { compactTextValue, type JsonValue, sameJsonValue } from "./trace-sanitize.ts";
import type { TraceViewDiff, TraceViewEvent } from "./trace-view.ts";

type TurnEvent = Extract<
  TraceViewEvent<AnyDefinition, boolean, boolean>,
  { readonly kind: "turn" }
>;

const isPrimitiveKeyVal = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits null
  val: JsonValue,
) => Predicate.isString(val) || Predicate.isNumber(val) || Predicate.isBoolean(val);

const objectBracketEntries = (entries: ReadonlyArray<readonly [string, JsonValue]>) => {
  if (entries.length === 1 && entries[0] !== undefined && isPrimitiveKeyVal(entries[0][1]))
    return `[${escaped(String(entries[0][1]))}]`;

  return `[${entries.map(([k, v]) => `${k}=${compactTextValue(v, 32)}`).join(", ")}]`;
};

/**
 * Formats millisecond durations in concise human units (`56s`, `60s`, `1000ms`).
 */
export const formatDurationCompact = (ms: number) =>
  ms >= 1000 && ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`;

/**
 * Formats a schedule key as a bracketed identifier (`[t1]`, `[a=1, b=2]`, or empty when unkeyed).
 */
export const scheduleBracket = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits null when unkeyed
  key: JsonValue,
) => {
  if (key === null) return "";

  if (Predicate.isObject(key) && !Array.isArray(key)) {
    const entries = Object.entries(key);

    if (entries.length > 0) return objectBracketEntries(entries);
  }

  return `[${compactTextValue(key, 32)}]`;
};

const isKeyedEntry = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue array items permit null
  value: JsonValue,
): value is { readonly [key: string]: JsonValue } & { readonly key: string } =>
  Predicate.isObject(value) &&
  !Array.isArray(value) &&
  Object.hasOwn(value, "key") &&
  Predicate.isString(value["key"]);

const diffKeyedEntry = (
  field: string,
  prevItem: { readonly [key: string]: JsonValue },
  nextItem: { readonly [key: string]: JsonValue } & { readonly key: string },
) => {
  const rows: Array<readonly [string, string, string]> = [];

  for (const sub of Object.keys(nextItem)) {
    if (sub === "key") continue;

    const pv = prevItem[sub] ?? null;
    const nv = nextItem[sub] ?? null;

    if (Object.hasOwn(prevItem, sub) !== Object.hasOwn(nextItem, sub) || !sameJsonValue(pv, nv))
      rows.push([
        `${field}[${escaped(nextItem.key)}].${escaped(sub)}`,
        compactTextValue(pv, 40),
        compactTextValue(nv, 40),
      ]);
  }

  return rows;
};

const keyedArrayDiffs = (
  field: string,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue array permits JSON null
  from: ReadonlyArray<JsonValue>,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue array permits JSON null
  to: ReadonlyArray<JsonValue>,
) => {
  if (!from.every(isKeyedEntry) || !to.every(isKeyedEntry))
    return Option.none<ReadonlyArray<readonly [string, string, string]>>();

  const prevByKey = new Map(from.map((item) => [item.key, item]));
  const rows: Array<readonly [string, string, string]> = [];

  for (const nextItem of to) {
    const prevItem = prevByKey.get(nextItem.key);

    if (prevItem === undefined)
      rows.push([`${field}[${escaped(nextItem.key)}]`, "absent", "added"]);
    else rows.push(...diffKeyedEntry(field, prevItem, nextItem));
  }

  return rows.length > 0 ? Option.some(rows) : Option.none();
};

const isPlainObj = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null
  value: JsonValue,
): value is { readonly [key: string]: JsonValue } =>
  Predicate.isObject(value) && !Array.isArray(value);

const conciseRecordSet = (
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null
  from: JsonValue,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null
  to: JsonValue,
) => {
  if (isPlainObj(from) && isPlainObj(to) && Object.keys(from).length === 0) {
    const keys = Object.keys(to);

    if (keys.length > 0 && keys.length <= 2)
      return Option.some([`{}`, `{${keys.map((k) => compactTextValue(k)).join(", ")}}`] as const);
  }

  return Option.none();
};

const diffRowsOf = (diff: TraceViewDiff) => {
  const rows: Array<readonly [string, string, string]> = [];

  for (const [field, entry] of Object.entries(diff)) {
    if (Array.isArray(entry.from) && Array.isArray(entry.to)) {
      const keyed = keyedArrayDiffs(field, entry.from, entry.to);

      if (Option.isSome(keyed)) {
        rows.push(...keyed.value);
        continue;
      }
    }

    const shortRec = conciseRecordSet(entry.from, entry.to);

    if (Option.isSome(shortRec)) {
      rows.push([field, shortRec.value[0], shortRec.value[1]]);
      continue;
    }

    rows.push([field, compactTextValue(entry.from, 44), compactTextValue(entry.to, 44)]);
  }

  return rows;
};

/**
 * Formats shallow memory changes concisely inline for default trace rows.
 */
export const formatInlineDiff = (diff: TraceViewDiff) =>
  diffRowsOf(diff)
    .map(([label, from, to]) => `${label} ${from} -> ${to}`)
    .join(", ");

/**
 * Formats changed memory fields as aligned vertical lines for `--full`.
 */
export const formatFullDiffLines = (diff: TraceViewDiff) => {
  const rows = diffRowsOf(diff);

  if (rows.length === 0) return [];

  const keyWidth = Math.max(...rows.map(([k]) => k.length));

  return rows.map(([k, from, to]) => `   ${k.padEnd(keyWidth)}  ${from}  ->  ${to}`);
};

/**
 * Formats turn lane member actions (`commits`, `retries (same attempt)`, `cancels`).
 */
export const formatMembers = (members: TurnEvent["members"]) =>
  members
    .map((m) => {
      if (m.kind === "commit") return `commits ${m.op}`;

      if (m.kind === "retry") return `retries ${m.op} (same attempt)`;

      return `cancels ${m.op}`;
    })
    .join(", ");

import { Formatter, Predicate } from "effect";

// A minted id: a kind, a session's seed in hex and a count. Two paths mint the same ids in other
// orders and counts, so a summary names each by its first appearance.
const MINTED = /\b[a-z]+-[\da-f]{16,}-\d+\b/gu;

// World fields that only count up or index other fields: two states that differ only there act the
// same, so the summary leaves them out.
const DERIVED = new Set([
  "counter",
  "attempts",
  "chainCount",
  "lanesOfActor",
  "alarmsOfActor",
  "laneOfWait",
  "consumersOf",
  "callHome",
]);

// The fields that hold an instant on the run's clock: a summary writes each as its distance from
// now, so two paths that reach one state at different times act alike and meet.
const INSTANTS = new Set(["at", "dueAt", "armedAt", "firedAt", "staleAt", "since", "until", "due"]);

/**
 * A whole state as canonical text: maps and sets sorted, object keys sorted, minted ids renamed by
 * their first appearance, instants written as their distance from `now`, and the counters and
 * indexes a state's behaviour does not read left out.
 *
 * **Details**
 *
 * Equal texts are the sweep's one pruning test: a state whose text is already known is not
 * extended. A field left out wrongly merges two states that act apart; the sweep's two-witness
 * check extends both witnesses one step and names any difference.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a summary reads any plain data the run holds.
export const summaryText = (parts: Readonly<Record<string, unknown>>, now: number) => {
  const names = new Map<string, string>();

  // An instant as its distance from now.
  const since = (at: number) => (at >= now ? `now+${at - now}` : `now${at - now}`);

  const rename = (text: string) =>
    text.replace(MINTED, (id) => {
      const known = names.get(id) ?? `#${names.size}`;
      names.set(id, known);

      return known;
    });

  // FLOW_STATE_ALLOW_UNKNOWN: the walk reads any plain value.
  // RETURN_TYPE: recursive.
  const text = (value: unknown): string => {
    if (Predicate.isString(value)) return Formatter.formatJson(rename(value));

    if (Predicate.isNumber(value) || Predicate.isBoolean(value) || value === null)
      return String(value);

    if (value === undefined || Predicate.isFunction(value)) return "_";

    if (Array.isArray(value)) return `[${value.map(text).join(",")}]`;

    if (value instanceof Map)
      return `{${[...value]
        .map(([key, item]) => `${text(key)}:${text(item)}`)
        .toSorted()
        .join(",")}}`;

    if (value instanceof Set) return `<${[...value].map(text).toSorted().join(",")}>`;

    if (Predicate.isObject(value))
      return `{${Object.entries(value)
        .filter(([key]) => !DERIVED.has(key))
        .map(
          ([key, item]) =>
            `${key}:${INSTANTS.has(key) && Predicate.isNumber(item) ? since(item) : text(item)}`,
        )
        .toSorted()
        .join(",")}}`;

    return Formatter.format(value);
  };

  return text(parts);
};

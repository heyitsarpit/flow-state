import { Option } from "effect";

/**
 * Formats an operation's tracked write/retry row into a stable display status label.
 *
 * **When to use**
 *
 * Read via {@link useView} alongside `Def.O.<op>.get(s.operations, key)`.
 */
export const rowStatus = (
  row: Option.Option<{
    readonly pending: boolean;
    readonly uncertain: boolean;
    readonly waiting: boolean;
  }>,
) =>
  Option.match(row, {
    onNone: () => "Idle",
    onSome: (r) =>
      r.pending ? "Pending" : r.uncertain ? "Uncertain" : r.waiting ? "Waiting" : "Done",
  });

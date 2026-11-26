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
    onSome: (r) => {
      if (r.pending) return "Pending";

      if (r.uncertain) return "Uncertain";

      if (r.waiting) return "Waiting";

      return "Done";
    },
  });

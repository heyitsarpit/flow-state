type Tagged = { readonly _tag: string };

type FieldsOf<Ev> = { readonly [K in Exclude<keyof Ev, "_tag">]: Ev[K] };

// Each event's fields, one member per event.
type PayloadsOf<Ev> = Ev extends Tagged ? FieldsOf<Ev> : never;

/**
 * A built row: an event constructor's `.from(map)`, whose tag is one of the actor's and whose map
 * reads the gesture's own event `E`; it may return null to send nothing.
 */
export type Built<Ev extends Tagged, E> = {
  readonly ending: { readonly event: Ev["_tag"] };
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- a phantom type: the gesture the map reads and the fields it builds, or null to send nothing
  readonly "~maps"?: (value: E, context: never) => PayloadsOf<Ev> | null;
};

/**
 * The per-row `{ send, also }` form: what Flow sends, and the user's own code for the row, run
 * first; `also` alone sends nothing and declares nothing.
 */
export type Kept<Ev extends Tagged, E> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: `also` alone sends nothing
  readonly send?: Ev | Built<Ev, E>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: `also` is the user's optional code
  readonly also?: (e: E) => void;
};

// A fixed event has no `send` or `also`: said here, so a `{ send }` row is typed by Kept alone
// even while the actor's events are still being inferred.
type Fixed<Ev> = Ev & { readonly send?: never; readonly also?: never };

/**
 * One row of `handle`: a fixed event of the actor, a built one, or `{ send, also }`.
 */
export type Row<Ev extends Tagged, E> = Fixed<Ev> | Built<Ev, E> | Kept<Ev, E>;

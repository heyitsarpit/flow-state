import { Option, Predicate } from "effect";
import type { Values } from "./compiled-slots.ts";

/**
 * How a snapshot reads entity records: a record's view by its entity id and key, a picked set of
 * fields, or none to read all; and a domain read's answer by its domain entry and input.
 */
export type EntityReader = {
  readonly rev: number;
  // FLOW_STATE_ALLOW_UNKNOWN: a record's view has the type its entity's face states.
  readonly record: (
    entity: string,
    key: Values,
    pick: Option.Option<ReadonlyArray<string>>,
  ) => unknown;
  // FLOW_STATE_ALLOW_UNKNOWN: an answer's view has the type its domain read's face states.
  readonly answer: (domain: string, entry: string, input: Values) => unknown;
};

// Each snapshot's reader, off the snapshot itself: a snapshot is compared and frozen as data.
const readers = new WeakMap<WeakKey, EntityReader>();

/**
 * Gives a snapshot its entity reader.
 */
export const withEntityReader = <S extends WeakKey>(snapshot: S, reader: EntityReader) => {
  readers.set(snapshot, reader);

  return snapshot;
};

/**
 * The entity reader a snapshot carries, when it carries one.
 */
// FLOW_STATE_ALLOW_UNKNOWN: any value a public reader is handed as a snapshot.
export const entityReaderOf = (snapshot: unknown) =>
  Predicate.isObject(snapshot)
    ? Option.fromUndefinedOr(readers.get(snapshot))
    : Option.none<EntityReader>();

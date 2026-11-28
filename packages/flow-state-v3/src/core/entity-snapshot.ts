import { Option, Predicate } from "effect";
import type { Values } from "./compiled-slots.ts";

/**
 * The key a published snapshot keeps its entity reader under, off its public face: a registered
 * symbol, so `Entity.get` reads a snapshot without importing the host.
 */
export const EntityReaderId: unique symbol = Symbol.for("flow-state/EntityReader");

/**
 * How a snapshot reads entity records: a record's view by its entity id and key, a picked set of
 * fields, or none to read all; and a domain read's answer by its domain entry and input.
 */
export type EntityReader = {
  // FLOW_STATE_ALLOW_UNKNOWN: a record's view has the type its entity's face states.
  readonly record: (entity: string, key: Values, pick: Option.Option<ReadonlyArray<string>>) => unknown;
  // FLOW_STATE_ALLOW_UNKNOWN: an answer's view has the type its domain read's face states.
  readonly answer: (domain: string, entry: string, input: Values) => unknown;
};

/**
 * The entity reader a snapshot carries, when it carries one.
 */
// FLOW_STATE_ALLOW_UNKNOWN: any value a public reader is handed as a snapshot.
export const entityReaderOf = (snapshot: unknown) =>
  Predicate.hasProperty(snapshot, EntityReaderId) && isReader(snapshot[EntityReaderId])
    ? Option.some(snapshot[EntityReaderId])
    : Option.none<EntityReader>();

// FLOW_STATE_ALLOW_UNKNOWN: a value read from a snapshot's reader key.
const isReader = (value: unknown): value is EntityReader =>
  Predicate.hasProperty(value, "record") &&
  Predicate.isFunction(value.record) &&
  Predicate.hasProperty(value, "answer") &&
  Predicate.isFunction(value.answer);

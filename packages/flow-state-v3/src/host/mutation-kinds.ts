/**
 * The mutations of a stored text, one per item of the records' alphabet: per key, per envelope,
 * per shape node, per relation and per reference row. `Fake.storage.mutate(kind)` applies one to
 * the run's store.
 */
export const MUTATION_KINDS = [
  "deleteKey",
  "copyToOwner",
  "swapKindPrefix",
  "changeName",
  "localName",
  "formatPlusOne",
  "formatZero",
  "formatNull",
  "formatString",
  "formatFraction",
  "formatAbsent",
  "shapeChanged",
  "shapeAbsent",
  "extraField",
  "deleteField",
  "addField",
  "nullField",
  "swapType",
  "emptyCollection",
  "attemptTwice",
  "workBesideLegacy",
  "emptyLaneEntry",
  "restHoldsKey",
  "nameAbsent",
  "leafUnreadable",
  "machineUndeclared",
  "machineLazy",
] as const;

/**
 * One kind of {@link MUTATION_KINDS}.
 */
export type MutationKind = (typeof MUTATION_KINDS)[number];

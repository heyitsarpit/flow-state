import { Data, type Option, type Schema } from "effect";
import type { Slot, Values } from "./compiled-slots.ts";

/**
 * An entity as the store reads it: its id, its fields in declared order, its primary key, its
 * version field, and the codecs its records and keys are checked and saved with.
 *
 * **Details**
 *
 * `valueFields` are the fields a saved record holds: every field but the primary key's.
 * `optional` names the fields a row may omit. `keyText` is the key's canonical text: the primary
 * key's fields in name order as JSON, as a read's key is written.
 */
export type EntityMeta = {
  readonly id: string;
  readonly fields: ReadonlyArray<string>;
  readonly primaryKey: ReadonlyArray<string>;
  readonly version: Option.Option<string>;
  readonly valueFields: ReadonlyArray<string>;
  readonly optional: ReadonlySet<string>;
  // FLOW_STATE_ALLOW_UNKNOWN: each field's Schema, as the entity declares it.
  readonly schemas: Readonly<Record<string, Schema.Codec<unknown, unknown>>>;
  // FLOW_STATE_ALLOW_UNKNOWN: each field's JSON codec, the form a saved record holds.
  readonly json: Readonly<Record<string, Schema.Codec<unknown, unknown>>>;
  readonly keyText: Slot<(values: Values) => Option.Option<string>>;
  // The key's canonical text read back as its values.
  readonly key: Schema.Codec<Values, string>;
};

/**
 * One field of a predicted patch: a value, or a function of the field's confirmed record beneath
 * and the write's input.
 */
export type FieldPatch = Data.TaggedEnum<{
  // FLOW_STATE_ALLOW_UNKNOWN: a patched value has its field's type, checked by the entity's Schema.
  Value: { value: unknown };
  // FLOW_STATE_ALLOW_UNKNOWN: the record beneath and the input are the application's values.
  Compute: { compute: (beneath: Values, input: unknown) => unknown };
}>;

/**
 * Constructors and matchers for {@link FieldPatch}.
 */
export const FieldPatch = Data.taggedEnum<FieldPatch>();

/**
 * What a domain says about records: a predicted patch or delete, a confirmed delete with its
 * version, or a pushed change, a partial delta or a whole row.
 */
export type Instruction = Data.TaggedEnum<{
  Patch: {
    entity: string;
    keys: ReadonlyArray<Values>;
    fields: ReadonlyArray<readonly [string, FieldPatch]>;
  };
  // FLOW_STATE_ALLOW_UNKNOWN: a version has its version field's type.
  Delete: { entity: string; key: Values; version: Option.Option<unknown> };
  Delta: { entity: string; key: Values; fields: Values };
  Row: { entity: string; record: Values };
}>;

/**
 * Constructors and matchers for {@link Instruction}.
 */
export const Instruction = Data.taggedEnum<Instruction>();

/**
 * One side of a condition: a record's field, a read's input, or a constant.
 */
export type Operand = Data.TaggedEnum<{
  Field: { field: string };
  Input: { name: string };
  // FLOW_STATE_ALLOW_UNKNOWN: a constant has the type of the field it is compared with.
  Constant: { value: unknown };
}>;

/**
 * Constructors and matchers for {@link Operand}.
 */
export const Operand = Data.taggedEnum<Operand>();

/**
 * How two operands compare.
 */
export type Comparison = "eq" | "gt" | "gte" | "lt" | "lte";

/**
 * A list read's condition, as data: the store evaluates it three-valued, Yes, No or Maybe.
 */
export type Where = Data.TaggedEnum<{
  And: { terms: ReadonlyArray<Where> };
  Or: { terms: ReadonlyArray<Where> };
  Not: { term: Where };
  Compare: { op: Comparison; left: Operand; right: Operand };
  OneOf: { left: Operand; values: Operand };
  Contains: { left: Operand; value: Operand };
  Between: { left: Operand; low: Operand; high: Operand };
  Overlaps: { left: Operand; low: Operand; high: Operand };
  IsNull: { left: Operand };
  ServerMatches: { input: Operand };
}>;

/**
 * Constructors and matchers for {@link Where}.
 */
export const Where = Data.taggedEnum<Where>();

/**
 * One term of a record order: a field, ascending or descending.
 */
export type OrderTerm = { readonly field: string; readonly direction: "asc" | "desc" };

/**
 * A record order: its terms, ending on the primary key.
 */
export type OrderSpec = { readonly entity: string; readonly terms: ReadonlyArray<OrderTerm> };

/**
 * How a list read's answer moves with its records: one record, a set, a list in the store's order,
 * a list in the server's order, or a value the server derives from records.
 */
export type ReadKind = "one" | "unorderedList" | "orderedList" | "serverRankedList" | "derived";

/**
 * A domain's read: how its answer names records of its entity, and what changes it.
 *
 * **Details**
 *
 * `records` takes the lookup's output and input and gives the records it carries, in order; a
 * `derived` read carries none. `byKey` names the one record a `.one` loader reads, and `gone` the
 * failure tag that says the record is gone. `pagedBy` names the cursor input and how the next
 * cursor is read from a page.
 */
export type DomainRead = {
  readonly domain: string;
  readonly entry: string;
  readonly contract: string;
  readonly entity: EntityMeta;
  readonly kind: ReadKind;
  // FLOW_STATE_ALLOW_UNKNOWN: a lookup's output and input are the contract's own.
  readonly records: Slot<(context: { output: unknown; input: Values }) => ReadonlyArray<Values>>;
  readonly where: Option.Option<Where>;
  readonly order: Option.Option<OrderSpec>;
  readonly pagedBy: Option.Option<{
    readonly field: string;
    // FLOW_STATE_ALLOW_UNKNOWN: a lookup's output and the next cursor are the contract's own.
    readonly next: Slot<(context: { output: unknown; input: Values }) => unknown>;
  }>;
  readonly byKey: Option.Option<Slot<(context: { input: Values }) => Values>>;
  readonly gone: Option.Option<string>;
  readonly unaffectedBy: ReadonlyArray<string>;
  readonly ignoring: ReadonlyArray<string>;
  readonly derivedFrom: ReadonlyArray<string>;
};

/**
 * A domain's write: what its success answers with, and what it predicts and confirms.
 */
export type DomainWrite = {
  readonly domain: string;
  readonly entry: string;
  readonly contract: string;
  readonly output: Option.Option<{
    readonly entity: EntityMeta;
    // FLOW_STATE_ALLOW_UNKNOWN: a commit's output and input are the contract's own.
    readonly records: Slot<(context: { output: unknown; input: Values }) => ReadonlyArray<Values>>;
  }>;
  readonly predicts: Option.Option<
    Slot<(context: { input: Values }) => Instruction | ReadonlyArray<Instruction>>
  >;
  readonly confirms: Option.Option<
    // FLOW_STATE_ALLOW_UNKNOWN: a commit's output is the contract's own.
    Slot<(context: { input: Values; output: unknown }) => Instruction | ReadonlyArray<Instruction>>
  >;
  readonly guarded: boolean;
  readonly entities: ReadonlyArray<EntityMeta>;
};

/**
 * A domain's listen: how a stream's items become record changes, and which answers it covers.
 */
export type DomainListen = {
  readonly domain: string;
  readonly entry: string;
  readonly contract: string;
  readonly entities: ReadonlyArray<EntityMeta>;
  // FLOW_STATE_ALLOW_UNKNOWN: a stream item is the contract's own.
  readonly map: Slot<(item: unknown) => Instruction | ReadonlyArray<Instruction>>;
  readonly covers: Option.Option<Where>;
};

/**
 * One entry of a domain, as the core reads it.
 */
export type DomainEntry = Data.TaggedEnum<{
  Read: { read: DomainRead };
  Write: { write: DomainWrite };
  Listen: { listen: DomainListen };
}>;

/**
 * Constructors and matchers for {@link DomainEntry}.
 */
export const DomainEntry = Data.taggedEnum<DomainEntry>();

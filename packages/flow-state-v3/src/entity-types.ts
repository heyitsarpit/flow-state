import type { Schema } from "effect";
import type { Fields, StructType } from "./contract-types.ts";
import type { Branded } from "./made.ts";

/**
 * A field's value type.
 */
export type FieldType<F extends Fields, K> = K extends keyof F ? Schema.Schema.Type<F[K]> : never;

/**
 * A primary key as an entity names it: one field, or a tuple of fields, normalized to a tuple.
 */
export type KeyTuple<PK> = PK extends string ? readonly [PK] : PK;

// Whether a field's type takes a string, as the runtime's check of a version or an order term
// reads it: any union with a string, or an unknown.
type TakesString<T> = unknown extends T
  ? true
  : [Extract<T, string>] extends [never]
    ? false
    : true;

/**
 * The fields of an entity that may be its version: a field outside the primary key whose type
 * takes no string (a number, a Date or a bigint).
 */
export type VersionField<F extends Fields, PK extends string> = {
  readonly [K in keyof F & string]: K extends PK
    ? never
    : TakesString<FieldType<F, K>> extends true
      ? never
      : K;
}[keyof F & string];

// The fields outside the primary key that take a string: the server's collation orders them, so
// no order may name them.
type StringValueField<F extends Fields, PK extends ReadonlyArray<string>> = {
  readonly [K in keyof F & string]: K extends PK[number]
    ? never
    : TakesString<FieldType<F, K>> extends true
      ? K
      : never;
}[keyof F & string];

/**
 * A record's key: its primary key's fields.
 */
export type EntityKeyOf<F extends Fields, PK extends ReadonlyArray<string>> = Pick<
  StructType<F>,
  PK[number] & keyof StructType<F>
>;

/**
 * A field of a record, as a condition or an order names it.
 */
export type FieldRef<N extends string, T> = Branded<"fieldRef"> & {
  readonly field: N;
  // A phantom type: the field's value type.
  readonly "~type"?: T;
};

/**
 * A read's input field, as a condition names it.
 */
export type InputRef<N extends string, T> = Branded<"inputRef"> & {
  readonly input: N;
  // A phantom type: the input's value type.
  readonly "~type"?: T;
};

/**
 * A record's fields as refs, for conditions and orders; the version is left out of an order.
 */
export type RecordRefs<F extends Fields> = {
  readonly [K in keyof F & string]: FieldRef<K, FieldType<F, K>>;
};

/**
 * One term of a record order.
 */
export type OrderTermOf<N extends string> = Branded<"orderTerm"> & {
  readonly "~field"?: N;
  readonly direction: "asc" | "desc";
};

/**
 * The order builders: `asc` and `desc` of a field.
 */
export type OrderOps = {
  readonly asc: <N extends string, T>(field: FieldRef<N, T>) => OrderTermOf<N>;
  readonly desc: <N extends string, T>(field: FieldRef<N, T>) => OrderTermOf<N>;
};

type NamesOf<O> = O extends ReadonlyArray<OrderTermOf<infer N>> ? N : never;

type LastOf<O> = O extends readonly [...ReadonlyArray<OrderTermOf<string>>, OrderTermOf<infer N>]
  ? N
  : never;

/**
 * Why an order is refused, `never` for a total order: it names no version, orders by a string only
 * on a key field, and ends on the primary key with every key field named.
 */
export type OrderRefusal<O, F extends Fields, PK extends ReadonlyArray<string>, V> = [
  V & NamesOf<O>,
] extends [never]
  ? [StringValueField<F, PK> & NamesOf<O>] extends [never]
    ? [PK[number]] extends [NamesOf<O>]
      ? [LastOf<O>] extends [PK[number]]
        ? never
        : "IncompleteOrderTail"
      : "IncompleteOrderTail"
    : "WrongKind"
  : "VersionInOrder";

// An order's refusal as a rest parameter. Inference of a context-sensitive builder runs in two
// passes; in the first, `O` is still its constraint and has no last term, so it is judged only
// once it is a tuple.
type OrderCheck<O, F extends Fields, PK extends ReadonlyArray<string>, V> = [LastOf<O>] extends [
  never,
]
  ? []
  : [OrderRefusal<O, F, PK, V>] extends [never]
    ? []
    : [refused: OrderRefusal<O, F, PK, V>];

/**
 * A shared record order of one entity, as `Entity.order` makes it.
 */
export type EntityOrder<Id extends string> = Branded<"entityOrder"> & { readonly entity: Id };

/**
 * A predicted change of records: a patch of some fields of one or more records. `I` is the input
 * of the write whose `predicts` returns it.
 */
export type PatchInstruction<Id extends string, I = unknown> = Branded<"instruction"> & {
  readonly _tag: "Patch";
  readonly entity: Id;
  // A phantom type: the input a field function reads.
  readonly "~input"?: (input: I) => void;
};

/**
 * A predicted or confirmed delete of one record.
 */
export type DeleteInstruction<Id extends string> = Branded<"instruction"> & {
  readonly _tag: "Delete";
  readonly entity: Id;
};

/**
 * A pushed change of one record: a delta of some fields with the version, or a whole row.
 */
export type ListenInstruction<Id extends string> = Branded<"instruction"> & {
  readonly _tag: "Delta" | "Row";
  readonly entity: Id;
};

/**
 * Any instruction of one entity.
 */
export type AnyInstruction<Id extends string = string> =
  | PatchInstruction<Id, never>
  | DeleteInstruction<Id>
  | ListenInstruction<Id>;

/**
 * A patch's fields: each non-key, non-version field a value or a function of the record beneath
 * and the write's input.
 */
export type PatchFields<F extends Fields, PK extends ReadonlyArray<string>, V, I> = {
  readonly [K in Exclude<keyof F & string, PK[number] | V>]?:
    | FieldType<F, K>
    | ((beneath: StructType<F>, input: I) => FieldType<F, K>);
};

/**
 * A delta's fields: some non-key fields, with the version.
 */
export type DeltaFields<F extends Fields, PK extends ReadonlyArray<string>, V extends string> = {
  readonly [K in Exclude<keyof F & string, PK[number] | V>]?: FieldType<F, K>;
} & { readonly [K in V & keyof F & string]: FieldType<F, K> };

/**
 * A record as a snapshot reads it: the picked fields, its key, and the status of each field.
 *
 * **Details**
 *
 * - `uncertain`: an unknown write may have changed the record.
 * - `missing`: picked fields the store holds no value of.
 * - `predicted`: fields a write in progress predicts.
 * - `unconfirmed`: fields the server has not confirmed since a write or a gap.
 * - `uncomputed`: predicted fields whose prediction failed, shown as confirmed.
 */
export type EntityView<
  F extends Fields,
  PK extends ReadonlyArray<string>,
  S extends ReadonlyArray<keyof F & string>,
> = Pick<StructType<F>, S[number] & keyof StructType<F>> & {
  readonly key: EntityKeyOf<F, PK>;
  readonly uncertain: boolean;
  readonly missing: ReadonlySet<S[number]>;
  readonly predicted: ReadonlySet<S[number]>;
  readonly unconfirmed: ReadonlySet<S[number]>;
  readonly uncomputed: ReadonlySet<S[number]>;
};

/**
 * A record a confirmed or predicted delete hides.
 */
export type EntityDeleted = { readonly _tag: "Deleted"; readonly uncertain: boolean };

/**
 * What `Entity.get` and a checkpoint's `entity` read of one record: its view, a delete that hides
 * it, or `undefined` for a record the store does not hold.
 */
export type EntityRecordView<
  F extends Fields,
  PK extends ReadonlyArray<keyof F & string>,
  S extends ReadonlyArray<keyof F & string>,
> = EntityView<F, PK, S> | EntityDeleted | undefined;

/**
 * What `Entity.get` reads: a published snapshot.
 */
export type EntitySnapshot = { readonly state: string };

/**
 * An entity: a server record type with its primary key and optional version, the one place its
 * records live in a Runtime.
 */
export type Entity<
  Id extends string,
  F extends Fields,
  PK extends ReadonlyArray<keyof F & string>,
  V extends string,
> = Branded<"entity"> & {
  // A phantom type: the declaration's id, fields, key and version, read covariantly.
  readonly "~entity"?: () => readonly [Id, F, PK, V];
  readonly id: Id;
  readonly primaryKey: PK;
  readonly Record: Schema.Struct<F>;
  readonly Key: Schema.Struct<Pick<F, PK[number]>>;
  readonly Order: { readonly Type: EntityOrder<Id> };
  readonly order: <
    const O extends readonly [
      OrderTermOf<keyof F & string>,
      ...ReadonlyArray<OrderTermOf<keyof F & string>>,
    ],
  >(
    build: (record: RecordRefs<F>, ops: OrderOps) => O,
    ...total: OrderCheck<O, F, PK, V>
  ) => EntityOrder<Id>;
  readonly patch: <I = unknown>(
    key: EntityKeyOf<F, PK> | ReadonlyArray<EntityKeyOf<F, PK>>,
    fields: PatchFields<F, PK, V, I>,
  ) => PatchInstruction<Id, I>;
  readonly delete: {
    (key: EntityKeyOf<F, PK>): DeleteInstruction<Id>;
    (
      key: EntityKeyOf<F, PK>,
      options: { readonly version: FieldType<F, V> },
    ): DeleteInstruction<Id>;
  };
  readonly delta: (key: EntityKeyOf<F, PK>, fields: DeltaFields<F, PK, V>) => ListenInstruction<Id>;
  readonly row: (record: StructType<F>) => ListenInstruction<Id>;
  readonly get: {
    (
      snapshot: EntitySnapshot,
      key: EntityKeyOf<F, PK>,
      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's read: undefined for a record the store does not hold
    ): EntityRecordView<F, PK, ReadonlyArray<keyof F & string>>;
    <const S extends ReadonlyArray<keyof F & string>>(
      snapshot: EntitySnapshot,
      key: EntityKeyOf<F, PK>,
      pick: S,
      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's read: undefined for a record the store does not hold
    ): EntityRecordView<F, PK, S>;
  };
};

/**
 * Any entity: the constraint every word that names an entity takes. It reads only the brand and
 * the declaration, so an entity of any fields fits it.
 */
export type AnyEntity = Branded<"entity"> & {
  readonly id: string;
  // A phantom type: the declaration's id, fields, key and version.
  readonly "~entity"?: () => readonly [string, Fields, ReadonlyArray<string>, string];
};

/**
 * An entity's id.
 */
export type IdOfEntity<E> = E extends { readonly id: infer Id extends string } ? Id : never;

/**
 * An entity's fields.
 */
export type FieldsOf<E> = E extends {
  readonly "~entity"?: () => readonly [string, infer F extends Fields, ...ReadonlyArray<unknown>];
}
  ? F
  : never;

/**
 * An entity's primary key, as a tuple of field names.
 */
export type PrimaryKeyOf<E> = E extends {
  readonly "~entity"?: () => readonly [
    string,
    Fields,
    infer PK extends ReadonlyArray<string>,
    unknown,
  ];
}
  ? PK
  : never;

/**
 * An entity's key: its primary key's fields.
 */
export type KeyOf<E> = EntityKeyOf<FieldsOf<E>, PrimaryKeyOf<E>>;

/**
 * An entity's record type.
 */
export type RecordOf<E> = StructType<FieldsOf<E>>;

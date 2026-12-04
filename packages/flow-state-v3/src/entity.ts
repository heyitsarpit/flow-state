import { Option, Predicate, Record, Result, Schema, SchemaAST, Struct } from "effect";
import { codecsOf } from "./contract-codecs.ts";
import type { Fields } from "./contract-types.ts";
import type { Values } from "./core/compiled-slots.ts";
import { type EntityMeta, FieldPatch, Instruction } from "./core/entity-meta.ts";
import { entityReaderOf } from "./core/entity-snapshot.ts";
import type { CheckReason } from "./core/checks.ts";
import { FieldSchema, intakeWithCause } from "./core/intake.ts";
import { builder, door, entry } from "./entry.ts";
import { slot } from "./handles.ts";
import { flowError, invalid, raise, refuseWithCause } from "./error.ts";
import type {
  AnyEntity,
  Entity,
  FieldRef,
  KeyTuple,
  OrderOps,
  OrderTermOf,
  RecordRefs,
  VersionField,
} from "./entity-types.ts";
import { internalsOf, made, madeOf } from "./made.ts";

export type {
  AnyEntity,
  AnyInstruction,
  DeleteInstruction,
  Entity,
  EntityDeleted,
  EntityKeyOf,
  EntityOrder,
  EntitySnapshot,
  EntityView,
  FieldRef,
  InputRef,
  ListenInstruction,
  OrderTermOf,
  PatchInstruction,
  RecordOf,
  RecordRefs,
} from "./entity-types.ts";

const FIELD_REF = Symbol.for("flow-state/FieldRef");

const INPUT_REF = Symbol.for("flow-state/InputRef");

/**
 * A record's fields as refs a condition or an order reads.
 */
export const fieldRefsOf = (names: ReadonlyArray<string>) =>
  Object.fromEntries(names.map((field) => [field, { [FIELD_REF]: true, field }]));

/**
 * A read's input fields as refs a condition reads.
 */
export const inputRefsOf = (names: ReadonlyArray<string>) =>
  Object.fromEntries(names.map((input) => [input, { [INPUT_REF]: true, input }]));

/**
 * Whether a value is a field ref a record's refs gave.
 */
// FLOW_STATE_ALLOW_UNKNOWN: any operand a condition was given.
export const isFieldRef = (value: unknown): value is { readonly field: string } =>
  Result.getOrElse(
    Result.try(
      () =>
        Predicate.hasProperty(value, FIELD_REF) &&
        Predicate.hasProperty(value, "field") &&
        Predicate.isString(value.field),
    ),
    () => false,
  );

/**
 * Whether a value is an input ref a read's refs gave.
 */
// FLOW_STATE_ALLOW_UNKNOWN: any operand a condition was given.
export const isInputRef = (value: unknown): value is { readonly input: string } =>
  Predicate.hasProperty(value, INPUT_REF) && Predicate.hasProperty(value, "input");

/**
 * The store's reading of an entity a door was given.
 */
export const entityMetaOf = (value: AnyEntity) => internalsOf<EntityMeta>("entity", value);

const EntityConfigSchema = Schema.Struct({
  id: Schema.String,
  fields: Schema.Record(Schema.String, FieldSchema),
  primaryKey: Schema.Union([Schema.String, Schema.Array(Schema.String)]),
  version: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
});

// FLOW_STATE_ALLOW_UNKNOWN: a value a builder was handed, read before it is trusted.
type Held = unknown;

const refuse = (id: string, field: string, reason: CheckReason) =>
  raise(flowError([invalid(["entity", id, field], reason, { name: id })]));

// The owner of every order term: terms belong to no definition.
const ORDER = Symbol.for("flow-state/OrderTerm");

type LazyOrderTerm = () => { readonly field: string; readonly direction: "asc" | "desc" };

const termOf = (direction: "asc" | "desc") =>
  builder(direction, <N extends string, T>(field: FieldRef<N, T>) =>
    made<"orderTerm", { readonly "~field"?: N; readonly direction: "asc" | "desc" }, LazyOrderTerm>(
      "orderTerm",
      ORDER,
      { direction },
      () => {
        if (!isFieldRef(field))
          raise(flowError([invalid(["entity", "order"], "WrongKind", { about: "fieldRef" })]));

        return { field: field.field, direction };
      },
    ),
  );

const decodeOrderTerms = (id: string, built: Held) => {
  if (!Array.isArray(built)) return refuse(id, "order", "WrongKind");

  return built.map((term) =>
    Result.match(madeOf<LazyOrderTerm>("orderTerm")(term, []), {
      onSuccess: (card) => card.internals(),
      onFailure: () => refuse(id, "order", "WrongKind"),
    }),
  );
};

/**
 * Orders a field ascending in {@link Entity.order}.
 *
 * **When to use**
 *
 * Inside `Entity.order((record) => [asc(record.rank), asc(record.id)])`, or via the second
 * parameter's `{ asc, desc }`.
 */
export const asc = termOf("asc");

/**
 * Orders a field descending in {@link Entity.order}.
 *
 * **When to use**
 *
 * Inside `Entity.order((record) => [desc(record.createdAt), asc(record.id)])`, or via the second
 * parameter's `{ asc, desc }`.
 */
export const desc = termOf("desc");

const orderOps: OrderOps = { asc, desc };

// A field patch's function, of the record beneath and the write's input.
const isComputed = (value: Held): value is (beneath: Values, input: Held) => Held =>
  Predicate.isFunction(value);

const fieldPatchOf = (value: Held) =>
  isComputed(value)
    ? FieldPatch.Compute({ compute: (beneath, input) => value(beneath, input) })
    : FieldPatch.Value({ value });

// The primary key names fields; the version, when named, is a field outside the key that takes no
// string, since only such a field compares by order.
const checkKeys = (
  id: string,
  fields: Fields,
  primaryKey: ReadonlyArray<string>,
  version: Option.Option<string>,
) => {
  const names = Object.keys(fields);

  if (primaryKey.length === 0) refuse(id, "primaryKey", "MissingField");

  if (primaryKey.some((field) => !names.includes(field))) refuse(id, "primaryKey", "UnknownField");

  Option.map(version, (field) => {
    if (!names.includes(field)) refuse(id, "version", "UnknownField");

    const schema = fields[field];

    if (primaryKey.includes(field) || (schema !== undefined && Schema.is(schema)("")))
      refuse(id, "version", "InvalidVersionField");
  });
};

/**
 * Declares an entity: a server record type with its fields, its primary key and, optionally, the
 * field the server bumps on every change.
 *
 * **When to use**
 *
 * Once per record type, in a `*.entities.ts` file; domains name it in their reads, writes and
 * listens, and a Runtime keeps one confirmed copy of each record.
 *
 * **Details**
 *
 * `primaryKey` and `version` name fields; the version is a number, Date or bigint field outside the
 * key. The face carries `Record` and `Key` Schemas, `order` for list reads, `patch` and `delete`
 * for predictions, `delta` and `row` for pushed changes, and `get` to read a record from a
 * snapshot.
 *
 * @example
 * ```ts
 * const Card = entity({
 *   id: "Kanban/Card",
 *   fields: { id: Schema.String, title: Schema.String, revision: Schema.Number },
 *   primaryKey: "id",
 *   version: "revision",
 * })
 * const title = (card: typeof Card.Record.Type) => card.title
 * ```
 */
export const entity = door<
  // RETURN_TYPE: the entity's face keeps its id, fields, key and version for every builder.
  <
    const Id extends string,
    const F extends Fields,
    const PK extends (keyof F & string) | readonly [keyof F & string, ...Array<keyof F & string>],
    const V extends VersionField<F, PK extends string ? PK : PK[number]> = never,
  >(config: {
    readonly id: Id;
    readonly fields: F;
    readonly primaryKey: PK;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an entity without a version is compared by position
    readonly version?: V;
  }) => Entity<Id, F, KeyTuple<PK>, V>
>("entity", (raw: Held) => {
  const parsed = intakeWithCause(EntityConfigSchema, raw, [], "entity");

  if (Result.isFailure(parsed))
    return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

  const config = parsed.success.value;
  const { id, fields } = config;

  if (id === "") refuse(id, "id", "MissingField");

  const names = Object.keys(fields);

  const primaryKey = Predicate.isString(config.primaryKey)
    ? [config.primaryKey]
    : config.primaryKey;

  const version = Option.fromUndefinedOr(config.version);

  checkKeys(id, fields, primaryKey, version);

  const codecs = codecsOf(fields, primaryKey);
  const valueFields = names.filter((n) => !primaryKey.includes(n));

  const meta: EntityMeta = {
    id,
    fields: names,
    primaryKey,
    version,
    valueFields,
    optional: new Set(
      names.filter((n) => SchemaAST.isOptional(fields[n]?.ast ?? Schema.Never.ast)),
    ),
    schemas: fields,
    json: Record.map(fields, (f) => Schema.toCodecJson(f)),
    keyText: slot(`entity.${id}.keyText`, codecs.textOfKey),
    key: codecs.face.keyText,
  };

  const keyOf = (key: Values) => Struct.pick(key, primaryKey);

  const face = {
    id,
    primaryKey,
    version: Option.getOrUndefined(version),
    Record: Schema.Struct(fields),
    Key: Schema.Struct(Struct.pick(fields, primaryKey)),
    Order: {},
    order: entry(
      `${id}.order`,
      (build: (record: Values, ops: OrderOps) => ReadonlyArray<OrderTermOf<string>>) => {
        const terms = decodeOrderTerms(id, build(fieldRefsOf(names), orderOps));

        const last = terms.at(-1);
        const named = new Set(terms.map((t) => t.field));

        if (
          last === undefined ||
          !primaryKey.includes(last.field) ||
          primaryKey.some((k) => !named.has(k))
        )
          refuse(id, "order", "IncompleteOrderTail");

        if (Option.exists(version, (v) => named.has(v))) refuse(id, "order", "VersionInOrder");

        // A field that takes a string orders by the server's collation, which the store cannot
        // check: only key fields may.
        for (const t of terms) {
          const schema = fields[t.field];

          if (!primaryKey.includes(t.field) && schema !== undefined && Schema.is(schema)(""))
            refuse(id, "order", "WrongKind");
        }

        return { entity: id, terms };
      },
    ),
    patch: entry(`${id}.patch`, (key: Values | ReadonlyArray<Values>, patch: Values) => {
      if (Option.exists(version, (v) => Object.hasOwn(patch, v)))
        refuse(id, "patch", "VersionInPatch");

      return Instruction.Patch({
        entity: id,
        keys: (Array.isArray(key) ? key : [key]).map(keyOf),
        fields: Object.entries(patch).map(
          ([field, value]) => [field, fieldPatchOf(value)] as const,
        ),
      });
    }),
    delete: entry(
      `${id}.delete`,
      (key: Values, ...options: ReadonlyArray<{ readonly version: Held }>) =>
        Instruction.Delete({
          entity: id,
          key: keyOf(key),
          version: Option.map(Option.fromUndefinedOr(options[0]), (o) => o.version),
        }),
    ),
    delta: entry(`${id}.delta`, (key: Values, patch: Values) =>
      Instruction.Delta({ entity: id, key: keyOf(key), fields: patch }),
    ),
    row: entry(`${id}.row`, (record: Values) => Instruction.Row({ entity: id, record })),
    get: entry(
      `${id}.get`,
      (snapshot: Held, key: Values, ...pick: ReadonlyArray<ReadonlyArray<string>>) =>
        Option.match(entityReaderOf(snapshot), {
          onNone: () => undefined,
          onSome: (reader) => reader.record(id, keyOf(key), Option.fromUndefinedOr(pick[0])),
        }),
    ),
  };

  return made("entity", Symbol(id), face, meta);
});

export type { RecordRefs as EntityRecordRefs };

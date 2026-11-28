import { Option, Predicate, Record, Schema, SchemaAST, Struct } from "effect";
import { codecsOf } from "./contract.ts";
import type { Fields } from "./contract-types.ts";
import type { Values } from "./core/compiled-slots.ts";
import { type EntityMeta, FieldPatch, Instruction } from "./core/entity-meta.ts";
import { entityReaderOf } from "./core/entity-snapshot.ts";
import type { CheckReason } from "./core/checks.ts";
import { door, entry } from "./entry.ts";
import { slot } from "./handles.ts";
import { flowError, invalid, raise } from "./error.ts";
import type {
  Entity,
  KeyTuple,
  OrderOps,
  OrderTermOf,
  RecordRefs,
  VersionField,
} from "./entity-types.ts";
import { internalsOf, made } from "./made.ts";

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
  Predicate.hasProperty(value, FIELD_REF) && Predicate.hasProperty(value, "field");

/**
 * Whether a value is an input ref a read's refs gave.
 */
// FLOW_STATE_ALLOW_UNKNOWN: any operand a condition was given.
export const isInputRef = (value: unknown): value is { readonly input: string } =>
  Predicate.hasProperty(value, INPUT_REF) && Predicate.hasProperty(value, "input");

/**
 * The store's reading of an entity a door was given.
 */
export const entityMetaOf = (value: Entity<string, Fields, ReadonlyArray<string>, string>) =>
  internalsOf<EntityMeta>("entity", value);

type EntityConfig = {
  readonly id: string;
  readonly fields: Fields;
  readonly primaryKey: string | ReadonlyArray<string>;
  readonly version?: string | undefined;
};

const refuse = (id: string, field: string, reason: CheckReason) =>
  raise(flowError([invalid(["entity", id, field], reason, { name: id })]));

const orderOps: OrderOps = {
  asc: (field) => ({ field: field.field, direction: "asc" }) as never,
  desc: (field) => ({ field: field.field, direction: "desc" }) as never,
};

// FLOW_STATE_ALLOW_UNKNOWN: a field's patch, a value or a function of the record beneath.
const fieldPatchOf = (value: unknown) =>
  Predicate.isFunction(value)
    ? FieldPatch.Compute({ compute: (beneath, input) => value(beneath, input) })
    : FieldPatch.Value({ value });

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
>("entity", (config: EntityConfig) => {
  const { id, fields } = config;

  if (!Predicate.isString(id) || id === "") refuse(String(id), "id", "MissingField");

  const names = Object.keys(fields);

  const primaryKey = Predicate.isString(config.primaryKey)
    ? [config.primaryKey]
    : config.primaryKey;

  if (primaryKey.length === 0) refuse(id, "primaryKey", "MissingField");

  for (const field of primaryKey)
    if (!names.includes(field)) refuse(id, "primaryKey", "UnknownField");

  const version = Option.fromUndefinedOr(config.version);

  if (Option.isSome(version)) {
    if (!names.includes(version.value)) refuse(id, "version", "UnknownField");

    if (primaryKey.includes(version.value)) refuse(id, "version", "InvalidVersionField");

    const schema = fields[version.value];

    // A string version is refused: only a field that takes no string compares by order.
    if (schema !== undefined && Schema.is(schema)("")) refuse(id, "version", "InvalidVersionField");
  }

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
        const terms = build(fieldRefsOf(names), orderOps).map((t) => ({
          field: t.field,
          direction: t.direction,
        }));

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
    delete: entry(`${id}.delete`, (key: Values, options?: { readonly version?: unknown }) =>
      Instruction.Delete({
        entity: id,
        key: keyOf(key),
        version: Option.fromUndefinedOr(options?.version),
      }),
    ),
    delta: entry(`${id}.delta`, (key: Values, patch: Values) =>
      Instruction.Delta({ entity: id, key: keyOf(key), fields: patch }),
    ),
    row: entry(`${id}.row`, (record: Values) => Instruction.Row({ entity: id, record })),
    get: entry(
      `${id}.get`,
      // FLOW_STATE_ALLOW_UNKNOWN: a snapshot handed to a public reader.
      (snapshot: unknown, key: Values, pick?: ReadonlyArray<string>) =>
        Option.match(entityReaderOf(snapshot), {
          onNone: () => undefined,
          onSome: (reader) => reader.record(id, keyOf(key), Option.fromUndefinedOr(pick)),
        }),
    ),
  };

  return made("entity", Symbol(id), face, meta);
});

export type { RecordRefs as EntityRecordRefs };

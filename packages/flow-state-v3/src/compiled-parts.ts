import { Option, Result, Schema, SchemaAST } from "effect";
import { walkerOf } from "./core/boundary.ts";
import {
  type Commit,
  type EndingContext,
  type EventEntry,
  type Field,
  type Lookup,
  type Mapping,
  Operation,
  type OperationWalk,
  type Reaction,
  type SavedCodec,
  type ServiceKeys,
  Source,
  type Values,
  type Writes,
} from "./core/compiled.ts";
import { isPlainCallback } from "./core/intake.ts";
import {
  type Bound,
  type BoundInternals,
  dataKeyOf,
  type ErasedUnknown,
  type Fields,
  isUnknownRecord,
} from "./contract.ts";
import { internalsOf, isMade } from "./made.ts";
import { defect } from "./core/defect.ts";
import { isUncertain } from "./config.ts";
import {
  initialInternals,
  isInitial,
  isInput,
  isPrivate,
  pureDefault,
  schemaOfField,
  unwrapPrivate,
} from "./construction.ts";
import { declarationOf } from "./declaration-of.ts";
import type { AnyDefinition, EventFields } from "./definition.ts";
import { admissionOf, endingOf, structOf } from "./events.ts";
import { slot } from "./handles.ts";
import type { Field as FieldMarker } from "./flow.ts";

// RETURN_TYPE: the Compiled Mapping shape.
export const mappingOf = (
  // FLOW_STATE_ALLOW_UNKNOWN: an ending its owner's decode checked is an event token or a mapping.
  ending: unknown,
  slot: string,
): Mapping => {
  const read = endingOf(ending);

  return {
    event: Option.getOrElse(
      Option.map(read, (e) => e.event),
      () => "",
    ),
    from: Option.map(
      Option.flatMap(read, (e) => e.from),
      (map) => ({
        slot,
        // FLOW_STATE_ALLOW_UNKNOWN: an ending's value is the call's own; its mapper is written for it.
        run: (value: unknown, context: EndingContext) => map(value, context),
      }),
    ),
  };
};

const inputNamesOf = (input: Schema.Codec<Values, Values>) => {
  const ast = SchemaAST.toType(input.ast);

  return SchemaAST.isObjects(ast) ? ast.propertySignatures.map((p) => String(p.name)) : [];
};

// RETURN_TYPE: the Compiled OperationWalk shape.
const operationWalkOf = (bound: Bound): OperationWalk => ({
  input: walkerOf(bound.inputJson),
  keyText: internalsOf<BoundInternals>("bound", bound).textOfKey,
});

// FLOW_STATE_ALLOW_UNKNOWN: an authored unknown record entry is validated by construction findings.
const optionalMapping = (ending: unknown, place: string) =>
  isMade("ignore")(ending) ? Option.none<Mapping>() : Option.some(mappingOf(ending, place));

const unknownRoutesOf = (raw: ErasedUnknown, place: string) => {
  if (isMade("ignore")(raw)) return { tags: new Map(), otherwise: Option.none() };

  if (!isUnknownRecord(raw))
    return { tags: new Map(), otherwise: Option.some(mappingOf(raw, place)) };

  const tags = new Map<string, Option.Option<Mapping>>();
  let otherwise: Option.Option<Mapping> = Option.none();

  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;

    const mapped = optionalMapping(value, `${place}.${key}`);

    if (key === "otherwise") otherwise = mapped;
    else tags.set(key, mapped);
  }

  return { tags, otherwise };
};

export const operationOf = (name: string, bound: Bound) => {
  const failure = new Map(
    Object.entries(bound.failure).map(([tag, ending]) => [
      tag,
      optionalMapping(ending, `operations.${name}.failure.${tag}`),
    ]),
  );

  const shared = {
    name,
    contract: bound.contract,
    keyFields: bound.key,
    inputFields: inputNamesOf(bound.input),
    key: bound.keyText,
    input: bound.input,
    inputJson: bound.inputJson,
    walk: operationWalkOf(bound),
    success: mappingOf(bound.success, `operations.${name}.${dataKeyOf(bound)}`),
    failure,
  };

  const place = `operations.${name}.call`;
  const internals = internalsOf<BoundInternals>("bound", bound);
  const services = slot<() => ServiceKeys>(`operations.${name}.services`, () => internals.services);

  if (internals.kind === "read")
    return Operation.Read({
      ...shared,
      services,
      staleTime: internals.staleTime,
      gcTime: internals.gcTime,
      persisted: Option.isSome(internals.saved),
      // A read kept no time once unheld is never installed, so it is never saved.
      saved: Option.map(
        Option.filter(internals.saved, () => internals.gcTime > 0),
        (codec) => ({
          encode: slot<SavedCodec["encode"]>(`operations.${name}.output`, codec.encode),
          decode: slot<SavedCodec["decode"]>(`operations.${name}.output`, codec.decode),
        }),
      ),
      call: slot<Lookup>(place, internals.call),
    });

  return bound.kind === "write"
    ? Operation.Write({
        ...shared,
        services,
        call: slot<Commit>(place, internals.call),
        writes: Option.map(internals.writes, (writes) =>
          slot<Writes>(`operations.${name}.writes`, writes),
        ),
        idempotency: internals.idempotency,
        concurrency: bound.concurrency,
        notSent: Option.flatMap(bound.notSent, (ending) =>
          optionalMapping(ending, `operations.${name}.notSent`),
        ),
        unknown: unknownRoutesOf(bound.unknown, `operations.${name}.unknown`),
      })
    : defect(`the read ${name} holds a write's call`);
};

// RETURN_TYPE: the Compiled Source each start becomes.
const sourceOf = (marked: FieldMarker): Source => {
  if (isInput(marked)) return Source.Input();

  return isInitial(marked)
    ? Source.Constant({ value: initialInternals(marked).value })
    : Source.Optional();
};

// RETURN_TYPE: the Compiled shape this part builds.
export const fieldOf = (name: string, raw: FieldMarker): Field => {
  const marked = unwrapPrivate(raw);
  const schema = schemaOfField(raw);

  const source = sourceOf(marked);
  const json = Schema.toCodecJson(schema);
  const walk = walkerOf(json);

  return {
    name,
    schema,
    json,
    walk,
    source,
    private: isPrivate(raw),
    is: walk.is,
    fallback: Option.flatten(pureDefault(schema.ast)),
  };
};

export const memoryCodec = (fields: ReadonlyArray<Field>) =>
  structOf(Object.fromEntries(fields.map((f) => [f.name, f.schema])));

export const eventsOf = (definition: AnyDefinition) => {
  // RETURN_TYPE: the Compiled shape this part builds.
  const entry = (tag: string, fields: EventFields, isPublic: boolean): EventEntry => ({
    ...admissionOf(definition, tag, fields),
    public: isPublic,
    uncertain: isUncertain(fields),
  });

  const declaration = declarationOf(definition);

  return new Map([
    ...Object.entries(declaration.events).map(([tag, f]) => [tag, entry(tag, f, true)] as const),
    ...Object.entries(declaration.internalEvents).map(
      ([tag, f]) => [tag, entry(tag, f, false)] as const,
    ),
  ]);
};

// FLOW_STATE_ALLOW_UNKNOWN: a reaction's values, typed by its slot.
type When = (current: unknown, previous: unknown, extra: { readonly memory: Values }) => boolean;

/**
 * Compiles one `onContext` or `onProps` reaction at its path for `Compiled`.
 */
// RETURN_TYPE: the Compiled shape this part builds.
export const reactionOf = (reaction: {
  readonly slot: string;
  readonly at: ReadonlyArray<string | number>;
  // FLOW_STATE_ALLOW_UNKNOWN: untrusted change spec field filtered to plain callbacks here.
  readonly when: Option.Option<unknown>;
  // FLOW_STATE_ALLOW_UNKNOWN: untrusted event mapping decoded by mappingOf.
  readonly event: Option.Option<unknown>;
}): Reaction => {
  const place = reaction.at.join(".");

  return {
    slot: reaction.slot,
    when: Option.map(Option.filter(reaction.when, isPlainCallback), (w) =>
      slot<When>(`${place}.when`, w),
    ),
    event: mappingOf(Option.getOrUndefined(reaction.event), `${place}.event`),
  };
};

/**
 * Compiles a definition's `props` field checks and default struct values for `Compiled`.
 */
export const propsEntryOf = (props: Fields) => ({
  checks: new Map(
    Object.entries(props).map(([name, schema]) => [
      name,
      // FLOW_STATE_ALLOW_UNKNOWN: a value a host gives a prop, checked by the prop's Schema.
      slot<(value: unknown) => boolean>(`props.${name}`, Schema.is(Schema.toType(schema))),
    ]),
  ),
  defaults: Result.getOrElse(Schema.decodeUnknownResult(Schema.Struct(props))({}), () => ({})),
});

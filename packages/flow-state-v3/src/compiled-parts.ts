import { Option, Predicate, Result, Schema, SchemaAST } from "effect";
import { walkerOf } from "./core/boundary.ts";
import {
  type Commit,
  type EndingContext,
  type EventEntry,
  type Field,
  isSeries,
  type Lookup,
  type Mapping,
  Operation,
  type OperationWalk,
  type Reaction,
  ReconnectSchedule,
  type SavedCodec,
  type ServiceKeys,
  Source,
  type StreamCatchUp,
  type StreamSubscribe,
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

const hasNumberProp = <K extends string>(
  // FLOW_STATE_ALLOW_UNKNOWN: internal normalized backoff dictionary checked by property predicate.
  raw: Record<string, unknown>,
  key: K,
) =>
  Predicate.hasProperty(raw, key) && Predicate.isNumber(raw[key])
    ? Option.some(raw[key])
    : Option.none();

const compileBackoff = (
  // FLOW_STATE_ALLOW_UNKNOWN: normalized internal backoff shape checked field by field.
  raw: Record<string, unknown>,
) => {
  const baseMs = hasNumberProp(raw, "baseMs");
  const factor = hasNumberProp(raw, "factor");
  const maxMs = hasNumberProp(raw, "maxMs");

  if (
    Option.isNone(baseMs) ||
    Option.isNone(factor) ||
    Option.isNone(maxMs) ||
    !Predicate.hasProperty(raw, "attempts")
  )
    return Option.none();

  return Option.some(
    ReconnectSchedule.Backoff({
      baseMs: baseMs.value,
      factor: factor.value,
      maxMs: maxMs.value,
      attempts: Option.isOption(raw.attempts)
        ? Option.filter(raw.attempts, Predicate.isNumber)
        : Option.none(),
    }),
  );
};

// FLOW_STATE_ALLOW_UNKNOWN: internal schedule representation validated at stream contract creation.
const compileReconnectSchedule = (raw: unknown) => {
  if (isSeries(raw)) return ReconnectSchedule.Series({ series: raw });

  if (Predicate.isReadonlyObject(raw)) {
    const backoff = compileBackoff(raw);

    if (Option.isSome(backoff)) return backoff.value;
  }

  return defect("malformed stream reconnect schedule");
};

// FLOW_STATE_ALLOW_UNKNOWN: store-listener streams take an already-validated stream contract value.
export const storeStreamOperationOf = (streamContract: unknown) => {
  if (!Predicate.isObject(streamContract)) return defect("malformed store stream contract");

  const data = internalsOf<{
    readonly id: string;
    readonly input: Schema.Codec<Values, Values>;
    readonly inputJson: Schema.Codec<Values, Values>;
    readonly key: ReadonlyArray<string>;
    readonly keyText: Schema.Codec<Values, string>;
    readonly internals: Extract<BoundInternals, { readonly kind: "stream" }>;
  }>("contract", streamContract);

  const internals = data.internals;

  return Operation.Stream({
    name: data.id,
    contract: data.id,
    keyFields: data.key,
    inputFields: inputNamesOf(data.input),
    key: data.keyText,
    input: data.input,
    inputJson: data.inputJson,
    outputJson: internals.outputJson,
    outputCodec: {
      encode: slot<SavedCodec["encode"]>(
        `operations.${data.id}.output`,
        internals.outputCodec.encode,
      ),
      decode: slot<SavedCodec["decode"]>(
        `operations.${data.id}.output`,
        internals.outputCodec.decode,
      ),
    },
    positionCodec: Option.map(internals.positionCodec, (pc) => ({
      encode: slot<SavedCodec["encode"]>(`operations.${data.id}.position`, pc.encode),
      decode: slot<SavedCodec["decode"]>(`operations.${data.id}.position`, pc.decode),
    })),
    requiresVersion: internals.requiresVersion,
    walk: {
      input: walkerOf(data.inputJson),
      keyText: internals.textOfKey,
    },
    services: slot<() => ServiceKeys>(`operations.${data.id}.services`, () => internals.services),
    delivers: internals.delivers,
    position: internals.position,
    fills: Option.none(),
    subscribe: slot<StreamSubscribe>(`operations.${data.id}.subscribe`, internals.subscribe),
    catchUp: Option.map(internals.catchUp, (fn) =>
      slot<StreamCatchUp>(`operations.${data.id}.catchUp`, fn),
    ),
    reconnect: Option.map(internals.reconnectSchedule, (rawSchedule) => ({
      while: Option.map(internals.reconnectWhile, (fn) =>
        // FLOW_STATE_ALLOW_UNKNOWN: user reconnect error predicate receives unknown feed errors.
        slot<(error: unknown) => boolean>(`operations.${data.id}.reconnect.while`, fn),
      ),
      schedule: Option.some(compileReconnectSchedule(rawSchedule)),
    })),
    idleTimeMs: internals.idleTimeMs,
    value: Option.none(),
    pages: Option.none(),
    missed: new Map(),
    failure: new Map(),
    domain: internals.domain,
  });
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
    failure,
    domain: internalsOf<BoundInternals>("bound", bound).domain,
  };

  const place = `operations.${name}.call`;
  const internals = internalsOf<BoundInternals>("bound", bound);
  const services = slot<() => ServiceKeys>(`operations.${name}.services`, () => internals.services);

  if (bound.kind === "stream" && internals.kind === "stream") {
    const missed = new Map(
      Object.entries(bound.missed).map(([tag, ending]) => [
        tag,
        optionalMapping(ending, `operations.${name}.missed.${tag}`),
      ]),
    );

    const schedule = Option.map(internals.reconnectSchedule, compileReconnectSchedule);

    return Operation.Stream({
      ...shared,
      services,
      outputJson: internals.outputJson,
      outputCodec: {
        encode: slot<SavedCodec["encode"]>(
          `operations.${name}.output`,
          internals.outputCodec.encode,
        ),
        decode: slot<SavedCodec["decode"]>(
          `operations.${name}.output`,
          internals.outputCodec.decode,
        ),
      },
      positionCodec: Option.map(internals.positionCodec, (pc) => ({
        encode: slot<SavedCodec["encode"]>(`operations.${name}.position`, pc.encode),
        decode: slot<SavedCodec["decode"]>(`operations.${name}.position`, pc.decode),
      })),
      requiresVersion: internals.requiresVersion,
      delivers: internals.delivers,
      position: internals.position,
      fills: bound.fills,
      subscribe: slot<StreamSubscribe>(`operations.${name}.subscribe`, internals.subscribe),
      catchUp: Option.map(internals.catchUp, (fn) =>
        slot<StreamCatchUp>(`operations.${name}.catchUp`, fn),
      ),
      reconnect: bound.hasReconnect
        ? Option.some({
            while: Option.map(internals.reconnectWhile, (fn) =>
              // FLOW_STATE_ALLOW_UNKNOWN: user reconnect error predicate receives unknown feed errors.
              slot<(error: unknown) => boolean>(`operations.${name}.reconnect.while`, fn),
            ),
            schedule,
          })
        : Option.none(),
      idleTimeMs: internals.idleTimeMs,
      value: Option.map(bound.value, (ending) => mappingOf(ending, `operations.${name}.value`)),
      pages: Option.map(bound.pages, (ending) => mappingOf(ending, `operations.${name}.pages`)),
      missed,
    });
  }

  if (bound.kind === "stream" || internals.kind === "stream")
    return defect(`the operation ${name} mixes stream and non-stream parts`);

  const success = optionalMapping(bound.success, `operations.${name}.${dataKeyOf(bound)}`);

  if (internals.kind === "read")
    return Operation.Read({
      ...shared,
      success,
      verb: bound.kind === "read" ? bound.verb : defect(`the read ${name} is bound as a write`),
      services,
      staleTime: internals.staleTime,
      gcTime: internals.gcTime,
      persisted: Option.isSome(internals.saved),
      outputJson: internals.outputJson,
      // A read kept no time once unheld is never installed, so it is never saved.
      saved: Option.map(
        Option.filter(internals.saved, () => internals.gcTime > 0),
        (codec) => ({
          encode: slot<SavedCodec["encode"]>(`operations.${name}.output`, codec.encode),
          decode: slot<SavedCodec["decode"]>(`operations.${name}.output`, codec.decode),
        }),
      ),
      call: slot<Lookup>(place, internals.call),
      // FLOW_STATE_ALLOW_UNKNOWN: a written value is checked here, before it is trusted.
      accepts: Option.map(internals.accepts, (is) =>
        slot<(data: unknown) => boolean>(`operations.${name}.output`, is),
      ),
    });

  return bound.kind === "write"
    ? Operation.Write({
        ...shared,
        success,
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
  schema: Schema.Struct(props),
  checks: new Map(
    Object.entries(props).map(([name, schema]) => [
      name,
      // FLOW_STATE_ALLOW_UNKNOWN: a value a host gives a prop, checked by the prop's Schema.
      slot<(value: unknown) => boolean>(`props.${name}`, Schema.is(Schema.toType(schema))),
    ]),
  ),
  defaults: Result.getOrElse(Schema.decodeUnknownResult(Schema.Struct(props))({}), () => ({})),
});

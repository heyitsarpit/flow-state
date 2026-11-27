import { Option, Predicate, Result, Schema } from "effect";
import { walkerOf } from "./core/boundary.ts";
import { intakeWithCause, isPlainCallback } from "./core/intake.ts";
import { nameSchemaOf } from "./core/identity.ts";
import {
  type Compiled,
  type FragmentFacts,
  InternalsId,
  type Reaction,
  type Values,
} from "./core/compiled.ts";
import { definitionInternalsOf } from "./declaration-of.ts";
import { leavingFindings, slotsOf } from "./compile-slots.ts";
import type { AnyDefinition, Machine } from "./definition.ts";
import type { Fields } from "./contract.ts";
import type { BodyTokens, MachineBody } from "./derive.ts";
import { admitBody, AdmittedBody, inDeclarationOrder } from "./config.ts";
import { type Finding, invalid, refuse } from "./error.ts";
import { builder, type Callable, door } from "./entry.ts";
import { internalsOf, type KindOf, made, madeOf, ownerOf } from "./made.ts";
import { endingOf, payloadOf, structOf } from "./events.ts";
import { emitTokensOf } from "./emit-tokens.ts";
import { defect } from "./core/defect.ts";
import { eventsOf, fieldOf, mappingOf, memoryCodec, operationOf } from "./compiled-parts.ts";
import type { ActorId } from "./core/world.ts";
import type { Change } from "./tokens.ts";
import { slotReadsOf } from "./flow.ts";
import { type AnyBody, type BodyFunction, walkOf } from "./compile-body.ts";
import { indexOf } from "./compile-index.ts";
import type { Compile } from "./compile-names.ts";
import { Construction, type MachineInternals, placed } from "./compiled-of.ts";
import { placementFindings, scheduleCodecsOf } from "./compile-schedules.ts";
import { slot } from "./handles.ts";

// A body's keys in the order its findings are reported.
const BODY_KEYS = ["default", "on", "onContext", "states"];

/**
 * What a reaction keeps for the core: the raw change spec captured unread at builder time.
 */
export type ChangeInternals = {
  // FLOW_STATE_ALLOW_UNKNOWN: authored change spec captured unread at builder time; read safely during compilation.
  readonly spec: unknown;
};

// FLOW_STATE_ALLOW_UNKNOWN: a reaction's values, typed by its slot.
type When = (current: unknown, previous: unknown, extra: { readonly memory: Values }) => boolean;

// FLOW_STATE_ALLOW_UNKNOWN: an untrusted change spec field checked inside decodeChangeSpec.
type UntrustedValue = unknown;

// FLOW_STATE_ALLOW_UNKNOWN: a ChangeSpec field, decoded and verified cleanly inside decodeChangeSpec.
const AnySpecField = Schema.Unknown;

const ChangeSpecSchema = Schema.Struct({
  when: Schema.optionalKey(Schema.UndefinedOr(AnySpecField)),
  event: Schema.optionalKey(AnySpecField),
});

const decodeChangeSpec = (
  // FLOW_STATE_ALLOW_UNKNOWN: captured unread by C.slot.change; validated safely once here.
  spec: unknown,
  at: ReadonlyArray<string | number>,
) =>
  Result.match(intakeWithCause(ChangeSpecSchema, spec, at, "change"), {
    onFailure: ({ findings, thrown }) =>
      Result.fail({
        findings: Option.isSome(thrown)
          ? findings
          : ([invalid(at, "WrongKind", { about: "change" })] as const),
        thrown,
      }),
    onSuccess: ({ value }) => {
      const found: Array<Finding> = [];

      if (value.when !== undefined && !isPlainCallback(value.when))
        found.push(invalid([...at, "when"], "WrongKind", { about: "reactionWhen" }));

      if (Option.isNone(endingOf(value.event)))
        found.push(invalid([...at, "event"], "WrongKind", { about: "reactionEvent" }));

      const [first, ...rest] = found;

      if (first !== undefined)
        return Result.fail({ findings: [first, ...rest] as const, thrown: Option.none() });

      return Result.succeed({ when: Option.fromUndefinedOr(value.when), event: value.event });
    },
  });

// The `C` tokens of a definition's slots, one per slot with `.change`, each reaction owned by this
// machine's own owner, so a body's reaction is known to be this machine's.
const changeTokens = (slots: ReadonlyArray<string>, owner: symbol) =>
  Object.fromEntries(
    slots.map((slot) => [
      slot,
      {
        // FLOW_STATE_ALLOW_UNKNOWN: the authored spec, captured unread and decoded with the body.
        change: builder("C.change", (spec: unknown) =>
          made("change", owner, { slot }, { spec } satisfies ChangeInternals),
        ),
      },
    ]),
  );

// A value a body holds whole: a token Flow made, or an Effect value such as a Duration or Schedule,
// known by its callable `pipe`, so a record with a field named `pipe` is still a record.
// FLOW_STATE_ALLOW_UNKNOWN: a token's brand is matched by its key alone, whatever it holds.
type Opaque = { readonly [KindOf]: unknown } | { readonly pipe: Callable };

type KeysOf<T> = T extends unknown ? keyof T : never;

type RecordOf<T> = T extends Opaque | Callable | ReadonlyArray<unknown>
  ? never
  : // oxlint-disable-next-line lint-bomb/no-object-type -- a slot's record may be an interface, such as Effect's Duration input, which no index-signature type matches
    T extends object
    ? T
    : never;

type At<T, K> = T extends unknown ? (K extends keyof T ? Exclude<T[K], undefined> : never) : never;

type ElementOf<T> = T extends ReadonlyArray<infer E> ? E : never;

type ReturnOf<T> = T extends Callable ? ReturnType<T> : never;

// What a misspelt key meets: an object, so the error lands on that key alone and never collapses
// its siblings to never.
type Unknown<K> = { readonly "unknown key": K };

// A returned record's keys checked against the records the slot may return.
// FLOW_STATE_ALLOW_UNKNOWN: a value with no key to check is held to nothing more.
type KeysOnly<R, T> = [T] extends [never]
  ? unknown
  : R extends ReadonlyArray<unknown> | Callable | Opaque
    ? unknown
    : R extends Values
      ? { readonly [K in keyof R]: K extends KeysOf<RecordOf<T>> ? unknown : Unknown<K> }
      : unknown;

// The body as written, with every key its slot lacks marked, at every depth, in every union member,
// and in the records a callback returns. A return is no fresh literal, so TypeScript's own
// excess-key check never runs on a body function's result.
export type Exact<V, T> = unknown extends T
  ? V
  : V extends Opaque
    ? V
    : V extends (...args: infer A) => infer R
      ? (...args: A) => KeysOnly<R, ReturnOf<T>>
      : V extends ReadonlyArray<unknown>
        ? { readonly [I in keyof V]: Exact<V[I], ElementOf<T>> }
        : V extends Values
          ? {
              readonly [K in keyof V]: K extends KeysOf<RecordOf<T>>
                ? Exact<V[K], At<RecordOf<T>, K>>
                : Unknown<K>;
            }
          : V;

// The body function, its result captured as B. A conditional type, so a call that infers D
// instantiates it before checking the body: the returned literal is checked against the
// definition's own tree at every depth, and B against the same tree for keys it lacks.
type BodyOf<D, B> = [D] extends [AnyDefinition]
  ? (tokens: BodyTokens<D>) => [MachineBody<D>] extends [B] ? B : B & Exact<B, MachineBody<D>>
  : never;

// The kinds of a reaction this machine's C made: a when that is no function and an event that is
// no event token, judged with the body's kinds.
const reactionKinds = (
  reactions: ReadonlyArray<UntrustedValue>,
  key: "onContext" | "onProps",
  owner: symbol,
  thrownValues: Array<UntrustedValue>,
) =>
  reactions.flatMap((change, i) =>
    Result.match(madeOf<ChangeInternals>("change", Option.some(owner))(change, [key, i]), {
      onFailure: () => [],
      onSuccess: ({ internals: { spec } }) =>
        Result.match(decodeChangeSpec(spec, [key, i]), {
          onSuccess: () => [],
          onFailure: ({ findings, thrown }) => {
            if (Option.isSome(thrown)) thrownValues.push(thrown.value);

            return findings;
          },
        }),
    }),
  );

// Each reaction's refusal: one this machine's C did not make, an event of another definition or
// one no state handles, and a second reaction of one slot sending one event, since a reaction is
// named by its slot and event and its saved baseline finds it by them.
const reactionFindings = (
  compile: Compile,
  reactions: ReadonlyArray<{
    readonly change: Change;
    readonly at: ReadonlyArray<string | number>;
  }>,
  owner: symbol,
  handles: (tag: string) => boolean,
) => {
  const named = new Set<string>();

  return reactions.flatMap(({ change, at }) => {
    const card = madeOf<ChangeInternals>("change", Option.some(owner))(change, at);

    if (Result.isFailure(card)) return [invalid(at, "ForeignToken", { about: "change" })];

    const decoded = decodeChangeSpec(card.success.internals.spec, at);

    if (Result.isFailure(decoded)) return [];

    const ending = endingOf(decoded.success.event);

    if (Option.isNone(ending)) return [];

    const tag = ending.value.event;
    const name = `${change.slot}.${tag}`;
    const twice = named.has(name);

    named.add(name);

    if (!compile.sends.has(ending.value.token)) return [invalid([...at, "event"], "ForeignToken")];

    if (!handles(tag)) return [invalid([...at, "event"], "UnhandledEvent", { name: tag })];

    if (twice) return [invalid(at, "DuplicateReaction", { name: change.slot, other: tag })];

    return [];
  });
};

// A slot's fragment's operations, each named by the slot's path from its host: the host's lanes,
// rows and entries name them so.
const qualifiedOperations = (slotName: string, fragment: Compiled) =>
  [...fragment.operations].map(
    ([name, operation]) =>
      [`${slotName}.${name}`, { ...operation, name: `${slotName}.${name}` }] as const,
  );

/**
 * What a fragment's compile adds to a machine's: the tokens its body receives beside `S`, `E` and
 * `O` (its exits and callbacks), and its facts, read from the compile and the written body.
 */
export type FragmentExtras = {
  readonly tokens: Values;
  readonly facts: (compile: Compile, body: AnyBody) => FragmentFacts;
};

const isUnknownField = (finding: Finding) =>
  finding.code === "InvalidConfiguration" && finding.details.reason === "UnknownField";

const emptyList: ReadonlyArray<UntrustedValue> = [];

const listField = (value: UntrustedValue, key: string) =>
  Predicate.isObject(value) && Predicate.hasProperty(value, key) && Array.isArray(value[key])
    ? Array.from(value[key], (item: UntrustedValue) => item)
    : emptyList;

const compileReady = (
  definition: AnyDefinition,
  internals: ReturnType<typeof definitionInternalsOf>,
  owner: symbol,
  reactor: symbol,
  propsReactor: symbol,
  extras: Option.Option<FragmentExtras>,
  config: AnyBody,
  bodyErrors: ReadonlyArray<Finding>,
) => {
  const { declaration, tree, tokens, histories } = internals;
  const bodyCauses: Array<UntrustedValue> = [];

  const kinds = inDeclarationOrder(BODY_KEYS, [
    ...bodyErrors,
    ...reactionKinds(config.onContext ?? [], "onContext", reactor, bodyCauses),
    ...reactionKinds(config.onProps ?? [], "onProps", propsReactor, bodyCauses),
    ...placementFindings(declaration.schedules, config),
  ]);

  const [wrongKind, ...moreKinds] = kinds;

  if (wrongKind !== undefined && !kinds.every(isUnknownField))
    return Construction.Refused({
      findings: [wrongKind, ...moreKinds],
      cause: Option.fromUndefinedOr(bodyCauses[0]),
    });

  const compile: Compile = {
    declaration,
    owner,
    top: tree.top,
    nodes: new Map(tree.nodes.map((n) => [n.path, n])),
    tokens,
    histories,
    events: new Set([
      ...Object.keys(declaration.events),
      ...Object.keys(declaration.internalEvents),
    ]),
    sends: new Set(Object.values(definition.E)),
    findings: [],
    causes: bodyCauses,
  };

  const walked = walkOf(compile, config);
  const index = indexOf(walked);
  const slots = slotsOf(compile, definitionInternalsOf(definition).slots, config);
  const fragment = Option.map(extras, (e) => e.facts(compile, config));

  const reactionsAt = (key: "onContext" | "onProps") =>
    (config[key] ?? []).map((change, i) => ({ change, at: [key, i] }));

  const reactions = reactionsAt("onContext");
  const propReactions = reactionsAt("onProps");
  const handled = (tag: string) => index.handledTags.has(tag);

  compile.findings.push(
    ...reactionFindings(compile, reactions, reactor, handled),
    ...reactionFindings(compile, propReactions, propsReactor, handled),
    ...leavingFindings([walked.root, ...walked.nodes.map((n) => n.on)], slots),
  );

  const [found, ...more] = [...kinds, ...compile.findings];

  if (found !== undefined)
    return Construction.Refused({
      findings: [found, ...more],
      cause: Option.fromUndefinedOr(compile.causes[0]),
    });

  const context = Object.entries(declaration.context).flatMap(([name, declared]) =>
    Result.match(slotReadsOf(name, declared), {
      onFailure: () => [],
      onSuccess: ({ provider, reads, select }) => {
        const json = Schema.toCodecJson(declared.schema);

        return [
          [
            name,
            {
              provider: provider.provider,
              reads: reads.map(({ name: read, reader }) => ({ name: read, ...reader.read })),
              json,
              walk: walkerOf(json),
              select: slot<(reads: Values) => unknown>(`context.${name}`, select),
            },
          ] as const,
        ];
      },
    }),
  );

  const fields = Object.entries(declaration.memory).map(([name, raw]) => fieldOf(name, raw));
  const memory = memoryCodec(fields);
  const memoryJson = structOf(Object.fromEntries(fields.map((f) => [f.name, f.json])));

  return Construction.Built({
    compiled: {
      id: definition.id,
      persist: definition.persist,
      initial: index.initial,
      states: index.states,
      root: walked.root,
      rootSchedules: walked.rootSchedules,
      rootPlacements: walked.rootPlacements,
      handledTags: index.handledTags,
      events: eventsOf(definition),
      props: propsEntryOf(declaration.props),
      emits: new Map(
        Object.entries(declaration.emits).map(
          ([name, f]) => [name, { ...payloadOf(f), public: false, uncertain: false }] as const,
        ),
      ),
      memory,
      memoryJson,
      operations: new Map([
        ...Object.entries(declaration.operations).map(
          ([name, bound]) => [name, operationOf(name, bound)] as const,
        ),
        ...slots.flatMap((s) => qualifiedOperations(s.name, s.fragment)),
      ]),
      context: new Map(context),
      schedules: scheduleCodecsOf(declaration.schedules),
      wiring: new Map<string, ActorId>(),
      slots,
      fragment,
      [InternalsId]: {
        fields,
        walk: walkerOf(memoryJson),
        identity: walkerOf(nameSchemaOf(fields)),
        reactions: reactions.map(reactionOf),
        propReactions: propReactions.map(reactionOf),
      },
    },
  });
};

/**
 * The Compiled of a definition and its body: what a machine and a fragment both build.
 */
export const compiledFrom = (
  definition: AnyDefinition,
  body: BodyFunction,
  extras: Option.Option<FragmentExtras>,
) => {
  const read = madeOf("definition")(definition, ["definition"]);

  const wrong: Array<Finding> = Result.match(read, {
    onFailure: (finding) => [finding],
    onSuccess: () => [],
  });

  if (!Predicate.isFunction(body)) wrong.push(invalid(["body"], "WrongKind", { about: "body" }));

  refuse(wrong);

  const [blocked, ...blocking] = definitionInternalsOf(definition).findings;

  if (blocked !== undefined) return Construction.Blocked({ findings: [blocked, ...blocking] });

  const owner = Result.getOrElse(
    Result.map(read, (card) => card.owner),
    () => defect("a refused definition"),
  );

  const internals = definitionInternalsOf(definition);
  const { declaration } = internals;
  const reactor = Symbol(`${definition.id}/C`);
  const propsReactor = Symbol(`${definition.id}/P`);

  const handed: Parameters<BodyFunction>[0] = {
    S: definition.S,
    E: definition.E,
    O: definition.O,
    C: changeTokens(Object.keys(declaration.context), reactor),
    P: changeTokens(Object.keys(declaration.props), propsReactor),
    emits: emitTokensOf(owner, Object.keys(declaration.emits)),
    ...Option.getOrElse(
      Option.map(extras, (e) => e.tokens),
      () => ({}),
    ),
  };

  const written = Result.try({
    try: () => body(handed),
    // FLOW_STATE_ALLOW_UNKNOWN: what an author's callback threw, kept whole as the cause.
    catch: (thrown: unknown) => thrown,
  });

  if (Result.isFailure(written))
    return Construction.Refused({
      findings: [{ code: "Defect", path: ["body"], details: { reason: "BodyThrew" } }],
      cause: Option.some(written.failure),
    });

  return AdmittedBody.$match(admitBody(written.success), {
    Defective: ({ findings, thrown }) => Construction.Refused({ findings, cause: thrown }),
    Partial: ({ findings, copy }) => {
      const partialCauses: Array<UntrustedValue> = [];

      const [firstPartial, ...morePartial] = inDeclarationOrder(BODY_KEYS, [
        ...findings,
        ...reactionKinds(listField(copy, "onContext"), "onContext", reactor, partialCauses),
        ...reactionKinds(listField(copy, "onProps"), "onProps", propsReactor, partialCauses),
        ...placementFindings(declaration.schedules, copy),
      ]);

      return Construction.Refused({
        findings: firstPartial !== undefined ? [firstPartial, ...morePartial] : findings,
        cause: Option.fromUndefinedOr(partialCauses[0]),
      });
    },
    Ready: ({ config, bodyErrors }) =>
      compileReady(definition, internals, owner, reactor, propsReactor, extras, config, bodyErrors),
  });
};

// A reaction compiled at its place: the slot or prop it watches, its when and its event.
// RETURN_TYPE: the Compiled shape this part builds.
const reactionOf = ({
  change,
  at,
}: {
  readonly change: Change;
  readonly at: ReadonlyArray<string | number>;
}): Reaction => {
  const { spec } = internalsOf<ChangeInternals>("change", change);
  const decoded = decodeChangeSpec(spec, at);

  const { when, event } = Result.getOrElse(decoded, () => ({
    when: Option.none(),
    event: undefined,
  }));

  const place = at.join(".");

  return {
    slot: change.slot,
    when: Option.map(Option.filter(when, isPlainCallback), (w) => slot<When>(`${place}.when`, w)),
    event: mappingOf(event, `${place}.event`),
  };
};

// A machine's props: each one's type-side check and the defaults their Schemas decode from
// nothing; a prop with no default is refused by its definition.
const propsEntryOf = (props: Fields) => ({
  checks: new Map(
    Object.entries(props).map(([name, schema]) => [
      name,
      // FLOW_STATE_ALLOW_UNKNOWN: a value a host gives a prop, checked by the prop's Schema.
      slot<(value: unknown) => boolean>(`props.${name}`, Schema.is(Schema.toType(schema))),
    ]),
  ),
  defaults: Result.getOrElse(Schema.decodeUnknownResult(Schema.Struct(props))({}), () => ({})),
});

// The erased construction a machine's door and a rebuild share.
const build = (definition: AnyDefinition, body: BodyFunction) => {
  const construction = placed(compiledFrom(definition, body, Option.none()), (finding) => ({
    ...finding,
    path: [definition.id, ...finding.path],
  }));

  return made("machine", ownerOf("definition", definition), { definition }, {
    construction,
    body,
  } satisfies MachineInternals);
};

/**
 * Compiles a definition and its handlers into a Machine.
 *
 * **When to use**
 *
 * In a `*.machine.ts` file. The body runs exactly once with `{ S, E, O, C }` and returns static
 * configuration that mirrors the definition's tree: the root's and each compound's default direct
 * child, and each state's handlers, schedules and `onContext` reactions.
 *
 * **Details**
 *
 * The active leaf's handlers are tried first, then each ancestor's, then the root's. A compound
 * target enters its default leaf; `S.X.history` enters X's last active child, else its default.
 *
 * `C.slot.change({ when, event })` turns a change of a context slot's value into one of the
 * machine's events, `E.X` or `E.X.from((value) => payload)`; `when(current, previous, { memory })`
 * may decline it. Guards, targets and memory updates stay in that event's `on` handler.
 *
 * **Gotchas**
 *
 * - An invalid body does not throw: the machine is `Refused` with every violation found, in walk
 *   order, each with its path, and starting a Runtime of its app raises them with every other
 *   machine's.
 */
export const machine = door<
  // RETURN_TYPE: the exported Machine keeps the definition's literal types.
  <D extends AnyDefinition, B extends MachineBody<D> = MachineBody<D>>(
    definition: D,
    body: BodyOf<NoInfer<D>, B>,
  ) => Machine<D>
>("machine", build);

/**
 * A machine built from a definition and an erased body, as `machine` builds one: for a host Flow
 * writes itself.
 */
export const erasedMachine = door<
  <D extends AnyDefinition>(definition: D, body: BodyFunction) => Machine<D>
>("machine", build);

/**
 * A machine built again from the definition and body it was built from: what timing a
 * construction, or comparing two constructions of one source, calls.
 */
export const rebuilt = (built: Machine) =>
  build(built.definition, internalsOf<MachineInternals>("machine", built).body);

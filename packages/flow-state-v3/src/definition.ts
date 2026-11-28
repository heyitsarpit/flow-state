import { Option, Predicate, Result, Schema } from "effect";
import type { Values } from "./core/compiled.ts";
import type { Bound, BoundInternals, Fields, ValidFills } from "./contract.ts";
import type { DefinitionFillsCheck } from "./contract-stream-types.ts";
import type { FlatOperations, OperationsEntry } from "./domain-types.ts";
import { tokensOf } from "./events.ts";
import { readHandle, writeHandle } from "./handles.ts";
import { streamHandle } from "./stream-handles.ts";
import { admitConfig, inDeclarationOrder, operationsOfConfig } from "./config.ts";
import type { CheckReason } from "./core/checks.ts";
import { refuseWithCause } from "./error.ts";
import { door } from "./entry.ts";
import type {
  Declaration,
  DefinitionInternals,
  EmitsConfig,
  PropsConfig,
} from "./declaration-of.ts";
import type {
  Declared,
  EventEncodedOf,
  InputEncodedOf,
  InputOf,
  MemoryEncodedOf,
  MemoryOf,
  OutsideEncodedOf,
  OutsideOf,
  PayloadOf,
} from "./derive.ts";
import { type Branded, type Container, freezeData, frozen, internalsOf, made } from "./made.ts";
import {
  definitionFindings,
  inputSchemaOf,
  isInput,
  isPrivate,
  propsFindings,
  resolveEvents,
  schemaOfField,
  treeOf,
  unwrapPrivate,
} from "./construction.ts";
import { type Field, slotReadsOf, type Uncertain } from "./flow.ts";
import { type TokenInternals, memoryTokensOf, tokenTree } from "./state-tokens.ts";
import type { Placed, RaiseFamilies, SlotCheck, SlotsOf } from "./fragment-types.ts";
import { declaredSlotsOf, eachFindings, raiseTokensOf, slotNameFindings } from "./placement.ts";
import type { MachineRulesResult, MachineRuleTokens, RulesBuild, RuleToken } from "./rules.ts";

export type EventFields = Fields | Uncertain;

/**
 * A definition's memory fields, each with its one source.
 */
export type MemoryConfig = Readonly<Record<string, Field>>;

/**
 * A public event as `send` takes it: its tag and its payload.
 */
export type Envelope<Name extends string = string, P = Values> = { readonly _tag: Name } & P;

export type { EventToken, MappedEvent, Tokens } from "./event-tokens.ts";

export type {
  ActionToken,
  AlternativeConfig,
  GuardElement,
  GuardToken,
  Handler,
  HistoryToken,
  KeyOfDecl,
  On,
  Operations,
  RootToken,
  ReasonOfDecl,
  ScheduleBodyOf,
  ScheduleDecl,
  ScheduleDecls,
  ScheduleMetadata,
  SchedulesOf,
  SelOfDecl,
  StateConfig,
  StateRead,
  StateToken,
  StateTokens,
} from "./tokens.ts";

export type { ReadHandle, SnapshotOperations, WriteHandle } from "./handle-types.ts";

import type {
  MemoryToken,
  ScheduleDecls,
  RootToken,
  StateNameToken,
  StateTokens,
} from "./tokens.ts";
import type { Handles } from "./handle-types.ts";

import type { Tokens } from "./event-tokens.ts";
import type { DefinitionCheck, LeavesOf, NamesOf, StateTree } from "./state-tree.ts";

export type { ChildrenOf, LeavesOf, NamesOf, PathsOf, StateTree, WrittenOf } from "./state-tree.ts";

/**
 * A context slot (`Flow.context`): a value of its Schema read from one provider's tokens, a
 * pass-through's one token or a derived slot's reads and select. The machine entry or the ref wires
 * which actor provides it.
 */
export type ContextSlot<V = unknown, P = unknown> = Branded<"context"> & {
  // FLOW_STATE_ALLOW_UNKNOWN: the encoded side of a slot's Schema is the Schema's own.
  readonly schema: Schema.Codec<V, unknown>;
  readonly form: "pass" | "derived";
  // A phantom type: the provider's state tree and memory, which the wiring's ref must have.
  readonly "~provider"?: P;
};

/**
 * A definition's context slots, by name.
 */
export type ContextConfig = Readonly<Record<string, ContextSlot>>;

/**
 * A provider's state tree and memory, by which a slot's wiring ref is checked.
 */
export type ProvidedBy<States, M> = {
  readonly [Declared]: { readonly states: States; readonly memory: M };
};

/**
 * The values a definition's context slots select, by slot.
 */
export type ContextOf<Cx> = {
  readonly [K in keyof Cx]: Cx[K] extends ContextSlot<infer V> ? V : never;
};

type DefinitionConfig<
  States extends StateTree,
  Ev extends Readonly<Record<string, EventFields>>,
  In extends Readonly<Record<string, EventFields>>,
  M extends MemoryConfig,
  O extends Readonly<Record<string, OperationsEntry>>,
  Cx extends ContextConfig,
  Id extends string,
  Sch extends ScheduleDecls,
  Tr extends Readonly<Record<string, Placed>>,
  Em extends EmitsConfig,
  Pr extends PropsConfig,
> = {
  readonly id: Id;
  readonly persist?: boolean;
  readonly states: States;
  readonly events: Ev;
  readonly internalEvents?: In;
  readonly memory?: M;
  readonly context?: Cx;
  readonly operations?: (tokens: { readonly E: Tokens<In, Id, ValidFills<MemoryOf<M>>> }) => O;
  readonly schedules?: Sch;
  readonly traits?: Tr;
  readonly emits?: Em;
  readonly props?: Pr;
};

/**
 * A definition's configuration as its implementation reads it, its literal types erased.
 */
export type ErasedConfig = {
  readonly id: string;
  readonly persist?: boolean;
  readonly states: StateTree;
  readonly events: Readonly<Record<string, EventFields>>;
  readonly internalEvents?: Readonly<Record<string, EventFields>>;
  readonly memory?: MemoryConfig;
  readonly context?: ContextConfig;
  readonly operations?: (tokens: { readonly E: Values }) => Readonly<Record<string, Bound>>;
  readonly schedules?: ScheduleDecls;
  readonly traits?: Readonly<Record<string, Container>>;
  readonly emits?: EmitsConfig;
  readonly props?: PropsConfig;
};

/**
 * A definition: a machine's structure, before its handlers.
 *
 * **Details**
 *
 * `Event`, `State`, `Input`, `Memory` and `Snapshot` are its Schemas: `Event` decodes its public
 * envelopes, `State` its leaf paths, `Input` what a creator supplies, `Memory` the whole memory and
 * `Snapshot` an outside snapshot's state and memory, without the `Flow.private` fields.
 *
 * The declaration itself stays off the face: its states are read through `S`, its events through
 * `E` and `Event`, its memory through `M` and `Memory`, its operations through `O`.
 *
 * `M`, `S` and `state` are what another definition's context slots read: `M` has one token per
 * public memory field (a `Flow.private` field has none), `S` each state, true while the actor is in
 * it or below it, and `state` the current state's name. A slot's value passes through its Schema's
 * JSON form once, so a consumer reads, saves and compares the same value live and after a reload.
 *
 * ```ts
 * context: { user: Flow.context(Session.M.user), signedIn: Flow.context(Session.S.SIGNED_IN) }
 * ```
 */
export type Definition<
  States extends StateTree = StateTree,
  Ev extends Readonly<Record<string, EventFields>> = Readonly<Record<string, EventFields>>,
  In extends Readonly<Record<string, EventFields>> = Readonly<Record<string, EventFields>>,
  M extends MemoryConfig = MemoryConfig,
  O extends Readonly<Record<string, Bound>> = Readonly<Record<string, Bound>>,
  Cx extends ContextConfig = ContextConfig,
  Id extends string = string,
  Sch extends ScheduleDecls = ScheduleDecls,
  Tr extends Readonly<Record<string, Placed>> = Record<never, never>,
  Fragment extends boolean = false,
  Em extends EmitsConfig = Record<never, never>,
  Pr extends PropsConfig = Record<never, never>,
> = Branded<"definition"> & {
  readonly [Declared]: Declaration<States, Ev, In, M, O, Cx, Sch, Em, Pr> & {
    readonly traits: Tr;
    readonly fragment: Fragment;
  };
  readonly id: Id;
  readonly persist: boolean;
  readonly M: {
    readonly [K in keyof OutsideOf<M> & string]-?: MemoryToken<
      OutsideOf<M>[K],
      Id,
      ProvidedBy<States, M>
    >;
  };
  readonly state: StateNameToken<LeavesOf<States>, Id, ProvidedBy<States, M>>;
  readonly S: StateTokens<States, "", Id, LeavesOf<States>, ProvidedBy<States, M>> & {
    readonly root: RootToken<LeavesOf<States>, NamesOf<States>>;
  };
  readonly E: Tokens<Ev & In, Id> & RaiseFamilies<SlotsOf<States, Tr>, MemoryOf<M>, Id>;
  readonly O: Handles<O, MemoryOf<M>, Id, LeavesOf<States>, Partial<ContextOf<Cx>>>;
  readonly Event: Schema.Codec<
    { readonly [K in keyof Ev & string]: Envelope<K, PayloadOf<Ev[K]>> }[keyof Ev & string],
    EventEncodedOf<Ev>
  >;
  readonly State: Schema.Codec<LeavesOf<States>, string>;
  readonly Input: Schema.Codec<InputOf<M>, InputEncodedOf<M>>;
  readonly Memory: Schema.Codec<MemoryOf<M>, MemoryEncodedOf<M>>;
  readonly Snapshot: Schema.Codec<
    { readonly state: LeavesOf<States>; readonly memory: OutsideOf<M> },
    { readonly state: LeavesOf<States>; readonly memory: OutsideEncodedOf<M> }
  >;
  readonly Emits: { readonly [K in keyof Em]: Schema.Struct<Em[K]> };
  readonly Props: Schema.Struct<Pr>;
};

/**
 * The definition face keys shared between {@link Definition} and {@link Fragment} at runtime and
 * in types.
 */
export const SHARED_DEFINITION_KEYS = [
  "id",
  "M",
  "S",
  "E",
  "O",
  "Event",
  "State",
  "Input",
  "Memory",
  "Snapshot",
  "Emits",
  "Props",
] as const;

/**
 * The definition face keys picked onto a fragment's type face.
 */
export type SharedDefinitionKey = typeof Declared | (typeof SHARED_DEFINITION_KEYS)[number];

// A definition's operations flattened, as every reader past `operations` sees them.
type FlatOps<O> =
  FlatOperations<O> extends infer F extends Readonly<Record<string, Bound>> ? F : never;

const pick = (tokens: Values, names: ReadonlyArray<string>) =>
  Object.fromEntries(names.map((name) => [name, tokens[name]]));

export type { TokenInternals } from "./state-tokens.ts";

/**
 * Declares a machine's structure: its states, events, memory and operations.
 *
 * **When to use**
 *
 * In a `*.definition.ts` file. `machine(definition, body)` then writes its handlers.
 *
 * **Details**
 *
 * `states` is an ordered list of leaf names and single-key compounds (`{ ON: ["PLAYING",
 * "PAUSED"] }`). Each memory field starts from one source: `Flow.input`, `Flow.initial`, or
 * absence for an optional key. Inert: it starts no actor, work, timer or storage access, and runs
 * no default; `operations` runs once, with the internal events' tokens.
 *
 * **Gotchas**
 *
 * - An invalid declaration throws one FlowError listing every violation found, in declaration
 *   order, each with its path.
 */
export const definition = door<
  // RETURN_TYPE: the exported Definition keeps every literal type for S, E and O.
  <
    const States extends StateTree,
    const Ev extends Readonly<Record<string, EventFields>>,
    // RETURN_TYPE: the exported Definition keeps every literal type for S, E and O.
    const In extends Readonly<Record<string, EventFields>> = Record<never, never>,
    M extends MemoryConfig = Record<never, never>,
    O extends Readonly<Record<string, OperationsEntry<Id>>> = Record<never, never>,
    Cx extends ContextConfig = Record<never, never>,
    const Id extends string = string,
    const Sch extends ScheduleDecls = Record<never, never>,
    Tr extends Readonly<Record<string, Placed>> = Record<never, never>,
    const Em extends EmitsConfig = Record<never, never>,
    Pr extends PropsConfig = Record<never, never>,
  >(
    config: DefinitionConfig<States, Ev, In, M, O, Cx, Id, Sch, Tr, Em, Pr> &
      DefinitionCheck<States, Id> &
      SlotCheck<SlotsOf<States, Tr>, MemoryOf<M>> &
      DefinitionFillsCheck<FlatOperations<O>, MemoryOf<M>>,
  ) => Definition<States, Ev, In, M, FlatOps<O>, Cx, Id, Sch, Tr, false, Em, Pr>
>("definition", (config: ErasedConfig) => declare(config, false));

/**
 * A definition built from an erased configuration, as `definition` builds one: for a host Flow
 * writes itself, such as a Story's stand-in host of a fragment.
 */
export const erasedDefinition = door<
  (
    config: ErasedConfig,
  ) => Definition<
    StateTree,
    Readonly<Record<string, EventFields>>,
    Readonly<Record<string, EventFields>>,
    MemoryConfig,
    Record<never, never>
  >
>("definition", (config: ErasedConfig) => declare(config, false));

// The definition findings that leave every token in place: a machine of the definition is
// Blocked, and the findings are reported with every other machine's.
const KEPT: ReadonlySet<string> = new Set<CheckReason>([
  "PropWithoutDefault",
  "PersistWithoutOutput",
  "KeyOutsideInput",
]);

/**
 * Compiles a fragment's erased configuration safely through `declare`.
 */
export const declareFragment = door<
  (
    // FLOW_STATE_ALLOW_UNKNOWN: lifted fragment configuration passed through declare.
    raw: unknown,
  ) => Definition<
    StateTree,
    Readonly<Record<string, EventFields>>,
    Readonly<Record<string, EventFields>>,
    MemoryConfig,
    Record<never, never>
  >
>(
  "definition",
  // FLOW_STATE_ALLOW_UNKNOWN: lifted fragment configuration validated inside declare via admitConfig.
  (raw: unknown) => declare(raw, true),
);

/**
 * A definition's construction, for `definition` and for a fragment's own declaration: a fragment's
 * states list may be empty, since a trait has one level.
 */
// FLOW_STATE_ALLOW_UNKNOWN: external input validated once inside admitConfig.
const declare = (raw: unknown, fragment: boolean) => {
  const config = admitConfig(raw);
  const keys = Object.keys(config);

  const owner = Symbol(config.id);
  const origin = { owner, provider: config.id };
  const internal = config.internalEvents ?? {};
  const context = config.context ?? {};
  const memory = config.memory ?? {};
  const schedules = config.schedules ?? {};
  const emits = config.emits ?? {};
  const props = config.props ?? {};

  // FLOW_STATE_ALLOW_UNKNOWN: thrown defect causes captured across tree, traits, events and context reads.
  const causes: Array<unknown> = [];
  const publicEvents = resolveEvents(config.events, "events", causes);
  const internalEvents = resolveEvents(internal, "internalEvents", causes);

  const events = tokensOf(config.id, owner, { ...publicEvents.safe, ...internalEvents.safe });

  const { operations, malformed, nested } = operationsOfConfig(
    config.operations,
    pick(events, Object.keys(internalEvents.safe)),
  );

  const tree = treeOf(config.states, fragment);
  causes.push(...tree.causes);

  const declaredSlots = declaredSlotsOf(config.traits ?? {}, tree.nodes);
  causes.push(...declaredSlots.causes);
  const slots = declaredSlots.slots;

  const E = {
    ...events,
    ...Object.fromEntries(
      slots.map(({ name, placement }) => [name, raiseTokensOf(owner, name, placement.events)]),
    ),
  };

  const slotChecks = Object.entries(context).flatMap(([name, slot]) =>
    Result.match(slotReadsOf(name, slot), {
      onFailure: ({ findings, thrown }) => {
        if (Option.isSome(thrown)) causes.push(thrown.value);

        return findings;
      },
      onSuccess: () => [],
    }),
  );

  const found = inDeclarationOrder(keys, [
    ...malformed,
    ...definitionFindings(
      {
        id: config.id,
        events: publicEvents.resolved,
        internalEvents: internalEvents.resolved,
        memory,
        context,
        schedules,
      },
      tree.findings,
      operations,
      keys,
      causes,
      Option.some([...publicEvents.findings, ...internalEvents.findings]),
    ).filter((f) => !fragment || f.code !== "IdentityFieldOptional"),
    ...declaredSlots.findings,
    ...slotChecks,
    ...slotNameFindings(slots, new Set(Object.keys(memory))),
    ...propsFindings(
      props,
      new Set([
        ...Object.keys(memory),
        ...tree.nodes.map((n) => n.name),
        ...slots.map((s) => s.name),
        ...Object.keys(operations),
        ...Object.keys(emits),
      ]),
    ),
    ...eachFindings(slots, (field) =>
      Object.hasOwn(memory, field)
        ? Option.map(Option.fromUndefinedOr(memory[field]), (f) => schemaOfField(f).ast)
        : Option.none(),
    ),
  ]);

  // A finding that leaves every token in place is kept for the definition's machines; any other
  // raises here, since the definition cannot hand out its tokens.
  const kept = found.every(
    (f) =>
      f.code === "InvalidConfiguration" &&
      (KEPT.has(f.details.reason ?? "") || (f.path[0] === "operations" && f.path[2] === "fills")),
  );

  const [firstFinding, ...moreFindings] = found;

  if (!kept && firstFinding !== undefined)
    refuseWithCause([firstFinding, ...moreFindings], Option.fromUndefinedOr(causes[0]));

  const handleOf = (name: string, bound: Bound) => {
    const { textOfKey } = internalsOf<BoundInternals>("bound", bound);

    if (bound.kind === "write") return writeHandle(name, textOfKey, owner);

    if (bound.kind === "stream")
      return streamHandle(name, textOfKey, owner, Option.isSome(bound.position));

    return readHandle(name, textOfKey, owner);
  };

  const handles: Record<string, Values> = {};

  for (const [name, bound] of Object.entries(operations))
    Option.match(Option.fromUndefinedOr(nested.get(name)), {
      onNone: () => {
        handles[name] = handleOf(name, bound);
      },
      onSome: ([domain, entry]) => {
        handles[domain] = { ...handles[domain], [entry]: handleOf(name, bound) };
      },
    });

  const leaves = tree.nodes.filter((n) => n.children.length === 0).map((n) => n.path);

  const envelopes = Object.entries(publicEvents.safe).map(([tag, fields]) =>
    Schema.Struct({ ...fields, _tag: Schema.Literal(tag) }),
  );

  const inputs = Object.fromEntries(
    Object.entries(memory).flatMap(([name, raw]) => {
      const field = unwrapPrivate(raw);

      return isInput(field) ? [[name, inputSchemaOf(field)]] : [];
    }),
  );

  const declaration = frozen({
    states: config.states,
    events: publicEvents.resolved,
    internalEvents: internalEvents.resolved,
    memory,
    context,
    operations,
    schedules,
    emits,
    props,
  } satisfies Declaration);

  if (Predicate.isObject(raw)) freezeData(raw);

  const { S, tokens, histories } = tokenTree(tree.nodes, tree.top, origin);

  const face = {
    id: config.id,
    persist: config.persist ?? false,
    M: memoryTokensOf(memory, origin),
    state: made("stateName", owner, { schema: Schema.Literals(leaves) }, {
      path: "",
      reader: { ...origin, schema: Schema.Literals(leaves), read: { kind: "stateName" } },
    } satisfies TokenInternals),
    S,
    E,
    O: handles,
    Event: Schema.Union(envelopes),
    State: Schema.Literals(leaves),
    Input: Schema.Struct(inputs),
    Memory: Schema.Struct(
      Object.fromEntries(Object.entries(memory).map(([k, f]) => [k, schemaOfField(f)])),
    ),
    Snapshot: Schema.Struct({
      state: Schema.Literals(leaves),
      memory: Schema.Struct(
        Object.fromEntries(
          Object.entries(memory).flatMap(([k, f]) => (isPrivate(f) ? [] : [[k, schemaOfField(f)]])),
        ),
      ),
    }),
    Emits: Object.fromEntries(
      Object.entries(emits).map(([name, fields]) => [name, Schema.Struct(fields)]),
    ),
    Props: Schema.Struct(props),
  };

  return made("definition", owner, face, {
    declaration,
    tree: { nodes: tree.nodes, top: tree.top },
    tokens,
    histories,
    slots,
    findings: found.map((f) => ({ ...f, path: [config.id, ...f.path] })),
  } satisfies DefinitionInternals);
};

/**
 * What every definition has, whatever its literal types: what `machine` and the Runtime read.
 */
export type AnyDefinition = Branded<"definition"> & {
  readonly [Declared]: Declaration;
  readonly id: string;
  readonly persist: boolean;
  readonly S: Values;
  readonly E: Values;
  readonly O: Values;
};

/**
 * A compiled machine: its definition; its Compiled, which holds the body's callbacks, is kept for
 * the core off its face. A bare machine from `machine()` (`Bare = true`) exposes `.rules(build)`
 * once to attach rules (`Machine<D, N, false>`); both assign to `Machine<D>`.
 */
export type Machine<
  D extends AnyDefinition = AnyDefinition,
  N extends string = never,
  Bare extends boolean = false,
> = Branded<"machine"> & {
  readonly definition: D;
  readonly rules: [Bare] extends [true]
    ? {
        <const I extends string = never, const T extends string = never>(
          build: (tokens: MachineRuleTokens<D>) => MachineRulesResult<D, I, T>,
        ): Machine<D, I | T>;
        <N2 extends string = never>(shared: RulesBuild<D, N2>): Machine<D, N2>;
      }
    : { readonly [K in N]: RuleToken<`${D["id"]}.${K}`> };
};

/**
 * A shared actor's name: its machine and either the literal name of a machine with no input, or
 * the value that carries a machine's input fields.
 */
export type ActorRef<D extends AnyDefinition = AnyDefinition> = Branded<"ref"> & {
  readonly machine: Machine<D>;
  // FLOW_STATE_ALLOW_UNKNOWN: a value ref's value is the caller's, checked at the boundary that uses it.
  readonly value: unknown;
  readonly context: Readonly<Record<string, ActorRef>>;
};

import { Option, Predicate, Result } from "effect";
import {
  Abandon,
  Action,
  type Compiled,
  Guard,
  type PayloadInput,
  type Values,
} from "./core/compiled.ts";
import { lift } from "./core/intake.ts";
import type { AnyBody, BodyFunction } from "./compile-body.ts";
import type { PortInternals } from "./compile-ports.ts";
import { notifyOf } from "./compile-ports.ts";
import type { Compile, Path } from "./compile-names.ts";
import type { Bound, ValidFills } from "./contract.ts";
import {
  type AnyDefinition,
  type Definition,
  type ErasedConfig,
  type EventFields,
  type MemoryConfig,
  type NamesOf,
  type ScheduleDecls,
  SHARED_DEFINITION_KEYS,
  type StateTree,
} from "./definition.ts";
import type { BodyTokens, Empty, FragmentBody, MemoryOf, Parts } from "./derive.ts";
import type { Tokens } from "./event-tokens.ts";
import type { GuardTokens, Placed, PortTokens, Subroutine, Trait } from "./fragment-types.ts";
import type { EmitsConfig } from "./declaration-of.ts";
import { declareFragment } from "./definition.ts";
import { builder, door, entry } from "./entry.ts";
import { type Finding, invalid, refuseWithCause } from "./error.ts";
import type { Callback, Exit, GuardPort, OptionalCallback, OptionalGuard } from "./flow.ts";
import { decodeFragmentRecord, portEntriesOf } from "./fragment-ports.ts";
import { type ActionInternals, checkCallbackArg, type GuardInternals, slot } from "./handles.ts";
import { compiledFrom, type Exact, type FragmentExtras } from "./machine.ts";
import { builtOrRaise } from "./compiled-of.ts";
import { compileRules } from "./compile-rules.ts";
import { type Container, made, madeCallable, madeOf, ownerOf } from "./made.ts";
import { type PlacementInternals, placementsOf } from "./placement.ts";
import { recordRuleSource, ruleTokensMap } from "./rules.ts";

/**
 * A fragment's declaration as its implementation reads it, its literal types erased.
 */
type FragmentConfig = {
  readonly id: string;
  readonly states?: StateTree;
  readonly default?: string;
  readonly hostEvents?: Readonly<Record<string, EventFields>>;
  readonly events?: Readonly<Record<string, EventFields>>;
  readonly internalEvents?: Readonly<Record<string, EventFields>>;
  readonly exits?: Readonly<Record<string, Exit>>;
  readonly callbacks?: Readonly<Record<string, Callback | OptionalCallback>>;
  readonly guards?: Readonly<Record<string, GuardPort | OptionalGuard>>;
  readonly emits?: ErasedConfig["emits"];
  readonly memory?: ErasedConfig["memory"];
  readonly operations?: ErasedConfig["operations"];
  readonly schedules?: ErasedConfig["schedules"];
  readonly traits?: Readonly<Record<string, Container>>;
};

/**
 * What a fragment keeps off its face: its Compiled, its plain placement, its kind and its own
 * definition.
 */
export type FragmentInternals = {
  readonly compiled: Compiled;
  readonly placement: PlacementInternals;
  readonly kind: "trait" | "subroutine";
  readonly definition: AnyDefinition;
  readonly findings: ReadonlyArray<Finding>;
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defect cause kept whole beside rules finding.
  readonly cause: Option.Option<unknown>;
};

// A fragment that declares no operations declares none.
const noOperations = () => ({});

// One port's token: bare for an empty payload, `.from(f)` to map it from the part's before view;
// its name and its fragment's id select its evidence.
const portToken = (
  kind: "exitTo" | "notify",
  port: { readonly owner: symbol; readonly fragment: string },
  name: string,
) =>
  madeCallable(
    kind,
    port.owner,
    builder(`${name}`, () =>
      made(kind, port.owner, { name }, { name, from: Option.none() } satisfies PortInternals),
    ),
    {
      name,
      fragment: port.fragment,
      from: builder(`${name}.from`, (map: (input: PayloadInput) => Values) =>
        made(kind, port.owner, { name }, { name, from: Option.some(map) } satisfies PortInternals),
      ),
    },
    { name, from: Option.none() } satisfies PortInternals,
  );

const portsOf = (
  kind: "exitTo" | "notify",
  port: { readonly owner: symbol; readonly fragment: string },
  names: ReadonlyArray<string>,
) => Object.fromEntries(names.map((name) => [name, portToken(kind, port, name)]));

// The guard tokens of a fragment's ports: `guards.x` asks with an empty payload, `guards.x.from(f)`
// maps it from the part's view; each compiles at its place to a port its host answers.
const guardTokensOf = (owner: symbol, names: ReadonlyArray<string>) =>
  Object.fromEntries(
    names.map((name) => {
      const asked = (payload: Option.Option<(input: PayloadInput) => Values>) =>
        made("guard", owner, { operation: `guards.${name}` }, {
          make: (at, path) => {
            if (Option.isNone(payload))
              return Result.succeed(Guard.Port({ port: name, payload: Option.none() }));

            const checked = checkCallbackArg(payload.value, path, "guard");

            if (Result.isFailure(checked)) return Result.fail(checked.failure);

            return Result.succeed(
              Guard.Port({
                port: name,
                payload: Option.some(slot<(input: PayloadInput) => Values>(at, payload.value)),
              }),
            );
          },
        } satisfies GuardInternals);

      return [
        name,
        made(
          "guard",
          owner,
          {
            operation: `guards.${name}`,
            from: builder(`guards.${name}.from`, (map: (input: PayloadInput) => Values) =>
              asked(Option.some(map)),
            ),
          },
          {
            make: () => Result.succeed(Guard.Port({ port: name, payload: Option.none() })),
          } satisfies GuardInternals,
        ),
      ];
    }),
  );

// What one `whenAbandoned` element does: a callback port notified, or an operation's lanes
// cancelled; none, with its finding, for anything else.
const abandonOf = (compile: Compile, element: Container, at: Path) => {
  const notify = notifyOf(compile, element, at);

  if (Option.isSome(notify)) return Option.some(Abandon.Notify({ notify: notify.value }));

  const card = madeOf<ActionInternals>("action", Option.some(compile.owner))(element, at);

  if (Result.isFailure(card)) {
    compile.findings.push(card.failure);

    return Option.none<Abandon>();
  }

  const built = card.success.internals.make(at.join("."), at);

  if (Result.isFailure(built)) {
    compile.findings.push(...built.failure.findings);

    if (Option.isSome(built.failure.thrown)) compile.causes.push(built.failure.thrown.value);

    return Option.none<Abandon>();
  }

  if (Action.$is("Cancel")(built.success))
    return Option.some(
      Abandon.Cancel({ operation: built.success.operation, onDispose: built.success.onDispose }),
    );

  compile.findings.push(invalid(at, "WrongKind", { about: "abandoned" }));

  return Option.none<Abandon>();
};

// What an abandoned instance does, in written order.
const abandonedOf = (compile: Compile, body: AnyBody) =>
  (body.whenAbandoned ?? []).flatMap((element, i) =>
    Option.toArray(abandonOf(compile, element, ["whenAbandoned", i])),
  );

const FRAGMENT_ONLY_KEYS = new Set(["exits", "callbacks", "guards", "default", "hostEvents"]);

// A fragment of either kind: its own definition, its body compiled once with its ports' tokens,
// and the face its hosts place it by.
// FLOW_STATE_ALLOW_UNKNOWN: external fragment declaration validated once via lift.
const fragmentOf = (kind: "trait" | "subroutine", raw: unknown, body: BodyFunction) => {
  const lifted = lift(raw);

  if (Result.isFailure(lifted))
    return refuseWithCause([lifted.failure.finding], Option.some(lifted.failure.thrown));

  const [firstCycle, ...moreCycles] = lifted.success.cycles.map((p) =>
    invalid(p, "WrongKind", { about: "fragment" }),
  );

  if (firstCycle !== undefined) return refuseWithCause([firstCycle, ...moreCycles], Option.none());

  const record = decodeFragmentRecord(lifted.success.value);

  if (Result.isFailure(record))
    return refuseWithCause([invalid([], "WrongKind", { about: "fragment" })], Option.none());

  const config = record.success;
  const portFindings: Array<Finding> = [];
  // FLOW_STATE_ALLOW_UNKNOWN: thrown causes captured when reading port marker fields.
  const portCauses: Array<unknown> = [];

  if (config.default !== undefined && !Predicate.isString(config.default))
    portFindings.push(invalid(["default"], "WrongKind", { about: "fragment" }));

  const hostEvents =
    config.hostEvents === undefined ? Result.succeed({}) : decodeFragmentRecord(config.hostEvents);

  if (Result.isFailure(hostEvents))
    portFindings.push(invalid(["hostEvents"], "WrongKind", { about: "events" }));

  const ownEvents =
    config.events === undefined ? Result.succeed({}) : decodeFragmentRecord(config.events);

  if (Result.isFailure(ownEvents))
    portFindings.push(invalid(["events"], "WrongKind", { about: "events" }));

  const exits = portEntriesOf(config.exits, "exits", "exit", false, portFindings, portCauses);

  const callbacks = portEntriesOf(
    config.callbacks,
    "callbacks",
    "callback",
    true,
    portFindings,
    portCauses,
  );

  const guards = portEntriesOf(
    config.guards,
    "guards",
    "guardPort",
    true,
    portFindings,
    portCauses,
  );

  const [firstPortFinding, ...morePortFindings] = portFindings;

  if (firstPortFinding !== undefined)
    return refuseWithCause(
      [firstPortFinding, ...morePortFindings],
      Option.fromUndefinedOr(portCauses[0]),
    );

  const hosted = {
    ...(Result.isSuccess(hostEvents) ? hostEvents.success : {}),
    ...(Result.isSuccess(ownEvents) ? ownEvents.success : {}),
  };

  const definitionFields = Object.fromEntries(
    Object.entries(config).filter(([key]) => !FRAGMENT_ONLY_KEYS.has(key)),
  );

  const defaults = {
    states: [],
    internalEvents: {},
    memory: {},
    schedules: {},
    traits: {},
    operations: noOperations,
    emits: {},
  } as const;

  const definition = declareFragment({
    ...defaults,
    ...definitionFields,
    events: hosted,
  });

  const owner = ownerOf("definition", definition);
  const defaultState = Predicate.isString(config.default) ? config.default : undefined;

  const tokens = {
    exits: portsOf("exitTo", { owner, fragment: definition.id }, [...exits.keys()]),
    callbacks: portsOf("notify", { owner, fragment: definition.id }, [...callbacks.keys()]),
    guards: guardTokensOf(owner, [...guards.keys()]),
  };

  const exitEntries = new Map([...exits].map(([name, entry]) => [name, entry.entry]));

  const extras: FragmentExtras = {
    tokens,
    defaultState: Option.fromUndefinedOr(defaultState),
    facts: (compile, written) => ({
      kind,
      exits: exitEntries,
      callbacks,
      guards,
      abandoned: abandonedOf(compile, written),
    }),
  };

  const baseCompiled = builtOrRaise(compiledFrom(definition, body, Option.some(extras)));

  const buildFragment = (
    compiled: Compiled,
    findings: ReadonlyArray<Finding>,
    // FLOW_STATE_ALLOW_UNKNOWN: thrown defect cause kept whole beside rules finding.
    cause: Option.Option<unknown>,
    ruleNames: Option.Option<ReadonlyArray<string>>,
  ) => {
    const { each, resumable, resetOn, plain } = placementsOf({
      fragment: compiled,
      events: hosted,
      findings,
      cause,
    });

    const sharedFace = {
      ...Object.fromEntries(SHARED_DEFINITION_KEYS.map((key) => [key, definition[key]])),
      exits: tokens.exits,
      callbacks: tokens.callbacks,
      guards: tokens.guards,
      each,
      resumable,
      resetOn,
    };

    const rulesFace = Option.match(ruleNames, {
      onNone: () =>
        // FLOW_STATE_ALLOW_UNKNOWN: raw `.rules(build)` argument validated by compileRules.
        entry("Fragment.rules", (rawBuild: unknown) => {
          const outcome = compileRules(kind, definition, owner, rawBuild);

          if (!outcome.ok) {
            return buildFragment(
              compiled,
              [...findings, ...outcome.findings],
              Option.orElse(cause, () => outcome.cause),
              Option.some([]),
            );
          }

          const nextCompiled = { ...compiled, rules: Option.some(outcome.compiled) };

          recordRuleSource(nextCompiled, outcome.identity);

          return buildFragment(
            nextCompiled,
            findings,
            cause,
            Option.some(findings.length > 0 ? [] : outcome.names),
          );
        }),
      onSome: (names) => ruleTokensMap(owner, definition.id, names),
    });

    return made("fragment", owner, { ...sharedFace, rules: rulesFace }, {
      compiled,
      placement: plain,
      kind,
      definition,
      findings,
      cause,
    } satisfies FragmentInternals);
  };

  return buildFragment(baseCompiled, [], Option.none(), Option.none());
};

type Events = Readonly<Record<string, EventFields>>;

type Ports<P> = Readonly<Record<string, P>>;

// FLOW_STATE_ALLOW_UNKNOWN: an operation of any key, as a definition's operations are.
type OperationsOf<Id extends string> = Readonly<
  Record<string, Bound<"write" | "read" | "stream", unknown, Values, Values, Id>>
>;

// The declaration a trait and a subroutine share with a definition, its ports and placed traits
// beside it.
type SharedConfig<
  Hosted extends Events,
  Ev extends Events,
  In extends Events,
  M extends MemoryConfig,
  O,
  Id extends string,
  Sch extends ScheduleDecls,
  Cb,
  Tr,
  Em,
  G,
> = {
  readonly id: Id;
  readonly hostEvents?: Hosted;
  readonly events?: Ev;
  readonly internalEvents?: In;
  readonly callbacks?: Cb;
  readonly guards?: G;
  readonly emits?: Em;
  readonly memory?: M;
  readonly operations?: (tokens: { readonly E: Tokens<In, Id, ValidFills<MemoryOf<M>>> }) => O;
  readonly schedules?: Sch;
  readonly traits?: Tr;
};

/**
 * The tokens a fragment's body receives: its own definition's `S`, `E`, `O` and `C`, and its
 * `exits` and `callbacks` tokens.
 */
export type FragmentTokens<D extends AnyDefinition, Ex, Cb, G = Empty> = BodyTokens<D> & {
  readonly exits: PortTokens<"exitTo", Ex, Parts<D>["Memory"], Parts<D>["Id"]>;
  readonly callbacks: PortTokens<"notify", Cb, Parts<D>["Memory"], Parts<D>["Id"]>;
  readonly guards: GuardTokens<G, Parts<D>["Memory"], Parts<D>["Id"]>;
};

// The body function, its result captured as B and held to the fragment's body at every depth, as
// a machine's is.
type BodyOf<D, Ex, Cb, B, G = Empty> = [D] extends [AnyDefinition]
  ? (
      tokens: FragmentTokens<D, Ex, Cb, G>,
    ) => [FragmentBody<D>] extends [B] ? B : B & Exact<B, FragmentBody<D>>
  : never;

type TraitDefinition<
  Hosted extends Events,
  In extends Events,
  M extends MemoryConfig,
  O extends Readonly<Record<string, Bound>>,
  Id extends string,
  Sch extends ScheduleDecls,
  Tr extends Readonly<Record<string, Placed>>,
  Em extends EmitsConfig = Empty,
> = Definition<readonly [], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;

/**
 * Declares a trait: a fragment of memory and handlers placed on a machine's root or on a state,
 * one instance, or one copy per entry of a host list with `.each`.
 *
 * **When to use**
 *
 * For state a host repeats or several hosts share: a host places it in `traits` (`F`, `F.each`,
 * `F.resumable()`, `F.resetOn(Schema)`), raises its `hostEvents` and `events` with `E.slot.X`,
 * fills its `Flow.input` fields with `input` and hears its callbacks.
 *
 * **Details**
 *
 * Its face is a definition's: `M`, `S`, `E`, `O` and the `Event`, `State`, `Input` and `Memory`
 * Schemas, so a helper is typed with `typeof Trait.Memory.Type`; `callbacks` names its ports.
 */
export const trait = door<
  // RETURN_TYPE: the exported Trait keeps every literal type of the declaration.
  <
    const Hosted extends Events = Empty,
    const Ev extends Events = Empty,
    const In extends Events = Empty,
    M extends MemoryConfig = Empty,
    O extends OperationsOf<Id> = Empty,
    const Id extends string = string,
    const Sch extends ScheduleDecls = Empty,
    const Cb extends Ports<Callback | OptionalCallback> = Empty,
    Tr extends Readonly<Record<string, Placed>> = Empty,
    const Em extends EmitsConfig = Empty,
    const G extends Ports<GuardPort | OptionalGuard> = Empty,
    D extends AnyDefinition = TraitDefinition<Hosted & Ev, In, M, O, Id, Sch, Tr, Em>,
    B extends FragmentBody<D> = FragmentBody<D>,
  >(
    config: SharedConfig<Hosted, Ev, In, M, O, Id, Sch, Cb, Tr, Em, G>,
    body: BodyOf<NoInfer<D>, Empty, NoInfer<Cb>, B, NoInfer<G>>,
  ) => Trait<Hosted & Ev, In, M, O, Id, Sch, Cb, Tr, Em, G, never, true>
>("trait", (config: FragmentConfig, body: BodyFunction) => fragmentOf("trait", config, body));

/**
 * Declares a subroutine: a fragment that is a state, with its own states, entered at its default
 * and left by its exits.
 *
 * **When to use**
 *
 * For a step a host goes into and comes out of with an answer: a host places it as a state
 * (`{ CHALLENGE: Subroutine }`), fills its `input`, its `callbacks` and one handler per exit.
 *
 * **Details**
 *
 * Its face is a definition's, with `exits` and `callbacks` tokens beside `S`, `E` and `O`. An
 * exit is a target as a state is: a bare `exits.X` wherever a bare `S.X` works, `exits.X.from(f)`
 * for its payload.
 */
export const subroutine = door<
  // RETURN_TYPE: the exported Subroutine keeps every literal type of the declaration.
  <
    const States extends StateTree = readonly [],
    const Hosted extends Events = Empty,
    const Ev extends Events = Empty,
    const In extends Events = Empty,
    M extends MemoryConfig = Empty,
    O extends OperationsOf<Id> = Empty,
    const Id extends string = string,
    const Sch extends ScheduleDecls = Empty,
    const Ex extends Ports<Exit> = Empty,
    const Cb extends Ports<Callback | OptionalCallback> = Empty,
    Tr extends Readonly<Record<string, Placed>> = Empty,
    const Em extends EmitsConfig = Empty,
    const G extends Ports<GuardPort | OptionalGuard> = Empty,
    D extends AnyDefinition = SubroutineDefinition<States, Hosted & Ev, In, M, O, Id, Sch, Tr, Em>,
    B extends FragmentBody<D> = FragmentBody<D>,
  >(
    config: SharedConfig<Hosted, Ev, In, M, O, Id, Sch, Cb, Tr, Em, G> & {
      readonly states?: States;
      readonly default?: NamesOf<States>;
      readonly exits?: Ex;
    },
    body: BodyOf<NoInfer<D>, NoInfer<Ex>, NoInfer<Cb>, B, NoInfer<G>>,
  ) => Subroutine<States, Hosted & Ev, In, M, O, Id, Sch, Ex, Cb, Tr, Em, G, never, true>
>("subroutine", (config: FragmentConfig, body: BodyFunction) =>
  fragmentOf("subroutine", config, body),
);

type SubroutineDefinition<
  States extends StateTree,
  Hosted extends Events,
  In extends Events,
  M extends MemoryConfig,
  O extends Readonly<Record<string, Bound>>,
  Id extends string,
  Sch extends ScheduleDecls,
  Tr extends Readonly<Record<string, Placed>>,
  Em extends EmitsConfig = Empty,
> = Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;

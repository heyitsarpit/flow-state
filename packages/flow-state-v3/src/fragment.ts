import { Option } from "effect";
import {
  Abandon,
  type Compiled,
  type EventEntry,
  type PayloadInput,
  type Values,
} from "./core/compiled.ts";
import type { AnyBody, BodyFunction } from "./compile-body.ts";
import type { PortInternals } from "./compile-ports.ts";
import { notifyOf } from "./compile-ports.ts";
import type { Compile, Path } from "./compile-names.ts";
import type { Bound, Fields } from "./contract.ts";
import {
  type AnyDefinition,
  type Definition,
  type ErasedConfig,
  type EventFields,
  fragmentDefinition,
  type MemoryConfig,
  type NamesOf,
  type ScheduleDecls,
  type StateTree,
} from "./definition.ts";
import type { BodyTokens, FragmentBody, Parts } from "./derive.ts";
import type { Tokens } from "./event-tokens.ts";
import type { Placed, PortTokens, Subroutine, Trait } from "./fragment-types.ts";
import { is } from "./config.ts";
import { builder, door } from "./entry.ts";
import { invalid } from "./error.ts";
import { payloadOf } from "./events.ts";
import type { Callback, Exit, OptionalCallback } from "./flow.ts";
import type { ActionInternals } from "./handles.ts";
import { compiledFrom, type Exact, type FragmentExtras } from "./machine.ts";
import { type Container, internalsOf, isMade, made, madeCallable, ownerOf } from "./made.ts";
import { type PlacementInternals, placementsOf } from "./placement.ts";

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

// RETURN_TYPE: the Compiled event entry of a port's payload.
const entryOf = (fields: Fields): EventEntry => ({
  ...payloadOf(fields),
  public: false,
  uncertain: false,
});

// What one `whenAbandoned` element does: a callback port notified, or an operation's lanes
// cancelled; none, with its finding, for anything else.
const abandonOf = (compile: Compile, element: Container, at: Path) => {
  const notify = notifyOf(compile, element, at);

  if (Option.isSome(notify)) return Option.some(Abandon.Notify({ notify: notify.value }));

  const action =
    isMade("action")(element) && ownerOf("action", element) === compile.owner
      ? Option.some(internalsOf<ActionInternals>("action", element).make(at.join(".")))
      : Option.none();

  for (const cancel of Option.toArray(action))
    if (cancel._tag === "Cancel")
      return Option.some(
        Abandon.Cancel({ operation: cancel.operation, onDispose: cancel.onDispose }),
      );

  compile.findings.push(
    invalid(
      at,
      "WrongKind",
      "whenAbandoned lists neither a callback nor a cancel",
      "List callbacks.x.from(f) or O.x.cancel.",
    ),
  );

  return Option.none<Abandon>();
};

// What an abandoned instance does, in written order.
const abandonedOf = (compile: Compile, body: AnyBody) =>
  (body.whenAbandoned ?? []).flatMap((element, i) =>
    Option.toArray(abandonOf(compile, element, ["whenAbandoned", i])),
  );

// A fragment of either kind: its own definition, its body compiled once with its ports' tokens,
// and the face its hosts place it by.
const fragmentOf = (kind: "trait" | "subroutine", config: FragmentConfig, body: BodyFunction) => {
  const exits = config.exits ?? {};
  const callbacks = config.callbacks ?? {};
  const hosted = { ...config.hostEvents, ...config.events };

  const definition = fragmentDefinition({
    id: config.id,
    states: config.states ?? [],
    events: hosted,
    internalEvents: config.internalEvents ?? {},
    memory: config.memory ?? {},
    schedules: config.schedules ?? {},
    traits: config.traits ?? {},
    operations: config.operations ?? noOperations,
  });

  const owner = ownerOf("definition", definition);

  const tokens = {
    exits: portsOf("exitTo", { owner, fragment: config.id }, Object.keys(exits)),
    callbacks: portsOf("notify", { owner, fragment: config.id }, Object.keys(callbacks)),
  };

  // RETURN_TYPE: the written body with its declared default, as the compiler reads every body.
  const rooted: BodyFunction = (handed): AnyBody => {
    const written = body(handed);

    const start = Option.filter(
      Option.flatMap(Option.fromUndefinedOr(config.default), (name) =>
        Option.fromUndefinedOr(handed.S[name]),
      ),
      is.state,
    );

    return written.default === undefined && Option.isSome(start)
      ? { ...written, default: start.value }
      : written;
  };

  const extras: FragmentExtras = {
    tokens,
    facts: (compile, written) => ({
      kind,
      exits: new Map(Object.entries(exits).map(([name, exit]) => [name, entryOf(exit.fields)])),
      callbacks: new Map(
        Object.entries(callbacks).map(([name, port]) => [
          name,
          "of" in port
            ? { entry: entryOf(port.of.fields), optional: true }
            : { entry: entryOf(port.fields), optional: false },
        ]),
      ),
      abandoned: abandonedOf(compile, written),
    }),
  };

  const compiled = compiledFrom(definition, rooted, Option.some(extras));

  const { each, resumable, resetOn, plain } = placementsOf({ fragment: compiled, events: hosted });

  const face = {
    id: config.id,
    M: definition.M,
    S: definition.S,
    E: definition.E,
    O: definition.O,
    Event: definition.Event,
    State: definition.State,
    Input: definition.Input,
    Memory: definition.Memory,
    exits: tokens.exits,
    callbacks: tokens.callbacks,
    each,
    resumable,
    resetOn,
  };

  return made("fragment", owner, face, {
    compiled,
    placement: plain,
    kind,
    definition,
  } satisfies FragmentInternals);
};

type Events = Readonly<Record<string, EventFields>>;

type Empty = Record<never, never>;

type Ports<P> = Readonly<Record<string, P>>;

// FLOW_STATE_ALLOW_UNKNOWN: an operation of any key, as a definition's operations are.
type OperationsOf<Id extends string> = Readonly<
  Record<string, Bound<"write" | "read", unknown, Values, Values, Id>>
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
> = {
  readonly id: Id;
  readonly hostEvents?: Hosted;
  readonly events?: Ev;
  readonly internalEvents?: In;
  readonly callbacks?: Cb;
  readonly memory?: M;
  readonly operations?: (tokens: { readonly E: Tokens<In, Id> }) => O;
  readonly schedules?: Sch;
  readonly traits?: Tr;
};

/**
 * The tokens a fragment's body receives: its own definition's `S`, `E`, `O` and `C`, and its
 * `exits` and `callbacks` tokens.
 */
export type FragmentTokens<D extends AnyDefinition, Ex, Cb> = BodyTokens<D> & {
  readonly exits: PortTokens<"exitTo", Ex, Parts<D>["Memory"], Parts<D>["Id"]>;
  readonly callbacks: PortTokens<"notify", Cb, Parts<D>["Memory"], Parts<D>["Id"]>;
};

// The body function, its result captured as B and held to the fragment's body at every depth, as
// a machine's is.
type BodyOf<D, Ex, Cb, B> = [D] extends [AnyDefinition]
  ? (
      tokens: FragmentTokens<D, Ex, Cb>,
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
> = Definition<readonly [], Hosted, In, M, O, Empty, Id, Sch, Tr, true>;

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
    D extends AnyDefinition = TraitDefinition<Hosted & Ev, In, M, O, Id, Sch, Tr>,
    B extends FragmentBody<D> = FragmentBody<D>,
  >(
    config: SharedConfig<Hosted, Ev, In, M, O, Id, Sch, Cb, Tr>,
    body: BodyOf<NoInfer<D>, Empty, NoInfer<Cb>, B>,
  ) => Trait<Hosted & Ev, In, M, O, Id, Sch, Cb, Tr>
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
    D extends AnyDefinition = SubroutineDefinition<States, Hosted & Ev, In, M, O, Id, Sch, Tr>,
    B extends FragmentBody<D> = FragmentBody<D>,
  >(
    config: SharedConfig<Hosted, Ev, In, M, O, Id, Sch, Cb, Tr> & {
      readonly states?: States;
      readonly default?: NamesOf<States>;
      readonly exits?: Ex;
    },
    body: BodyOf<NoInfer<D>, NoInfer<Ex>, NoInfer<Cb>, B>,
  ) => Subroutine<States, Hosted & Ev, In, M, O, Id, Sch, Ex, Cb, Tr>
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
> = Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true>;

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
import type { Fields } from "./contract.ts";
import {
  type AnyDefinition,
  type ErasedConfig,
  type EventFields,
  fragmentDefinition,
  type StateTree,
} from "./definition.ts";
import { is } from "./config.ts";
import { builder, door } from "./entry.ts";
import { invalid } from "./error.ts";
import { payloadOf } from "./events.ts";
import type { Callback, Exit, OptionalCallback } from "./flow.ts";
import type { ActionInternals } from "./handles.ts";
import { compiledFrom, type FragmentExtras } from "./machine.ts";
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

// One port's token: bare for an empty payload, `.from(f)` to map it from the part's before view.
const portToken = (kind: "exitTo" | "notify", owner: symbol, name: string) =>
  madeCallable(
    kind,
    owner,
    builder(`${name}`, () =>
      made(kind, owner, { name }, { name, from: Option.none() } satisfies PortInternals),
    ),
    {
      name,
      from: builder(`${name}.from`, (map: (input: PayloadInput) => Values) =>
        made(kind, owner, { name }, { name, from: Option.some(map) } satisfies PortInternals),
      ),
    },
    { name, from: Option.none() } satisfies PortInternals,
  );

const portsOf = (kind: "exitTo" | "notify", owner: symbol, names: ReadonlyArray<string>) =>
  Object.fromEntries(names.map((name) => [name, portToken(kind, owner, name)]));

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
    exits: portsOf("exitTo", owner, Object.keys(exits)),
    callbacks: portsOf("notify", owner, Object.keys(callbacks)),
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

  const face = { id: config.id, E: definition.E, S: definition.S, each, resumable, resetOn };

  return made("fragment", owner, face, {
    compiled,
    placement: plain,
    kind,
    definition,
  } satisfies FragmentInternals);
};

/**
 * Declares a trait: a fragment of memory and handlers placed on a machine's root or on a state,
 * one instance, or one copy per entry of a host list with `.each`.
 */
export const trait = door<(config: FragmentConfig, body: BodyFunction) => Container>(
  "trait",
  (config: FragmentConfig, body: BodyFunction) => fragmentOf("trait", config, body),
);

/**
 * Declares a subroutine: a fragment that is a state, with its own states, entered at its default
 * and left by its exits.
 */
export const subroutine = door<(config: FragmentConfig, body: BodyFunction) => Container>(
  "subroutine",
  (config: FragmentConfig, body: BodyFunction) => fragmentOf("subroutine", config, body),
);

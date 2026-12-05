import { Option, Predicate, Result } from "effect";
import { isPlainCallback, lift } from "./core/intake.ts";
import {
  Action,
  type Alternative,
  type Schedule,
  type Denial,
  Guard,
  type GuardInput,
  type Level,
  type Node,
  type Placement,
  type SelectInput,
  Target,
  type UpdateInput,
  type Values,
} from "./core/compiled.ts";
import type { HistoryToken, StateToken } from "./definition.ts";
import type { SendInternals, SendToken } from "./send.ts";
import type { ActorRef } from "./definition.ts";
import { is } from "./config.ts";
import { invalid } from "./error.ts";
import type { TreeNode } from "./construction.ts";
import { type Compile, foreign, type Path, slotOf } from "./compile-names.ts";
import { scheduleOf } from "./compile-schedules.ts";
import {
  type ActionInternals,
  type ActivityInternals,
  checkCallbackArg,
  type GuardInternals,
  slot,
} from "./handles.ts";
import { endingOf } from "./events.ts";
import { type Container, internalsOf, isMade, madeOf } from "./made.ts";
import { emitsOf, exitOf, type ExitToken, notifiesOf, raisesOf } from "./compile-ports.ts";
import type { ActionToken, Change, ErasedPlacement, GuardToken } from "./tokens.ts";
import type { ActivityToken } from "./handle-types.ts";

// One guard element as the compiler reads it: its callback takes `never`.
type AnyGuard = StateToken | GuardToken<never> | ((input: never) => true | Denial);

// One alternative as the compiler reads it, its callbacks taking `never`.
type AnyConfig = {
  readonly target?: StateToken | HistoryToken | ExitToken | "self";
  readonly guard?: AnyGuard | ReadonlyArray<AnyGuard>;
  readonly updateMemory?: (input: never) => Values;
  readonly actions?: ReadonlyArray<ActionToken<never> | SendToken>;
  readonly raise?: ReadonlyArray<Container>;
  readonly emit?: ReadonlyArray<Container>;
  readonly notify?: ReadonlyArray<Container>;
};

/**
 * A state's body as the compiler walks it, its literal types erased: every callback takes `never`
 * and every optional record may be `undefined`, so each body a definition types assigns to it with
 * no cast, inside a generic function too.
 */
export type AnyState = {
  readonly default?: StateToken;
  readonly traits?: Readonly<Partial<Record<string, AnyFilling>>> | undefined;
  readonly input?: ((input: never) => Values) | undefined;
  readonly callbacks?: AnyHandlers | undefined;
  readonly guards?: AnyGuardFillings | undefined;
  readonly exits?: AnyHandlers | undefined;
  readonly on?:
    | Readonly<Partial<Record<string, AnyAlternative | ReadonlyArray<AnyAlternative>>>>
    | undefined;
  readonly schedules?: Readonly<Partial<Record<string, ErasedPlacement>>> | undefined;
  readonly activities?: ReadonlyArray<ActivityToken> | undefined;
  readonly states?: Readonly<Partial<Record<string, AnyState>>> | undefined;
};

/**
 * Handlers by name, as a slot's callbacks and a subroutine's exits are filled.
 */
export type AnyHandlers = Readonly<
  Partial<Record<string, AnyAlternative | ReadonlyArray<AnyAlternative>>>
>;

/**
 * A slot's filling as the compiler reads it: its input filler, its reset value, and its callbacks'
 * handlers.
 */
export type AnyFilling = {
  readonly input?: ((input: never) => Values) | undefined;
  // FLOW_STATE_ALLOW_UNKNOWN: a reset value is of its slot's declared type.
  readonly resetOn?: ((input: never) => unknown) | undefined;
  readonly callbacks?: AnyHandlers | undefined;
  readonly guards?: AnyGuardFillings | undefined;
};

/**
 * A host's fillings of a slot's guard ports as the compiler reads them, by port.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a filling's answer is checked to be true or a denial when it runs.
export type AnyGuardFillings = Readonly<Partial<Record<string, (input: never) => unknown>>>;

/**
 * A machine body as the compiler walks it: the root's state body and its `onContext` reactions;
 * a fragment's body adds what an abandoned instance does.
 */
export type AnyBody = AnyState & {
  readonly onContext?: ReadonlyArray<Change>;
  readonly onProps?: ReadonlyArray<Change>;
  readonly whenAbandoned?: ReadonlyArray<Container>;
};

/**
 * A machine's body function as the compiler calls it: the definition's `S`, `E`, `O` and its
 * `C` reactions in, the body out, their literal types erased.
 */
export type BodyFunction = (tokens: {
  readonly S: Values;
  readonly E: Values;
  readonly O: Values;
  readonly C: Values;
  readonly P: Values;
  readonly emits: Values;
  readonly exits?: Values;
  readonly callbacks?: Values;
  readonly guards?: Values;
}) => AnyBody;

const unknownEvent = (at: Path, event: string) => invalid(at, "UnknownEvent", { name: event });

// RETURN_TYPE: the Compiled shape this part builds.
const guardOf = (compile: Compile, element: AnyGuard, at: Path): Guard => {
  if (is.state(element)) {
    const path = compile.tokens.get(element);

    if (path === undefined) compile.findings.push(foreign(at));

    return Guard.InState({
      state: path ?? "",
    });
  }

  if (is.guard(element)) {
    const card = madeOf<GuardInternals>("guard", Option.some(compile.owner))(element, at);

    if (Result.isFailure(card)) {
      compile.findings.push(card.failure);

      return Guard.InState({ state: "" });
    }

    const built = card.success.internals.make(slotOf(at), at);

    if (Result.isFailure(built)) {
      compile.findings.push(...built.failure.findings);

      if (Option.isSome(built.failure.thrown)) compile.causes.push(built.failure.thrown.value);

      return Guard.InState({ state: "" });
    }

    return built.success;
  }

  return Guard.Check({
    check: slot<(input: GuardInput) => true | Denial>(slotOf(at), element),
  });
};

// RETURN_TYPE: the Compiled shape this part builds.
const targetOf = (
  compile: Compile,
  given: Option.Option<StateToken | HistoryToken | ExitToken | "self">,
  at: Path,
): Option.Option<Target> => {
  if (Option.isNone(given) || given.value === "self") return Option.none();

  const state = compile.tokens.get(given.value);

  if (state !== undefined) return Option.some(Target.State({ path: state }));

  const history = compile.histories.get(given.value);

  if (history !== undefined) return Option.some(Target.History({ path: history }));

  compile.findings.push(foreign([...at, "target"]));

  return Option.none();
};

// FLOW_STATE_ALLOW_UNKNOWN: the event a send's callback returns is checked when the turn resolves it.
type SendCallback = (input: SelectInput) => unknown;

// FLOW_STATE_ALLOW_UNKNOWN: an authored send callback, whose event is checked when the turn resolves it.
type AnyCallback = (input: never) => unknown;

// RETURN_TYPE: every form compiles to the one callback the Send action holds.
const sendEventOf = (
  compile: Compile,
  // FLOW_STATE_ALLOW_UNKNOWN: a send's event in one form: callback, ending mapping, or envelope.
  event: unknown,
  at: Path,
): Option.Option<AnyCallback> => {
  if (isPlainCallback(event)) return Option.some(event);

  const mapped = Option.filter(endingOf(event), (ending) => Option.isSome(ending.from));

  if (Option.isSome(mapped)) {
    const { event: tag, from } = mapped.value;

    if (Option.isNone(from)) return Option.none();

    const checked = checkCallbackArg(from.value, at, "sendEvent");

    if (Result.isFailure(checked)) {
      compile.findings.push(...checked.failure.findings);

      if (Option.isSome(checked.failure.thrown)) compile.causes.push(checked.failure.thrown.value);

      return Option.none();
    }

    const map = from.value;

    return Option.some((input: SelectInput) => {
      const payload = map(input, {});

      // A mapper that returns no record sends no event: the target's check refuses it.
      return Predicate.isReadonlyObject(payload) ? { ...payload, _tag: tag } : payload;
    });
  }

  const lifted = lift(event, at);

  if (Result.isFailure(lifted)) {
    compile.findings.push(lifted.failure.finding);
    compile.causes.push(lifted.failure.thrown);

    return Option.none();
  }

  const safe = lifted.success.value;

  if (
    lifted.success.cycles.length === 0 &&
    Predicate.hasProperty(safe, "_tag") &&
    Predicate.isString(safe._tag)
  )
    return Option.some(() => safe);

  compile.findings.push(invalid(at, "WrongKind", { about: "sendEvent" }));

  return Option.none();
};

const sendOf = (compile: Compile, token: SendToken, at: Path) => {
  const send = internalsOf<SendInternals>("send", token);
  const toValid = isPlainCallback(send.to);

  if (!toValid) {
    const liftedTo = lift(send.to, [...at, "to"]);

    if (Result.isFailure(liftedTo)) {
      compile.findings.push(liftedTo.failure.finding);
      compile.causes.push(liftedTo.failure.thrown);
    } else compile.findings.push(invalid([...at, "to"], "WrongKind", { about: "send" }));
  }

  const event = sendEventOf(compile, send.event, [...at, "event"]);

  return toValid && Option.isSome(event)
    ? Option.some(
        Action.Send({
          to: slot<(input: SelectInput) => ActorRef>(slotOf([...at, "to"]), send.to),
          event: slot<SendCallback>(slotOf([...at, "event"]), event.value),
        }),
      )
    : Option.none<Action>();
};

/**
 * One handler alternative as the compiler reads it.
 */
export type AnyAlternative = AnyConfig | StateToken | HistoryToken | ExitToken;

// RETURN_TYPE: a type guard states the token it narrows to.
const isExit = (raw: AnyAlternative): raw is ExitToken => isMade("exitTo")(raw);

/**
 * One alternative compiled at its place: a state or history token is its target, an exit token
 * its exit.
 */
// RETURN_TYPE: the Compiled shape this part builds.
export const alternativeOf = (compile: Compile, raw: AnyAlternative, at: Path): Alternative => {
  const config: AnyConfig = is.state(raw) || is.history(raw) || isExit(raw) ? { target: raw } : raw;

  const exit = exitOf(compile, config.target, at);

  const target = Option.isSome(exit)
    ? Option.none<Target>()
    : targetOf(compile, Option.fromUndefinedOr(config.target), at);

  const guarded = (config.guard === undefined ? [] : [config.guard].flat()).map((g, i) =>
    guardOf(compile, g, [...at, "guard", i]),
  );

  const actions = (config.actions ?? []).flatMap((a, i) => {
    const place = [...at, "actions", i];

    if (is.send(a)) return Option.toArray(sendOf(compile, a, place));

    const card = madeOf<ActionInternals>("action", Option.some(compile.owner))(a, place);

    if (Result.isFailure(card)) {
      compile.findings.push(card.failure);

      return [];
    }

    const built = card.success.internals.make(slotOf(place), place);

    if (Result.isFailure(built)) {
      compile.findings.push(...built.failure.findings);

      if (Option.isSome(built.failure.thrown)) compile.causes.push(built.failure.thrown.value);

      return [];
    }

    return [built.success];
  });

  return {
    at: slotOf(at),
    target,
    guards: guarded,
    update: Option.map(Option.fromUndefinedOr(config.updateMemory), (run) =>
      slot<(input: UpdateInput) => Values>(slotOf([...at, "updateMemory"]), run),
    ),
    actions,
    raises: raisesOf(compile, config.raise ?? [], [...at, "raise"]),
    notifies: notifiesOf(compile, config.notify ?? [], [...at, "notify"]),
    emits: emitsOf(compile, config.emit ?? [], [...at, "emit"]),
    exit,
  };
};

// RETURN_TYPE: the Compiled shape this part builds.
const levelOf = (compile: Compile, on: NonNullable<AnyState["on"]>, at: Path): Level =>
  new Map(
    Object.entries(on).flatMap(([event, handler]) => {
      if (handler === undefined) return [];

      if (!compile.events.has(event)) {
        compile.findings.push(unknownEvent([...at, "on", event], event));

        return [];
      }

      const list: ReadonlyArray<AnyAlternative> = Array.isArray(handler) ? handler : [handler];

      return [[event, list.map((raw, i) => alternativeOf(compile, raw, [...at, "on", event, i]))]];
    }),
  );

const nameOf = (here: string) => (here === "" ? "the root" : here);

const leafHasChildren = (here: string, at: Path) => invalid(at, "LeafHasChildren", { name: here });

// A compound's default child, checked to be a direct child token of this definition.
const defaultOf = (
  compile: Compile,
  given: StateToken,
  children: ReadonlySet<string>,
  here: string,
  at: Path,
) => {
  const token = compile.tokens.get(given);

  if (token === undefined) {
    compile.findings.push(foreign(at));

    return Option.none<string>();
  }

  if (!children.has(token)) {
    compile.findings.push(
      invalid(at, "DefaultNotChild", { name: String(token), other: nameOf(here) }),
    );

    return Option.none<string>();
  }

  return Option.some(token);
};

// A compound's default, or the refusal of a missing one; a leaf declares none.
const chosenOf = (
  compile: Compile,
  body: AnyState,
  children: ReadonlySet<string>,
  here: string,
  at: Path,
) => {
  if (body.default !== undefined) return defaultOf(compile, body.default, children, here, at);

  compile.findings.push(invalid(at, "MissingDefault", { name: nameOf(here) }));

  return Option.none<string>();
};

/**
 * What one state compiles to before `indexOf` derives its fields: its node without `chain`,
 * `depth` and `leaf`.
 */
export type NodeFacts = Omit<Node, "chain" | "depth" | "leaf">;

/**
 * A body compiled in one walk of the definition's tree: the root's handlers and default child, and
 * every state's facts, depth first, each parent before its children.
 */
export type Walked = {
  readonly root: Level;
  readonly rootSchedules: ReadonlyArray<Schedule>;
  readonly rootPlacements: ReadonlyArray<Placement>;
  readonly initial: string;
  readonly nodes: ReadonlyArray<NodeFacts>;
};

/**
 * Compiles a body in one walk of the definition's tree, each state's facts appended to one list:
 * its handlers, schedules and default child, its body's names checked against the tree.
 */
export const walkOf = (compile: Compile, body: AnyBody) => {
  const nodes: Array<NodeFacts> = [];

  const visit = (state: AnyState, node: Option.Option<TreeNode>, at: Path) => {
    const paths = Option.match(node, { onNone: () => compile.top, onSome: (n) => n.children });
    const here = Option.match(node, { onNone: () => "", onSome: (n) => n.path });
    const isLeaf = Option.isSome(node) && paths.length === 0;

    const { on, initial, schedules, placements } = levelFacts(
      compile,
      state,
      paths,
      here,
      isLeaf,
      at,
    );

    const written = isLeaf ? {} : (state.states ?? {});

    const children = paths.flatMap((c) =>
      Option.toArray(Option.fromUndefinedOr(compile.nodes.get(c))),
    );

    unknownStates(compile, written, children, at);

    if (Option.isSome(node))
      nodes.push({
        path: node.value.path,
        parent: node.value.parent,
        children: node.value.children,
        default: isLeaf ? Option.none() : initial,
        on,
        schedules,
        placements,
      });

    for (const child of children)
      visit(written[child.name] ?? {}, Option.some(child), [...at, "states", child.name]);

    return { on, initial, schedules, placements };
  };

  const root = visit(body, Option.none(), []);

  return {
    root: root.on,
    rootSchedules: root.schedules,
    rootPlacements: root.placements,
    initial: Option.getOrElse(root.initial, () => ""),
    nodes,
  };
};

// One state's own facts, its findings in walk order: a leaf's default, a compound's default child,
// its handlers and schedules, and a leaf's states.
const levelFacts = (
  compile: Compile,
  state: AnyState,
  paths: ReadonlyArray<string>,
  here: string,
  isLeaf: boolean,
  at: Path,
) => {
  if (isLeaf && state.default !== undefined)
    compile.findings.push(leafHasChildren(here, [...at, "default"]));

  const chosen =
    isLeaf || paths.length === 0
      ? Option.none<string>()
      : chosenOf(compile, state, new Set(paths), here, [...at, "default"]);

  const on = levelOf(compile, state.on ?? {}, at);

  const schedules = Object.entries(state.schedules ?? {}).flatMap(([name, entry]) =>
    entry === undefined ? [] : [scheduleOf(compile, name, entry, [...at, "schedules", name])],
  );

  const placements = (state.activities ?? []).flatMap((activity, i) =>
    Option.toArray(placementOf(compile, activity, [...at, "activities", i])),
  );

  if (isLeaf && state.states !== undefined)
    compile.findings.push(leafHasChildren(here, [...at, "states"]));

  return {
    on,
    schedules,
    placements,
    initial: Option.orElse(chosen, () => Option.fromUndefinedOr(paths[0])),
  };
};

// One placed read, checked to be this definition's own operation's.
const placementOf = (compile: Compile, activity: ActivityToken, at: Path) => {
  const card = madeOf<ActivityInternals>("activity", Option.some(compile.owner))(activity, at);

  if (Result.isFailure(card)) {
    compile.findings.push(card.failure);

    return Option.none<Placement>();
  }

  const built = card.success.internals.make(slotOf(at), at);

  if (Result.isFailure(built)) {
    compile.findings.push(...built.failure.findings);

    if (Option.isSome(built.failure.thrown)) compile.causes.push(built.failure.thrown.value);

    return Option.none<Placement>();
  }

  return Option.some(built.success);
};

// A body written for a state the tree does not hold below this one.
const unknownStates = (
  compile: Compile,
  written: Readonly<Partial<Record<string, AnyState>>>,
  children: ReadonlyArray<TreeNode>,
  at: Path,
) => {
  const names = new Set(children.map((c) => c.name));

  for (const key of Object.keys(written).filter((k) => !names.has(k)))
    compile.findings.push(invalid([...at, "states", key], "UnknownState", { name: key }));
};

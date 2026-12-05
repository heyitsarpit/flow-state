import { Option, Predicate, Result, Schema } from "effect";
import type { Compiled, Values } from "../core/compiled.ts";
import { inputFieldsOf, LOCAL_PREFIX } from "../core/identity.ts";
import { lift } from "../core/intake.ts";
import { Input } from "../core/step.ts";
import type { Use } from "../core/world.ts";
import { compiledOf } from "../compiled-of.ts";
import { type Finding, flowError, flowErrorOf, invalid, raise } from "../error.ts";
import { defect } from "../core/defect.ts";
import type { ActorId } from "../core/world.ts";
import type { AnyDefinition, Machine } from "../definition.ts";
import type { EventOf, Parts } from "../derive.ts";
import type { EmitHandlersOf } from "../emit-types.ts";
import { entry } from "../entry.ts";
import type { Driver } from "./driver.ts";
import type { EmitHandlers, Emits } from "./emits.ts";
import { registerEmitSource } from "./react-trace.ts";
import { actorIdOf, type ActorRef, refOf } from "./refs.ts";
import { project, type Snapshot } from "./snapshot.ts";

/**
 * A handle to an actor: it follows the identity, not the incarnation.
 *
 * **Details**
 *
 * `getSnapshot()` returns the actor's last published snapshot, the same object until a
 * publication changes it; `subscribe(listener)` is told once per such publication, and once more
 * at the Runtime's end. `onEmit(handlers)` adds a listener of the actor's emits, any of its own and, under each slot's
 * name, its fragments'; it returns the listener's stop. Listening is not a use.
 */
export type Actor<D extends AnyDefinition = AnyDefinition> = {
  readonly machine: Machine<D>;
  // A method, so a handle of one machine reads as a handle of any machine.
  send(event: EventOf<D>): void;
  readonly getSnapshot: () => Option.Option<Snapshot<D, "outside">>;
  // Adds a listener told once per publication that changes this actor's snapshot; returns its stop.
  readonly subscribe: (listener: () => void) => () => void;
  // A method, so a handle of one machine reads as a handle of any machine.
  onEmit(handlers: EmitHandlersOf<D>): () => void;
};

/**
 * What `setProps` takes: any of a local machine's props, each of its type, or `undefined` to
 * return it to its default.
 */
export type PropsPatchOf<D extends AnyDefinition> = {
  readonly [K in keyof Parts<D>["Props"]]?: Parts<D>["Props"][K] | undefined;
};

/**
 * A handle to a local actor: an actor's handle, and `setProps(patch)`, which merges the patch
 * into its props when it is served, in its place among the actor's mail.
 *
 * **Gotchas**
 *
 * - A patch with a prop its Schema refuses throws `SchemaValidation` and sends nothing.
 */
export type LocalActor<D extends AnyDefinition = AnyDefinition> = Actor<D> & {
  readonly setProps: (patch: PropsPatchOf<D>) => void;
};

/**
 * A local machine's props as given, each checked by its Schema: an unknown or refused prop throws
 * `SchemaValidation`. A prop given as `undefined` is kept, for its default.
 */
export const checkedProps = (compiled: Compiled, given: Values, what: string) => {
  const lifted = lift(given, [compiled.id, "props"]);

  if (Result.isFailure(lifted))
    return raise(flowErrorOf([lifted.failure.finding], lifted.failure.thrown));

  if (lifted.success.cycles.length > 0)
    return raise(flowError([invalid([compiled.id, "props"], "WrongKind", { about: "props" })]));

  const safe = lifted.success.value;

  if (!Predicate.isObject(safe) || Array.isArray(safe))
    return raise(
      flowError([
        {
          code: "SchemaValidation",
          path: [compiled.id, "props"],
          details: { reason: "PropsRefused", name: "props", other: what },
        },
      ]),
    );

  const entries = Object.entries(safe);

  const refused = entries.filter(
    ([name, value]) =>
      value !== undefined &&
      !Option.exists(Option.fromUndefinedOr(compiled.props.checks.get(name)), (is) =>
        is.run(value),
      ),
  );

  const [first, ...rest] = refused.map(
    ([name]) =>
      ({
        code: "SchemaValidation",
        path: [compiled.id, "props", name],
        details: { reason: "PropsRefused", name, other: what },
      }) satisfies Finding,
  );

  if (first !== undefined) raise(flowError([first, ...rest]));

  return Object.fromEntries(entries);
};

// The Runtime and identity each handle belongs to, kept beside it rather than on it, so no
// caller reaches the driver through a handle.
const handles = new WeakMap<WeakKey, { readonly runtime: Driver; readonly actor: ActorId }>();

// The Runtime each React bridge handle belongs to and the identity it names now: none before
// its first attach.
const bridged = new WeakMap<
  WeakKey,
  {
    readonly runtime: Driver;
    readonly identity: () => Option.Option<ActorId>;
    readonly named: Option.Option<ActorId>;
  }
>();

/**
 * Records how a React bridge handle names its actor, so a Runtime word given the handle reaches
 * the actor its component attached; `named` is a shared bridge's identity, known before attach.
 */
export const registerBridge = (
  handle: Actor,
  runtime: Driver,
  identity: () => Option.Option<ActorId>,
  named: Option.Option<ActorId>,
) => {
  bridged.set(handle, { runtime, identity, named });
};

/**
 * The Runtime a React bridge handle belongs to and the identity it names now, or none when the
 * handle is no bridge's.
 */
export const bridgeOf = (target: Actor | ActorRef) => Option.fromUndefinedOr(bridged.get(target));

// How each handle a Runtime or a React bridge made adds an `onEmit` record with its types erased.
const listening = new WeakMap<WeakKey, (handlers: EmitHandlers) => () => void>();

/**
 * Records how a handle adds an `onEmit` record with its types erased, for the binding's own
 * listeners, which copy a record's emits.
 */
export const registerListen = (handle: Actor, listen: (handlers: EmitHandlers) => () => void) => {
  listening.set(handle, listen);
};

/**
 * Adds an `onEmit` record to a handle with its types erased; returns its stop.
 */
export const listenErased = (handle: Actor, handlers: EmitHandlers) =>
  (listening.get(handle) ?? defect("a handle with no emit listeners"))(handlers);

/**
 * Whether a target is a handle a Runtime made, rather than a ref.
 */
// RETURN_TYPE: a type guard states the type it narrows to.
export const isHandle = (target: Actor | ActorRef): target is Actor => handles.has(target);

/**
 * The Runtime and identity a handle belongs to.
 */
export const linkOf = (handle: Actor) =>
  handles.get(handle) ?? defect("a handle without its Runtime");

/**
 * A Runtime's handle makers: each handle sends to, reads and listens to one identity of it; a
 * local actor's also sets its props.
 */
export const makeHandles = (driver: Driver, emits: Emits, hold: (machine: Machine) => void) => {
  registerEmitSource(driver, emits.current);

  let locals = 0;

  const register = <H extends Actor>(handle: H, actor: ActorId) => {
    handles.set(handle, { runtime: driver, actor });
    registerListen(handle, (handlers) => emits.listen(actor, handlers));

    return handle;
  };

  // RETURN_TYPE: the Actor contract keeps its machine's definition type.
  const fields = <D extends AnyDefinition>(machine: Machine<D>, actor: ActorId): Actor<D> => ({
    machine,
    send: entry(`send to ${actor.name}`, (event: EventOf<D>) => {
      const lifted = lift(event, ["send"]);

      if (Result.isFailure(lifted))
        return raise(flowErrorOf([lifted.failure.finding], lifted.failure.thrown));

      if (lifted.success.cycles.length > 0) return driver.send(actor, "", {});

      const safe = lifted.success.value;

      // An event a caller without types sent: no tag names no event, so the driver refuses it.
      if (
        !Predicate.isObject(safe) ||
        !Predicate.hasProperty(safe, "_tag") ||
        !Predicate.isString(safe._tag)
      )
        return driver.send(actor, "", {});

      const { _tag: tag, ...payload } = safe;
      driver.send(actor, tag, payload);
    }),
    getSnapshot: entry(`getSnapshot of ${actor.name}`, () =>
      project<D>(driver.publication.view(actor, compiledOf(machine))),
    ),
    subscribe: entry(`subscribe to ${actor.name}`, (listener: () => void) =>
      driver.publication.subscribe(actor, listener),
    ),
    onEmit: entry(`onEmit of ${actor.name}`, (handlers: EmitHandlersOf<D>) =>
      emits.listen(actor, handlers),
    ),
  });

  const shared = <D extends AnyDefinition>(machine: Machine<D>, actor: ActorId) =>
    register(fields(machine, actor), actor);

  // RETURN_TYPE: the LocalActor contract keeps its machine's definition type.
  const local = <D extends AnyDefinition>(machine: Machine<D>, actor: ActorId): LocalActor<D> =>
    register(
      {
        ...fields(machine, actor),
        setProps: entry(`setProps of ${actor.name}`, (patch: Values) => {
          const what = `setProps of ${actor.name}`;
          driver.offer(
            Input.Props({ actor, patch: checkedProps(compiledOf(machine), patch, what) }),
            what,
          );
        }),
      },
      actor,
    );

  const createFromUnknown = <D extends AnyDefinition>(
    machine: Machine<D>,
    // FLOW_STATE_ALLOW_UNKNOWN: caller options read once through lift before ref/props validation.
    options: unknown,
    use: Use,
    minted: (handle: LocalActor<D>) => void = () => undefined,
  ) => {
    const compiled = compiledOf(machine);
    const what = `createActor ${compiled.id}`;

    const lifted = lift(options, [compiled.id, "createActor"]);

    if (Result.isFailure(lifted))
      return raise(flowErrorOf([lifted.failure.finding], lifted.failure.thrown));

    if (lifted.success.cycles.length > 0)
      return raise(flowError([invalid([compiled.id], "WrongKind", { about: "configuration" })]));

    const rawOptions = lifted.success.value;

    if (
      !Predicate.isObject(rawOptions) ||
      Array.isArray(rawOptions) ||
      Predicate.isFunction(rawOptions)
    )
      return raise(flowError([invalid([compiled.id], "WrongKind", { about: "configuration" })]));

    const rawInput = Predicate.hasProperty(rawOptions, "input") ? rawOptions.input : undefined;

    const rawProps =
      Predicate.hasProperty(rawOptions, "props") && rawOptions.props !== undefined
        ? rawOptions.props
        : {};

    if (inputFieldsOf(compiled).length > 0) actorIdOf(refOf(machine, rawInput, {}));

    // FLOW_STATE_ALLOW_UNKNOWN: decoded input/props fields checked cleanly via Schema.Unknown.
    const UnknownRecord = Schema.Record(Schema.String, Schema.Unknown);
    const inputRecord = Schema.decodeUnknownResult(UnknownRecord)(rawInput);

    const safeInput = Result.match(inputRecord, {
      onSuccess: (record) => record,
      onFailure: () =>
        rawInput === undefined
          ? {}
          : raise(
              flowError([
                {
                  code: "SchemaValidation",
                  path: [compiled.id],
                  details: { reason: "InputUnencodable", name: compiled.id },
                },
              ]),
            ),
    });

    const propsRecord = Schema.decodeUnknownResult(UnknownRecord)(rawProps);

    if (Result.isFailure(propsRecord))
      return raise(
        flowError([
          {
            code: "SchemaValidation",
            path: [compiled.id, "props"],
            details: { reason: "PropsRefused", name: "props", other: what },
          },
        ]),
      );

    const props = Object.fromEntries(
      Object.entries(checkedProps(compiled, propsRecord.success, what)).filter(
        ([, value]) => value !== undefined,
      ),
    );

    const actor = { machine: compiled.id, name: `${LOCAL_PREFIX}${locals + 1}` };
    const handle = local(machine, actor);
    hold(machine);
    minted(handle);
    driver.offer(Input.Create({ actor, input: safeInput, props, use }), what);
    locals += 1;

    return handle;
  };

  const createLocal = <D extends AnyDefinition>(
    machine: Machine<D>,
    options: { readonly input: Parts<D>["Input"]; readonly props: Values },
    use: Use,
    minted: (handle: LocalActor<D>) => void,
  ) => createFromUnknown(machine, options, use, minted);

  return { shared, local, createLocal, createFromUnknown };
};

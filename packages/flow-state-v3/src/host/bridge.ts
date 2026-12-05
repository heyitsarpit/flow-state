import { Option, Predicate } from "effect";
import { defect } from "../core/defect.ts";
import { flowError, raise } from "../error.ts";
import { endingOf } from "../events.ts";
import type { Actor } from "./actor-handle.ts";
import {
  actorOfHandle,
  type Connection,
  connectionAt,
  coreOfActor,
  callbackAt,
  declareCallback,
  fire,
  heard,
  noting,
  type Origin,
  Sends,
  type SurfaceCore,
} from "./surface.ts";

type Tagged = { readonly _tag: string };

// FLOW_STATE_ALLOW_UNKNOWN: a gesture's event, React's or the DOM's, read only for its marks.
type Gesture = unknown;

// FLOW_STATE_ALLOW_UNKNOWN: a row as an untyped caller wrote it.
type RowValue = unknown;

// FLOW_STATE_ALLOW_UNKNOWN: a library callback's arguments, read only for an event and a reason.
type CallbackArgs = ReadonlyArray<unknown>;

const skipped = new WeakSet();
const presentingEvents = new WeakSet();

// The event and its native event, each a key a skip or a presenting mark is kept under.
const keysOf = (e: Gesture) => {
  if (!Predicate.isObject(e)) return [];

  const native = Predicate.hasProperty(e, "nativeEvent") ? e.nativeEvent : undefined;

  return Predicate.isObject(native) ? [e, native] : [e];
};

/**
 * Marks a gesture so its `handle` row sends nothing: called from the user's handler or `also`.
 */
export const skip = (e: Gesture) => {
  for (const key of keysOf(e)) skipped.add(key);
};

/**
 * Whether a gesture happens inside a player, where the frame shown is recorded and sends are inert.
 */
export const presenting = (e: Gesture) => keysOf(e).some((key) => presentingEvents.has(key));

const isSkipped = (e: Gesture) => keysOf(e).some((key) => skipped.has(key));

// FLOW_STATE_ALLOW_UNKNOWN: a row or a callback's result, read for its tag.
// RETURN_TYPE: a type guard states the type it narrows to.
const isTagged = (value: unknown): value is Tagged =>
  Predicate.hasProperty(value, "_tag") && Predicate.isString(value._tag);

// FLOW_STATE_ALLOW_UNKNOWN: a value an untyped caller may pass as an event.
const isEvent = (value: unknown): value is Event =>
  Predicate.hasProperty(value, "isTrusted") &&
  Predicate.isBoolean(value.isTrusted) &&
  Predicate.hasProperty(value, "type") &&
  Predicate.isString(value.type);

// FLOW_STATE_ALLOW_UNKNOWN: a gesture's native event, when it has one.
const nativeOf = (e: Gesture) => {
  const native = Predicate.hasProperty(e, "nativeEvent") ? e.nativeEvent : e;

  return isEvent(native) ? Option.some(native) : Option.none();
};

// RETURN_TYPE: the input kinds Origin names, not every string.
const inputOf = (e: Option.Option<Event>): Origin["input"] =>
  Option.match(e, {
    onNone: () => "programmatic",
    onSome: (event) => (event.isTrusted ? trustedInputOf(event) : "programmatic"),
  });

// RETURN_TYPE: the input kinds Origin names, not every string.
const trustedInputOf = (event: Event): Origin["input"] => {
  const pointer = Predicate.hasProperty(event, "pointerType") ? event.pointerType : "";

  if (pointer === "mouse" || pointer === "touch" || pointer === "pen") return pointer;

  if (event.type.startsWith("key")) return "keyboard";

  if (event.type === "click" && Predicate.hasProperty(event, "detail") && event.detail === 0)
    return "virtual";

  return Predicate.hasProperty(event, "clientX") ? "mouse" : "virtual";
};

// RETURN_TYPE: the Origin contract observers read.
const originOf = (
  via: Origin["via"],
  source: Origin["source"],
  name: string,
  e: Option.Option<Event>,
  reason: Option.Option<string>,
): Origin => {
  const base = {
    via,
    source,
    name,
    input: inputOf(e),
    trusted: Option.exists(e, (event) => event.isTrusted),
  };

  return Option.match(reason, { onNone: () => base, onSome: (r) => ({ ...base, reason: r }) });
};

// FLOW_STATE_ALLOW_UNKNOWN: a payload value, walked for DOM nodes.
const isNode = (value: unknown) =>
  Predicate.hasProperty(value, "nodeType") &&
  Predicate.isNumber(value.nodeType) &&
  Predicate.hasProperty(value, "ownerDocument");

// The first field of a payload that holds a DOM node, at any depth.
// FLOW_STATE_ALLOW_UNKNOWN: a payload value, walked for DOM nodes.
type Walked = unknown;

// RETURN_TYPE: a recursive predicate states its result.
const nodeIn = (value: Walked, seen: Set<WeakKey>): boolean => {
  if (isNode(value)) return true;

  if (!Predicate.isObject(value) || seen.has(value)) return false;
  seen.add(value);

  return Object.values(value).some((v) => nodeIn(v, seen));
};

// A built payload's fields as its map returned them, before the constructor copies them.
// FLOW_STATE_ALLOW_UNKNOWN: what a map returned.
const refuseNodes = (tag: string, fields: unknown) => {
  const field = Predicate.isObject(fields)
    ? Object.entries(fields).find(([, v]) => nodeIn(v, new Set()))
    : undefined;

  if (field === undefined) return;

  raise(
    flowError([
      {
        code: "InvalidEvent",
        path: ["E", tag, field[0]],
        details: { reason: "PayloadRefused", name: tag },
      },
    ]),
  );
};

/**
 * Sends a gesture's event through its Surface: tells observers of the Fired record, then sends
 * unless the builder returned null.
 */
const deliver = (
  core: SurfaceCore,
  actor: Actor,
  connection: Option.Option<Connection>,
  event: Option.Option<Tagged>,
  origin: () => Origin,
) => {
  if (heard(core))
    fire(core, {
      actor: actorOfHandle(actor),
      connection: Option.getOrNull(connection),
      event: Option.getOrNull(event),
      origin: origin(),
    });

  // A live trace notes the origin before the send, so it stands ahead of the turn's evidence.
  if (noting(core))
    Option.map(event, (e) =>
      Option.map(core.trace, (t) =>
        t.note({ actor: actorOfHandle(actor), event: e._tag, origin: origin() }),
      ),
    );

  Option.map(event, (e) => core.send(actor, e));
};

/**
 * How one row of `handle` sends: what its Connection declares (none for `also` alone), how it
 * builds its event from the gesture, and the user's `also`.
 */
export type RowPlan = {
  readonly sends: Option.Option<Sends>;
  readonly build: (e: Gesture) => Option.Option<Tagged>;
  readonly also: Option.Option<(e: Gesture) => void>;
};

// FLOW_STATE_ALLOW_UNKNOWN: a value a caller passed where a handler goes.
const isHandler = (value: unknown): value is (e: Gesture) => void => Predicate.isFunction(value);

// FLOW_STATE_ALLOW_UNKNOWN: an event mapping's token, called with the built fields.
const isToken = (value: unknown): value is (...fields: ReadonlyArray<unknown>) => Tagged =>
  Predicate.isFunction(value);

/**
 * A user handler from props or a row's `also`, when the value is one.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a value a caller passed where a handler goes.
export const handlerOf = (value: unknown) =>
  isHandler(value)
    ? Option.some((e: Gesture) => {
        value(e);
      })
    : Option.none();

// RETURN_TYPE: the part of a RowPlan a send decides.
const sendPlan = (value: RowValue): Pick<RowPlan, "sends" | "build"> =>
  Option.match(endingOf(value), {
    onSome: (made) => {
      const token = made.token;

      if (!isToken(token)) return defect("an event mapping without its token");

      return Option.match(made.from, {
        onNone: () => {
          const event: Tagged = token();

          return { sends: Option.some(Sends.Fixed({ event })), build: () => Option.some(event) };
        },
        onSome: (map) => ({
          sends: Option.some(Sends.Built({ tag: made.event })),
          build: (e: Gesture) => {
            // FLOW_STATE_ALLOW_UNKNOWN: a mapping may return null to send nothing.
            const fields: unknown = map(e, undefined);

            if (fields === null) return Option.none();
            refuseNodes(made.event, fields);

            const event: Tagged = token(fields);

            return Option.some(event);
          },
        }),
      });
    },
    onNone: () => {
      if (isTagged(value))
        return {
          sends: Option.some(Sends.Fixed({ event: value })),
          build: () => Option.some(value),
        };

      return defect("a handle row that is no event, mapping or { send, also }");
    },
  });

/**
 * Reads one row: a fixed event, a built one (`.from`), or `{ send?, also? }`.
 */
// RETURN_TYPE: the RowPlan contract both renderers read.
export const rowPlan = (value: RowValue): RowPlan => {
  const kept =
    Predicate.isObject(value) &&
    !Predicate.hasProperty(value, "_tag") &&
    Option.isNone(endingOf(value)) &&
    (Predicate.hasProperty(value, "send") || Predicate.hasProperty(value, "also"));

  if (!kept) return { ...sendPlan(value), also: Option.none() };

  const also = Predicate.hasProperty(value, "also") ? handlerOf(value.also) : Option.none();

  return Predicate.hasProperty(value, "send") && value.send !== undefined
    ? { ...sendPlan(value.send), also }
    : { sends: Option.none(), build: () => Option.none(), also };
};

/**
 * The Surface behind an actor handle `handle` was given.
 */
export const coreFor = (actor: Actor) =>
  Option.getOrElse(coreOfActor(actor), () =>
    defect("handle was given an actor no Runtime or frame made"),
  );

/**
 * One prop's or DOM event's declaration: its name, the row's plan and the user's own handler.
 */
export type Declared = {
  readonly name: string;
  readonly plan: RowPlan;
  readonly user: Option.Option<(e: Gesture) => void>;
  // Whether the element's gesture runs it: false for a declaration that only names a control.
  readonly listen: boolean;
};

/**
 * Runs one gesture through a declared row: the user's handler, then `also`, then, unless one of
 * them skipped it, the builder and the send. A builder that throws is rethrown, nothing sent.
 */
export const runGesture = (
  core: SurfaceCore,
  actor: Actor,
  source: Origin["source"],
  declared: Declared,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- a gesture's currentTarget may be null
  el: Element | null,
  e: Gesture,
) => {
  if (core.presenting) for (const key of keysOf(e)) presentingEvents.add(key);

  Option.map(declared.user, (user) => user(e));
  Option.map(declared.plan.also, (also) => also(e));

  if (isSkipped(e) || Option.isNone(declared.plan.sends)) return;

  const event = declared.plan.build(e);

  deliver(core, actor, connectionAt(core, el, declared.name), event, () =>
    originOf("prop", source, declared.name, nativeOf(e), Option.none()),
  );
};

/**
 * The Connections a set of declared rows registers on one element: rows with something to send.
 */
export const connectionsOf = (
  actor: Actor,
  source: Origin["source"],
  el: Element,
  declared: ReadonlyArray<Declared>,
) =>
  declared.flatMap((d) =>
    Option.match(d.plan.sends, {
      onNone: () => [],
      // RETURN_TYPE: one Connection, as the flatMap's other branch returns none.
      onSome: (sends): ReadonlyArray<Connection> => [
        { actor: actorOfHandle(actor), source, name: d.name, target: el, sends },
      ],
    }),
  );

// FLOW_STATE_ALLOW_UNKNOWN: an event constructor, read for its tag.
const tagOfToken = (token: unknown) =>
  Predicate.hasProperty(token, "tag") && Predicate.isString(token.tag)
    ? token.tag
    : defect("a sends entry that is no event constructor");

// The first argument that is an event, or a library's details with an event and a reason.
const callbackOrigin = (args: CallbackArgs, name: string, source: Origin["source"]) => {
  const details = args.find(
    (a) => isEvent(a) || (Predicate.hasProperty(a, "event") && Predicate.hasProperty(a, "reason")),
  );

  const inner = Predicate.hasProperty(details, "event") ? details.event : undefined;
  const event = isEvent(details) ? Option.some(details) : Option.liftPredicate(inner, isEvent);

  const reason =
    Predicate.hasProperty(details, "reason") && Predicate.isString(details.reason)
      ? Option.some(details.reason)
      : Option.none();

  return originOf("callback", source, name, event, reason);
};

/**
 * A library callback's Connection: its actor, renderer, name (`"callback"` unless given) and the
 * tags of its listed events.
 */
// RETURN_TYPE: the Connection contract the registry and observers read.
export const callbackConnection = (
  actor: Actor,
  source: Origin["source"],
  // FLOW_STATE_ALLOW_UNKNOWN: the listed event constructors, read for their tags.
  options: { readonly sends: ReadonlyArray<unknown>; readonly name: Option.Option<string> },
): Connection => ({
  actor: actorOfHandle(actor),
  source,
  name: Option.getOrElse(options.name, () => "callback"),
  target: null,
  sends: Sends.Callback({ tags: options.sends.map(tagOfToken) }),
});

/**
 * A library callback: its Connection is declared now, keyed by actor, name and listed events; each
 * call builds an event, sends it when listed, and tells observers of an unlisted one without
 * sending it.
 */
export const makeCallback = <Args extends CallbackArgs>(
  actor: Actor,
  source: Origin["source"],
  // FLOW_STATE_ALLOW_UNKNOWN: what the callback built, read for its tag.
  build: (...args: Args) => unknown,
  // FLOW_STATE_ALLOW_UNKNOWN: the listed event constructors, read for their tags.
  options: {
    readonly sends: ReadonlyArray<unknown>;
    readonly name: Option.Option<string>;
    // Whether making and calling it registers its Connection; a held callback's holder does.
    readonly declares: boolean;
  },
) => {
  const core = coreFor(actor);
  const declared = callbackConnection(actor, source, options);
  const { name } = declared;
  const tags = Sends.$is("Callback")(declared.sends) ? declared.sends.tags : [];

  if (options.declares) declareCallback(core, declared);

  return (...args: Args) => {
    if (core.presenting)
      for (const arg of args)
        for (const key of keysOf(Predicate.hasProperty(arg, "event") ? arg.event : arg))
          presentingEvents.add(key);

    const built = build(...args);

    // Looked up at the call, so a callback made before the Surface was observed is still named.
    const connection = options.declares
      ? declareCallback(core, declared)
      : callbackAt(core, declared);

    const event = Option.liftPredicate(built, isTagged);

    const origin = () => callbackOrigin(args, name, source);

    if (Option.exists(event, (e) => !tags.includes(e._tag))) {
      if (heard(core))
        fire(core, {
          actor: actorOfHandle(actor),
          connection: Option.getOrNull(connection),
          event: Option.getOrNull(event),
          origin: origin(),
        });

      return;
    }

    deliver(core, actor, connection, event, origin);
  };
};

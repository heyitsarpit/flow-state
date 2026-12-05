import { Cause, Option, Predicate, Result, Schema } from "effect";
import type { Values } from "../core/compiled.ts";
import type { EvidenceOf } from "../core/evidence.ts";
import { LOCAL_PREFIX } from "../core/identity.ts";
import { lift } from "../core/intake.ts";
import { flowError, flowErrorOf, invalid, raise } from "../error.ts";
import { addressOf } from "../core/instances.ts";
import { type ActorId, actorKey } from "../core/world.ts";

/**
 * An `onEmit` record as the listener sets hold it, behind the face: the handle's `onEmit` takes
 * `EmitHandlersOf<D>`, typed by the definition's emits and slots, and only this owner reads the
 * record erased, by key.
 */
// FLOW_STATE_ALLOW_UNKNOWN: an authored record of handlers and records, read by key.
export type EmitHandlers = Readonly<Record<string, unknown>>;

// FLOW_STATE_ALLOW_UNKNOWN: an authored handler: a root emit's hears its payload, a fragment's its keys too.
type Heard = (
  payload: Values,
  ...heard: ReadonlyArray<{ readonly key: unknown; readonly keys: unknown }>
) => void;

type Listener = { readonly handlers: EmitHandlers };

// A slot's record of handlers in an `onEmit` record.
// FLOW_STATE_ALLOW_UNKNOWN: an authored record's value, recognised as a plain record.
// RETURN_TYPE: a type guard states the record it narrows to.
const isRecord = (x: unknown): x is EmitHandlers =>
  Predicate.isObject(x) &&
  !Array.isArray(x) &&
  !Predicate.isFunction(x) &&
  !(x instanceof Map || x instanceof Set || Predicate.isDate(x) || Predicate.isRegExp(x));

// FLOW_STATE_ALLOW_UNKNOWN: external record structure decoded via Schema.Record at onEmit entry.
const HandlerRecordSchema = Schema.Record(Schema.String, Schema.Unknown);

const decodeHandlerRecord = (
  // FLOW_STATE_ALLOW_UNKNOWN: raw object record validated before entering emit listener sets.
  candidate: unknown,
  path: ReadonlyArray<string | number>,
) =>
  Result.getOrElse(
    Result.mapError(Schema.decodeUnknownResult(HandlerRecordSchema)(candidate), () =>
      flowError([invalid(path, "WrongKind", { about: "emit" })]),
    ),
    raise,
  );

const validateHandlerTree = (root: EmitHandlers, basePath: ReadonlyArray<string | number>) => {
  const stack: Array<{
    readonly node: EmitHandlers;
    readonly path: ReadonlyArray<string | number>;
  }> = [{ node: root, path: basePath }];

  for (let current = stack.pop(); current !== undefined; current = stack.pop())
    for (const [slotKey, entryValue] of Object.entries(current.node)) {
      if (entryValue === undefined || Predicate.isFunction(entryValue)) continue;

      const at = [...current.path, slotKey];

      if (!isRecord(entryValue))
        return raise(flowError([invalid(at, "WrongKind", { about: "emit" })]));

      stack.push({ node: decodeHandlerRecord(entryValue, at), path: at });
    }
};

// Lifts and validates an `onEmit` record once upfront so a malformed or hostile record fails immediately.
// FLOW_STATE_ALLOW_UNKNOWN: untrusted caller value admitted cleanly into a plain lifted record.
const admitEmitHandlers = (actor: ActorId, raw: unknown) => {
  const path = [actor.machine, actor.name, "onEmit"] as const;
  const lifted = lift(raw, path);

  if (Result.isFailure(lifted))
    return raise(flowErrorOf([lifted.failure.finding], lifted.failure.thrown));

  if (lifted.success.cycles.length > 0 || !isRecord(lifted.success.value))
    return raise(flowError([invalid(path, "WrongKind", { about: "emit" })]));

  const root = decodeHandlerRecord(lifted.success.value, path);
  validateHandlerTree(root, path);

  return root;
};

// A handler of an `onEmit` record: the record was typed by the actor's own emits, so a function
// under an emit's name hears that emit's payload.
// FLOW_STATE_ALLOW_UNKNOWN: an authored record's value, recognised as a function.
// RETURN_TYPE: a type guard states the handler it narrows to.
const isHeard = (x: unknown): x is Heard => Predicate.isFunction(x);

// The handler of one emit in a listener's record: down each slot of its address, then the name;
// none when the record leaves it out or the address does not parse.
const handlerAt = (handlers: EmitHandlers, address: string, name: string) =>
  Option.flatMap(addressOf(address), (segments) => {
    const scope = segments.reduce<Option.Option<EmitHandlers>>(
      (at, segment) =>
        Option.flatMap(at, (record) =>
          Object.hasOwn(record, segment.slot)
            ? Option.filter(Option.fromUndefinedOr(record[segment.slot]), isRecord)
            : Option.none(),
        ),
      Option.some(handlers),
    );

    const keys = segments.flatMap((s) => Option.toArray(s.key));

    return Option.flatMap(scope, (record) =>
      Object.hasOwn(record, name)
        ? Option.map(Option.filter(Option.fromUndefinedOr(record[name]), isHeard), (handler) => ({
            handler,
            root: segments.length === 0,
            heard: { key: keys.at(-1), keys },
          }))
        : Option.none(),
    );
  });

/**
 * The listener sets of a Runtime's actors, by identity: the one owner of who hears an actor's
 * emits.
 *
 * **Details**
 *
 * `listen` adds a record last and returns its stop. `deliver` runs once per publishing slice with
 * the emits of every turn since the last publication, in turn order: each listener of each emit's
 * actor, from the set as it stood when the delivery began, each call guarded on its own, a throw
 * one report on the host's page, the listener kept. A local actor that finished in those turns is
 * released after its emits are delivered. A shared actor's listeners follow its identity across
 * incarnations; `clear` drops every set when the Runtime is disposed.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a listener throws whatever it throws, kept whole as the report's cause.
export const makeEmits = (report: (cause: Cause.Cause<unknown>) => void) => {
  const sets = new Map<string, ReadonlyArray<Listener>>();
  let current = Option.none<EvidenceOf<"Emitted">>();

  const listen = (actor: ActorId, handlers: EmitHandlers) => {
    const listener: Listener = { handlers: admitEmitHandlers(actor, handlers) };
    const key = actorKey(actor);
    sets.set(key, [...(sets.get(key) ?? []), listener]);

    return () => {
      const left = (sets.get(key) ?? []).filter((l) => l !== listener);

      if (left.length === 0) sets.delete(key);
      else sets.set(key, left);
    };
  };

  // One listener hears one emit, if its record names it; a throw is one report.
  const tell = (listener: Listener, e: EvidenceOf<"Emitted">) => {
    const found = handlerAt(listener.handlers, e.address, e.name);

    if (Option.isSome(found)) {
      const entry = found.value;
      const { handler } = entry;
      const prev = current;

      current = Option.some(e);

      const ran = Result.try(() =>
        entry.root ? handler(e.payload) : handler(e.payload, entry.heard),
      );

      current = prev;

      if (Result.isFailure(ran))
        report(
          Cause.die(
            flowErrorOf(
              [
                {
                  code: "Defect",
                  path: [e.actor.machine, e.actor.name, "onEmit", e.name],
                  details: { reason: "ListenerThrew", name: e.name },
                },
              ],
              ran.failure,
            ),
          ),
        );
    }
  };

  const deliver = (
    emitted: ReadonlyArray<EvidenceOf<"Emitted">>,
    finished: ReadonlyArray<ActorId>,
  ) => {
    const now = new Map(sets);

    for (const e of emitted)
      for (const listener of now.get(actorKey(e.actor)) ?? []) tell(listener, e);

    for (const actor of finished)
      if (actor.name.startsWith(LOCAL_PREFIX)) sets.delete(actorKey(actor));
  };

  return { listen, deliver, clear: () => sets.clear(), current: () => current };
};

/**
 * A Runtime's emit listeners.
 */
export type Emits = ReturnType<typeof makeEmits>;

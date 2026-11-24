import { Equal, Option, Predicate, Result } from "effect";
import { encodeCanonical } from "./codec.ts";
import { type Compiled, InternalsId, type Values } from "./compiled.ts";
import type { Instance } from "./instances.ts";
import {
  encodePosition,
  type FieldWrite,
  instancePart,
  keptText,
  readText,
  type PartOf,
  writtenText,
} from "./record.ts";
import type { ScheduleMap } from "./record-shape.ts";
import { savedSchedulesOf, savedScopeOf } from "./schedule-restore.ts";
import { stampOf } from "./stamp.ts";
import type { Tx } from "./tx.ts";
import {
  type ActorId,
  actorKey,
  type ActorRecord,
  type Incarnation,
  type Wiring,
  type World,
} from "./world.ts";

// Each live incarnation's last record text with the graph it was encoded with: an incarnation is
// immutable, so the same one under the same bindings encodes the same text.
const texts = new WeakMap<
  Incarnation,
  { readonly graph: Wiring; readonly text: Result.Result<string, string> }
>();

// Each live instance's saved schedules and record part, written once: an instance is immutable,
// so the same one saves the same part.
const saved = new WeakMap<
  Instance,
  { readonly schedules: ScheduleMap; readonly part: ReturnType<typeof instancePart> }
>();

// An instance's saved schedules and part, kept by the instance.
const savedOf = (instance: Instance) => {
  const known = saved.get(instance);

  if (known !== undefined) return known;

  const schedules = savedScopeOf(instance.slot.fragment, instance.state, instance.schedules);
  const made = { schedules, part: instancePart(instance, schedules) };
  saved.set(instance, made);

  return made;
};

const livePart: PartOf = (instance) => savedOf(instance).part;

// An instance's saved schedules written afresh.
const writtenSchedules = (instance: Instance) =>
  savedScopeOf(instance.slot.fragment, instance.state, instance.schedules);

const sameGraph = (a: Wiring, b: Wiring) =>
  a.size === b.size && [...a].every(([key, bound]) => b.get(key) === bound);

/**
 * Reads a live identity's incarnation by its id.
 */
export type IncarnationOf = Tx["incarnationOf"];

// The bindings of every provider up a consumer's graph: a provider started for it again, saved or
// not, binds as it did, even when it has no record of its own yet.
const graphOf = (incarnationOf: IncarnationOf, incarnation: Incarnation) => {
  const graph = new Map<string, ReadonlyMap<string, ActorId>>();

  // RETURN_TYPE: recursive: a provider's own providers are read on the way up.
  const walk = (consumer: Incarnation): void => {
    for (const provider of consumer.bound.values()) {
      const key = actorKey(provider);
      const live = incarnationOf(provider);

      if (live !== undefined && !graph.has(key)) {
        graph.set(key, live.bound);
        walk(live);
      }
    }
  };

  walk(incarnation);

  return graph;
};

/**
 * A live incarnation's record, each instance's saved schedules read by `schedulesOf`.
 */
// RETURN_TYPE: the Runtime's copy of a record, whose schedule list stays the record's shape.
export const recordOf = (
  machines: ReadonlyMap<string, Compiled>,
  incarnationOf: IncarnationOf,
  incarnation: Incarnation,
  graph: Wiring = graphOf(incarnationOf, incarnation),
  schedulesOf: (instance: Instance) => ScheduleMap = (i) => savedOf(i).schedules,
): ActorRecord => ({
  actor: incarnation.actor,
  state: incarnation.state,
  memory: incarnation.memory,
  instances: incarnation.instances,
  instanceSchedules: new Map(
    [...incarnation.instances.values()].map((i) => [i.at, schedulesOf(i)] as const),
  ),
  schedules: savedSchedulesOf(machines, incarnation),
  context: incarnation.bound,
  seen: new Map([...incarnation.context].filter(([slot]) => incarnation.bound.has(slot))),
  baselines: incarnation.baselines,
  graph,
});

/**
 * A record's text, each instance's part read by `partOf` and each memory field written by `write`.
 */
export const textOf = (
  machines: ReadonlyMap<string, Compiled>,
  record: ActorRecord,
  partOf: PartOf,
  write: FieldWrite = keptText,
) => {
  const compiled = machines.get(record.actor.machine);

  return compiled === undefined
    ? Result.fail("machine")
    : encodePosition(machines, compiled, record, Option.some(stampOf(compiled)), partOf, write);
};

/**
 * A live incarnation's record text, kept by the incarnation and its graph's bindings, so a
 * ticket's check and the capture that follows encode it once.
 */
export const liveTextOf = (
  machines: ReadonlyMap<string, Compiled>,
  incarnationOf: IncarnationOf,
  incarnation: Incarnation,
) => {
  const graph = graphOf(incarnationOf, incarnation);
  const known = texts.get(incarnation);

  if (known !== undefined && sameGraph(known.graph, graph)) return known.text;

  const text = textOf(machines, recordOf(machines, incarnationOf, incarnation, graph), livePart);
  texts.set(incarnation, { graph, text });

  return text;
};

/**
 * What a record drift check has seen, held by the run that checks: each field value, instance and
 * incarnation whose kept text it compared with one written whole. Each is immutable, so it is
 * checked once.
 */
export type Checked = WeakSet<WeakKey>;

/**
 * A run's empty {@link Checked}.
 */
// RETURN_TYPE: a Checked, so its set is typed by what it holds.
export const checkedOf = (): Checked => new WeakSet();

// Whether two encodes are one: the same text, or the same reason.
const same = <A>(a: Result.Result<A, string>, b: Result.Result<A, string>) =>
  Result.isSuccess(a)
    ? Result.isSuccess(b) && Equal.equals(a.success, b.success)
    : Result.isFailure(b) && a.failure === b.failure;

// An instance's saved schedules and part as one text, for comparison.
const partText = (schedules: ScheduleMap, part: ReturnType<PartOf>) =>
  Result.flatMap(part, (p) => Result.mapError(encodeCanonical([schedules, p]), (f) => f._tag));

// The memory fields of a scope whose kept text drifted, each value checked once a run once it has
// a kept text to compare.
const driftedFields = (compiled: Compiled, memory: Values, checked: Checked) =>
  compiled[InternalsId].fields.flatMap((f) => {
    const value = memory[f.name];

    if (!Predicate.isObjectOrArray(value) || checked.has(value)) return [];

    const drifted = f.walk.drifted(value);

    if (Option.isSome(drifted)) checked.add(value);

    return Option.getOrElse(drifted, () => false) ? [f.name] : [];
  });

// An instance's kept part, once a run, against one written whole; when it keeps none, its fields'
// kept texts; by what drifted.
const partDrift = (instance: Instance, checked: Checked) => {
  if (checked.has(instance)) return [];

  const kept = saved.get(instance);

  if (kept === undefined)
    return driftedFields(instance.slot.fragment, instance.memory, checked).map(
      (f) => `${instance.at} memory.${f}`,
    );

  checked.add(instance);

  const schedules = writtenSchedules(instance);
  const written = partText(schedules, instancePart(instance, schedules, writtenText));

  return same(partText(kept.schedules, kept.part), written) ? [] : [instance.at];
};

// The kept texts of one incarnation a check has not seen, each against one written whole: each
// memory field's, each instance's part, and the incarnation's record text; by what drifted.
const driftsOf = (
  machines: ReadonlyMap<string, Compiled>,
  incarnationOf: IncarnationOf,
  incarnation: Incarnation,
  checked: Checked,
) => {
  const compiled = machines.get(incarnation.actor.machine);

  const fields =
    compiled === undefined
      ? []
      : driftedFields(compiled, incarnation.memory, checked).map((f) => `memory.${f}`);

  const parts = [...incarnation.instances.values()].flatMap((i) => partDrift(i, checked));

  return [...fields, ...parts, ...recordDrift(machines, incarnationOf, incarnation, checked)];
};

// An incarnation's kept record text, once a run, against one written from its parts' and fields'
// texts as a capture would read them (each checked against one written whole); "record" when it
// drifted.
const recordDrift = (
  machines: ReadonlyMap<string, Compiled>,
  incarnationOf: IncarnationOf,
  incarnation: Incarnation,
  checked: Checked,
) => {
  const graph = graphOf(incarnationOf, incarnation);
  const known = texts.get(incarnation);

  if (known === undefined || !sameGraph(known.graph, graph) || checked.has(incarnation)) return [];

  checked.add(incarnation);

  const schedulesOf = (i: Instance) => saved.get(i)?.schedules ?? writtenSchedules(i);
  const partOf: PartOf = (i) => saved.get(i)?.part ?? instancePart(i, schedulesOf(i), readText);
  const record = recordOf(machines, incarnationOf, incarnation, graph, schedulesOf);

  return same(known.text, textOf(machines, record, partOf, readText)) ? [] : ["record"];
};

/**
 * The given actors whose record, as a capture writes it from its kept texts (each field value's,
 * each container item's, each instance's part and each incarnation's), holds a text other than one
 * written whole by a walk that reads none of them, each with what drifted; empty when every kept
 * text matches its value. Only a persisted machine's actors are checked, and each value, instance
 * and incarnation once a run (`checked`).
 *
 * **When to use**
 *
 * In test tooling after every step, for the actors the step touched, and for every actor at a cut.
 * It adds nothing to what a capture keeps, so a check leaves every capture as it found it.
 */
export const positionDrift = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  actors: Iterable<string>,
  checked: Checked,
) => {
  const incarnationOf: IncarnationOf = (actor) => world.incarnations.get(actorKey(actor));

  return [...actors].flatMap((key) =>
    Option.toArray(
      Option.filter(
        Option.fromUndefinedOr(world.incarnations.get(key)),
        (incarnation) => machines.get(incarnation.actor.machine)?.persist === true,
      ),
    ).flatMap((incarnation) =>
      driftsOf(machines, incarnationOf, incarnation, checked).map((what) => `${key} ${what}`),
    ),
  );
};

import { Option, Result } from "effect";
import { Canonical, CodecFailure, encodeCanonical, writeCanonical } from "./codec.ts";
import { InternalsId, type Compiled, Source, type Values } from "./compiled.ts";
import { LOCAL_PREFIX } from "./identity.ts";
import { parseOwner } from "./record-key.ts";
import { FORMAT, type ScheduleMap } from "./record-shape.ts";
import { stampOf } from "./stamp.ts";
import { sameForm, type Selected } from "./slots.ts";
import type { ActorId, ActorRecord } from "./world.ts";
import type { Instance } from "./instances.ts";
import type { Walker } from "./boundary.ts";

const reasonOf = (failure: CodecFailure) =>
  CodecFailure.$match(failure, { Malformed: ({ reason, path }) => `${reason} at ${path}` });

/**
 * A record's canonical text in its envelope, stamped with the definition that wrote it, or why it
 * has none.
 */
export const textOf = (body: Values, shape: Option.Option<string>) =>
  Result.mapError(
    encodeCanonical(
      Option.match(shape, {
        onNone: () => ({ body, format: FORMAT }),
        onSome: (stamp) => ({ body, format: FORMAT, shape: stamp }),
      }),
    ),
    reasonOf,
  );

const isLocal = (actor: ActorId) => actor.name.startsWith(LOCAL_PREFIX);

/**
 * How a record's encode writes one memory field: its text kept by its value, or written afresh.
 */
export type FieldWrite = (
  // FLOW_STATE_ALLOW_UNKNOWN: a field's walkers, typed at the definition.
  walk: Walker<unknown, unknown>,
  value: Values[string],
) => Result.Result<Canonical, string>;

/**
 * A field's text as a capture writes it: kept by its value.
 */
export const keptText: FieldWrite = (walk, value) => walk.text(value);

/**
 * A field's text as a capture would write it from what its walker keeps, keeping nothing new.
 */
export const readText: FieldWrite = (walk, value) => walk.read(value);

/**
 * A field's text written whole by a walk that reads nothing a capture keeps: the text
 * {@link keptText} answers as.
 */
export const writtenText: FieldWrite = (walk, value) => walk.written(value);

// A memory's fields as canonical text, written by `write`, without the fields its name holds
// (a fragment's input fields are its own memory, and saved).
const memoryText = (compiled: Compiled, memory: Values, named: boolean, write: FieldWrite) =>
  Result.map(
    Result.all(
      compiled[InternalsId].fields
        .filter((f) => !(named && Source.$is("Input")(f.source)) && Object.hasOwn(memory, f.name))
        .map((f) =>
          Result.mapBoth(write(f.walk, memory[f.name]), {
            onFailure: (why) => why.replace(" at $", ` at $.body.memory.${f.name}`),
            onSuccess: (text) => [f.name, text] as const,
          }),
        ),
    ),
    (fields) => Object.fromEntries(fields),
  );

// A saved baseline of a reaction: its value, none with no `value`.
const savedOf = (baseline: Option.Option<Selected>) =>
  Option.match(baseline, { onNone: () => ({}), onSome: (b) => ({ value: b.text }) });

// Each slot's entry: its provider (never a local actor, which saves nothing), its last selection,
// and the baselines of its reactions that differ from that selection, by event.
const slotsOf = (compiled: Compiled, record: ActorRecord) => {
  const baselines = new Map<string, Record<string, ReturnType<typeof savedOf>>>();

  for (const [at, reaction] of compiled[InternalsId].reactions.entries()) {
    const baseline = record.baselines[at] ?? Option.none();

    if (!sameForm(baseline, Option.fromUndefinedOr(record.seen.get(reaction.slot))))
      baselines.set(reaction.slot, {
        ...baselines.get(reaction.slot),
        [reaction.event.event]: savedOf(baseline),
      });
  }

  const bound = [...record.context].filter(([, p]) => !isLocal(p));

  const slots = new Set([
    ...bound.map(([slot]) => slot),
    ...record.seen.keys(),
    ...baselines.keys(),
  ]);

  const provider = new Map(bound);

  return Object.fromEntries(
    [...slots].map((slot) => {
      const p = provider.get(slot);
      const seen = record.seen.get(slot);

      return [
        slot,
        {
          ...Option.match(Option.fromUndefinedOr(p), {
            onNone: () => ({}),
            onSome: (bound) => ({ provider: { machine: bound.machine, name: bound.name } }),
          }),
          ...Option.match(Option.fromUndefinedOr(seen), {
            onNone: () => ({}),
            onSome: (selected) => ({ seen: { value: selected.text } }),
          }),
          baselines: baselines.get(slot) ?? {},
        },
      ] as const;
    }),
  );
};

// The wiring of the providers up the graph that keep no record of their own: a persisted provider's
// record holds its own, and a local actor saves nothing.
const graphOf = (machines: ReadonlyMap<string, Compiled>, record: ActorRecord) =>
  Object.fromEntries(
    [...record.graph].flatMap(([owner, wired]) => {
      const provider = Option.getOrUndefined(parseOwner(owner));
      const providers = [...wired].filter(([, p]) => !isLocal(p));

      return provider === undefined ||
        isLocal(provider) ||
        machines.get(provider.machine)?.persist === true ||
        providers.length === 0
        ? []
        : [
            [
              owner,
              Object.fromEntries(
                providers.map(([slot, p]) => [slot, { machine: p.machine, name: p.name }]),
              ),
            ] as const,
          ];
    }),
  );

// One instance's saved fields: its status, its reset value's text when it has one, its memory, its
// schedules and a subroutine's state.
const savedFields = (instance: Instance, memory: Values, schedules: ScheduleMap) => [
  ["status", instance.status] as const,
  ...Option.toArray(Option.map(instance.reset, (reset) => ["reset", reset] as const)),
  ["memory", memory] as const,
  ["schedules", schedules] as const,
  ...[["state", instance.state] as const].filter(() => instance.slot.subroutine),
];

/**
 * One instance's part of its position's record: its status, its reset value's text, its memory by
 * its fragment's fields, its schedules and a subroutine's state, written once as canonical text;
 * or why its memory cannot encode. A part with another value that has no form stays unwritten,
 * so the record's own write names the path that fails.
 */
export const instancePart = (
  instance: Instance,
  schedules: ScheduleMap,
  write: FieldWrite = keptText,
) =>
  Result.map(memoryText(instance.slot.fragment, instance.memory, false, write), (memory) => {
    const fields = Object.fromEntries<Values[string]>(savedFields(instance, memory, schedules));

    return Result.match(writeCanonical(fields), {
      onFailure: () => fields,
      onSuccess: (text) => new Canonical({ text }),
    });
  });

/**
 * How a record's encode reads one instance's part: from the record's saved schedules, or as a
 * live Runtime keeps it.
 */
export type PartOf = (instance: Instance) => ReturnType<typeof instancePart>;

/**
 * Each instance's part as a record saves it: from the schedules the record holds for it.
 */
export const savedPartOf =
  // RETURN_TYPE: a PartOf, so the record's and a live Runtime's readers are one contract.
  (record: ActorRecord): PartOf =>
    (instance) =>
      instancePart(instance, record.instanceSchedules.get(instance.at) ?? {});

// Each instance's part, by its address text.
const instancesText = (record: ActorRecord, partOf: PartOf) =>
  Result.map(
    Result.all(
      [...record.instances.values()].map((instance) =>
        Result.map(partOf(instance), (part) => [instance.at, part] as const),
      ),
    ),
    (entries) => Object.fromEntries(entries),
  );

/**
 * A position as its record's canonical text: its state, its memory without the fields its name
 * holds, its schedules, one entry per slot, the wiring of providers that keep no record of their
 * own, and its fragment instances, stamped with its definition (or the given stamp, as the boot
 * compares a stored text); or why it cannot encode. Each instance's part is read by `partOf`, each
 * memory field written by `write`.
 */
export const encodePosition = (
  machines: ReadonlyMap<string, Compiled>,
  compiled: Compiled,
  record: ActorRecord,
  shape: Option.Option<string> = Option.some(stampOf(compiled)),
  partOf: PartOf = savedPartOf(record),
  write: FieldWrite = keptText,
) =>
  Result.flatMap(
    Result.all([memoryText(compiled, record.memory, true, write), instancesText(record, partOf)]),
    ([memory, instances]) =>
      textOf(
        {
          state: record.state,
          memory,
          schedules: record.schedules,
          slots: slotsOf(compiled, record),
          graph: graphOf(machines, record),
          instances,
        },
        shape,
      ),
  );

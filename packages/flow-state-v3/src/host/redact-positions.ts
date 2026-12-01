import { Option, Predicate, Result, Schema, SchemaAST } from "effect";
import type { Compiled, Values } from "../core/compiled.ts";
import { Evidence } from "../core/evidence.ts";
import { decodeName } from "../core/identity.ts";
import { parseOwner } from "../core/record-key.ts";
import { compiledOption } from "../compiled-of.ts";
import type { App } from "./runtime.ts";
import { eagerMachines } from "./setup.ts";
import type { ActorId } from "../core/world.ts";
import { makeRedactor, processKey, type Redactor, visit } from "./redact.ts";

/**
 * The machines a redactor reads Schemas from: each by its id.
 */
export type Schemas = ReadonlyMap<string, Compiled>;

/**
 * Whether a value names an actor: its machine id and name.
 */
// RETURN_TYPE: a type guard states the identity it narrows to.
// FLOW_STATE_ALLOW_UNKNOWN: any field a record holds, read by its names before it is trusted.
export const isActorId = (value: unknown): value is ActorId =>
  Predicate.hasProperty(value, "machine") &&
  Predicate.hasProperty(value, "name") &&
  Predicate.isString(value.machine) &&
  Predicate.isString(value.name);

// A value through an optional Schema: digested at its sensitive positions, or kept.
const through = <A>(redactor: Redactor, ast: Option.Option<SchemaAST.AST>, held: A) =>
  Option.match(ast, { onNone: () => held, onSome: (node) => redactor.at(node, held) });

const astOf = (schema: Option.Option<Schema.Top>) => Option.map(schema, (s) => s.ast);

/**
 * Learns the sensitive input an actor's name is made from, so the name leaves with that input a
 * digest wherever it is written.
 */
export const learnActor = (redactor: Redactor, schemas: Schemas, actor: ActorId) =>
  Option.map(Option.fromUndefinedOr(schemas.get(actor.machine)), (compiled) =>
    Result.map(decodeName(compiled, actor.name), (input) =>
      redactor.at(compiled.memory.ast, input),
    ),
  );

/**
 * An event's payload with its sensitive positions digested, by its machine's Schema.
 */
export const eventAt = (
  redactor: Redactor,
  schemas: Schemas,
  actor: ActorId,
  tag: string,
  payload: Values,
) =>
  through(
    redactor,
    astOf(Option.fromUndefinedOr(schemas.get(actor.machine)?.events.get(tag)?.payload)),
    payload,
  );

/**
 * An emit's payload with its sensitive positions digested, by its machine's Schema.
 */
export const emitAt = (
  redactor: Redactor,
  schemas: Schemas,
  actor: ActorId,
  name: string,
  payload: Values,
) =>
  through(
    redactor,
    astOf(Option.fromUndefinedOr(schemas.get(actor.machine)?.emits.get(name)?.payload)),
    payload,
  );

/**
 * A machine's props with their sensitive positions digested.
 */
export const propsAt = (redactor: Redactor, schemas: Schemas, machine: string, props: Values) =>
  through(
    redactor,
    Option.map(Option.fromUndefinedOr(schemas.get(machine)), (c) => c.props.schema.ast),
    props,
  );

/**
 * A machine's memory with its sensitive positions digested.
 */
export const memoryAt = <A>(redactor: Redactor, schemas: Schemas, machine: string, memory: A) =>
  through(redactor, astOf(Option.fromUndefinedOr(schemas.get(machine)?.memory)), memory);

// A record that carries no value a Schema types: it leaves as it is.
const kept = (evidence: Evidence) => evidence;

/**
 * Learns the sensitive input of every actor a record names, at any depth.
 */
// FLOW_STATE_ALLOW_UNKNOWN: any record, read for the actor ids it holds.
export const learnActors = (redactor: Redactor, schemas: Schemas, record: unknown) =>
  visit(record, (part) => {
    if (isActorId(part)) learnActor(redactor, schemas, part);
  });

/**
 * One evidence record as it leaves the process: every Schema position it carries (a published
 * memory, an emit's payload, a minted key, props, a schedule's key) with its sensitive parts
 * digested, and the input its actors' names are made of learned.
 */
// RETURN_TYPE: the Evidence contract every printer reads, its sensitive parts digest text.
export const evidenceAt = (redactor: Redactor, schemas: Schemas, evidence: Evidence): Evidence => {
  learnActors(redactor, schemas, evidence);

  return Evidence.$match(evidence, {
    Published: (e) => ({ ...e, memory: memoryAt(redactor, schemas, e.actor.machine, e.memory) }),
    Emitted: (e) => ({ ...e, payload: emitAt(redactor, schemas, e.actor, e.name, e.payload) }),
    Heard: (e) => ({ ...e, payload: emitAt(redactor, schemas, e.actor, e.name, e.payload) }),
    Minted: (e) => ({
      ...e,
      key: through(
        redactor,
        astOf(
          Option.fromUndefinedOr(schemas.get(e.actor.machine)?.operations.get(e.operation)?.input),
        ),
        e.key,
      ),
    }),
    PropsChanged: (e) => ({ ...e, props: propsAt(redactor, schemas, e.actor.machine, e.props) }),
    Schedule: (e) => ({
      ...e,
      key: Option.map(e.key, (key) =>
        through(
          redactor,
          Option.flatMap(
            Option.fromUndefinedOr(schemas.get(e.actor.machine)?.schedules.get(e.schedule)),
            (codecs) => astOf(codecs.key),
          ),
          key,
        ),
      ),
    }),
    Turn: kept,
    ListRepair: kept,
    Exited: kept,
    Called: kept,
    Sent: kept,
    Ended: kept,
    Delivered: kept,
    Parked: kept,
    Unparked: kept,
    Recorded: kept,
    Unhandled: kept,
    InvalidInput: kept,
    RefetchDropped: kept,
    InvalidUpdate: kept,
    InvalidKey: kept,
    SendTargetAbsent: kept,
    Denied: kept,
    Lane: kept,
    Issue: kept,
    Incarnated: kept,
    Finished: kept,
    RuntimeDisposed: kept,
    Reported: kept,
    HoldForgotten: kept,
    SlowWork: kept,
    TurnStorm: kept,
    EndedWithWork: kept,
    DiscardedOnRelease: kept,
    DeliveryDenied: kept,
    StreamDown: kept,
    StreamFlagged: kept,
    Stale: kept,
    ContestedField: kept,
    HiddenOrder: kept,
    VersionRequiredOnDelta: kept,
    PredictionFault: kept,
    RecordHeld: kept,
    RepairOverdue: kept,
    GuardContradicted: kept,
  });
};

// FLOW_STATE_ALLOW_UNKNOWN: a snapshot's context, each slot read through its own Schema.
const contextAt = (redactor: Redactor, compiled: Compiled, context: unknown) =>
  Predicate.isObject(context)
    ? Object.fromEntries(
        Object.entries(context).map(([slot, value]) => [
          slot,
          through(redactor, astOf(Option.fromUndefinedOr(compiled.context.get(slot)?.json)), value),
        ]),
      )
    : context;

// A snapshot with its memory and context digested at their sensitive parts.
// FLOW_STATE_ALLOW_UNKNOWN: a cut row's snapshot, read by its fields before it is trusted.
const snapshotAt = (redactor: Redactor, compiled: Compiled, snapshot: unknown) => {
  if (!Predicate.hasProperty(snapshot, "memory") || !Predicate.hasProperty(snapshot, "context"))
    return snapshot;

  return {
    ...snapshot,
    memory: redactor.at(compiled.memory.ast, snapshot.memory),
    context: contextAt(redactor, compiled, snapshot.context),
  };
};

// FLOW_STATE_ALLOW_UNKNOWN: a cut's schedule row, read by its fields before it is trusted.
const scheduleAt = (redactor: Redactor, compiled: Compiled, schedule: unknown) => {
  if (
    !Predicate.hasProperty(schedule, "name") ||
    !Predicate.isString(schedule.name) ||
    !Predicate.hasProperty(schedule, "key")
  )
    return schedule;

  const keyAst = Option.flatMap(
    Option.fromUndefinedOr(compiled.schedules.get(schedule.name)),
    (codecs) => astOf(codecs.key),
  );

  return {
    ...schedule,
    key: Option.isOption(schedule.key)
      ? Option.map(schedule.key, (key) => through(redactor, keyAst, key))
      : schedule.key,
  };
};

// One cut row with its snapshot's memory and context and its props digested, and the input its
// actor's name is made from learned.
// FLOW_STATE_ALLOW_UNKNOWN: a cut's actor row, read by its fields before it is trusted.
const rowAt = (redactor: Redactor, schemas: Schemas, row: unknown) => {
  if (!Predicate.hasProperty(row, "actor") || !Predicate.isString(row.actor)) return row;

  const owner = parseOwner(row.actor);
  const compiled = Option.flatMap(owner, (o) => Option.fromUndefinedOr(schemas.get(o.machine)));

  return Option.match(Option.all([owner, compiled]), {
    onNone: () => row,
    onSome: ([actor, c]) => {
      learnActor(redactor, schemas, actor);

      const snapshot = Predicate.hasProperty(row, "snapshot") ? row.snapshot : undefined;
      const props = Predicate.hasProperty(row, "props") ? row.props : undefined;
      const rawSchedules = Predicate.hasProperty(row, "schedules") ? row.schedules : undefined;

      const schedules = Array.isArray(rawSchedules)
        ? rawSchedules.map((s) => scheduleAt(redactor, c, s))
        : rawSchedules;

      const nextRow = {
        ...row,
        snapshot: snapshotAt(redactor, c, snapshot),
        props: redactor.at(c.props.schema.ast, props),
      };

      return Predicate.hasProperty(row, "schedules")
        ? // oxlint-disable-next-line flow-state/timers-decided -- redacts CutSchedule.key on a RuntimeCut actor row copy, never writing incarnation timers
          { ...nextRow, schedules }
        : nextRow;
    },
  });
};

/**
 * A cut as it leaves the process: each actor row's memory, context and props with their sensitive
 * parts digested, and the input each actor's name is made from learned.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a cut, read by its actors before it is trusted.
export const cutAt = (redactor: Redactor, schemas: Schemas, cut: unknown) =>
  Predicate.hasProperty(cut, "actors") && Array.isArray(cut.actors)
    ? { ...cut, actors: cut.actors.map((row) => rowAt(redactor, schemas, row)) }
    : cut;

/**
 * The machines of an app whose Schemas say which actor names carry a sensitive input: its eager
 * ones, each by its id.
 */
// RETURN_TYPE: the Schemas map every position reads, keyed by machine id.
export const schemasOfApp = (app: App): Schemas =>
  new Map(
    eagerMachines(app).flatMap((m) =>
      Option.toArray(Option.map(compiledOption(m), (c) => [c.id, c] as const)),
    ),
  );

/**
 * Findings as they leave the process with no run beside them (`flow check`, `inspect(app)`): every
 * text they hold
 * that names an actor is read by its machine's identity, the sensitive input it is made from
 * learned, and each finding copied with that input a digest wherever it is written.
 */
export const redactedFindings = <F>(schemas: Schemas, findings: ReadonlyArray<F>) => {
  const redactor = makeRedactor(processKey);
  const texts = new Set<string>();

  visit(findings, (part) => {
    if (Predicate.isString(part)) texts.add(part);
  });

  for (const text of texts)
    for (const compiled of schemas.values())
      learnActor(redactor, schemas, { machine: compiled.id, name: text });

  return findings.map((finding) => redactor.value(finding));
};

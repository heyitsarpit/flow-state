import { Option, Predicate, Result } from "effect";
import type { Compiled, Values } from "../core/compiled.ts";
import { Evidence } from "../core/evidence.ts";
import { decodeName } from "../core/identity.ts";
import type { ActorId } from "../core/world.ts";
import type { Redactor } from "./redact.ts";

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

/**
 * Notes the sensitive input an actor's name is made from.
 */
export const learnActor = (redactor: Redactor, schemas: Schemas, actor: ActorId) =>
  Option.map(Option.fromUndefinedOr(schemas.get(actor.machine)), (compiled) =>
    Result.map(decodeName(compiled, actor.name), (input) =>
      redactor.learn(compiled.memory.ast, input),
    ),
  );

/**
 * Notes the sensitive values an event's payload holds, by its machine's Schema.
 */
export const learnEvent = (
  redactor: Redactor,
  schemas: Schemas,
  actor: ActorId,
  tag: string,
  payload: Values,
) =>
  Option.map(Option.fromUndefinedOr(schemas.get(actor.machine)?.events.get(tag)), (event) =>
    redactor.learn(event.payload.ast, payload),
  );

/**
 * Notes the sensitive values one evidence record holds: the input its actors' names are made of,
 * a published memory, an emit's payload and a minted key.
 */
export const learnEvidence = (redactor: Redactor, schemas: Schemas, evidence: Evidence) => {
  for (const value of Object.values(evidence))
    if (isActorId(value)) learnActor(redactor, schemas, value);

  if (Evidence.$is("Published")(evidence))
    Option.map(Option.fromUndefinedOr(schemas.get(evidence.actor.machine)), (compiled) =>
      redactor.learn(compiled.memory.ast, evidence.memory),
    );

  if (Evidence.$is("Emitted")(evidence))
    Option.map(
      Option.fromUndefinedOr(schemas.get(evidence.actor.machine)?.emits.get(evidence.name)),
      (emit) => redactor.learn(emit.payload.ast, evidence.payload),
    );

  if (Evidence.$is("Minted")(evidence))
    Option.map(
      Option.fromUndefinedOr(
        schemas.get(evidence.actor.machine)?.operations.get(evidence.operation),
      ),
      (operation) => redactor.learn(operation.input.ast, evidence.key),
    );
};

// FLOW_STATE_ALLOW_UNKNOWN: a snapshot's context, each slot read through its own Schema.
const learnContext = (redactor: Redactor, compiled: Compiled, context: unknown) => {
  for (const [slot, read] of compiled.context)
    if (Predicate.hasProperty(context, slot)) redactor.learn(read.json.ast, context[slot]);
};

/**
 * Notes the sensitive values a cut's actors hold: each one's memory, and the input its name is
 * made from.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a cut's actor rows, read by their fields before they are trusted.
export const learnCut = (redactor: Redactor, schemas: Schemas, actors: ReadonlyArray<unknown>) => {
  for (const row of actors)
    if (Predicate.hasProperty(row, "actor") && Predicate.isString(row.actor)) {
      const key = row.actor;
      const compiled = [...schemas.values()].find((c) => key.startsWith(`${c.id}/`));

      Option.map(Option.fromUndefinedOr(compiled), (c) => {
        learnActor(redactor, schemas, { machine: c.id, name: key.slice(c.id.length + 1) });

        if (Predicate.hasProperty(row, "snapshot") && Predicate.hasProperty(row.snapshot, "memory"))
          redactor.learn(c.memory.ast, row.snapshot.memory);

        if (
          Predicate.hasProperty(row, "snapshot") &&
          Predicate.hasProperty(row.snapshot, "context")
        )
          learnContext(redactor, c, row.snapshot.context);
      });
    }
};

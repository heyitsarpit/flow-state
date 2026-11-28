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

const isActorId = (value: unknown): value is ActorId =>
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

/**
 * Notes every string a value holds, sensitive or not: a request's input, a fake's truth.
 */
export const learnAll = (redactor: Redactor, value: unknown) => redactor.learnAll(value);

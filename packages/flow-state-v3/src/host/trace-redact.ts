import { Predicate } from "effect";
import type { ActorId } from "../core/world.ts";
import { isList, makeRedactor, processKey, type Redactor } from "./redact.ts";
import {
  learnActor,
  learnCut as learnCutActors,
  learnEvent,
  learnEvidence,
  type Schemas,
} from "./redact-learn.ts";
import {
  attachPrivateFields,
  privateFieldsOf,
  type Trace,
  type TraceEvent,
  TraceRecord,
} from "./trace-record.ts";

// What a run's trace is redacted with: the run's key and the machines whose Schemas mark values
// sensitive.
type Redaction = { readonly key: Uint8Array; readonly schemas: () => Schemas };

const redactions = new WeakMap<Trace, Redaction>();
const redactors = new WeakMap<Trace, Redactor>();
const redacted = new WeakMap<Trace, Trace>();

// The Traces `trace.import` returned (S8): already redacted, so never digested again.
const imported = new WeakSet<Trace>();

const NO_SCHEMAS: Schemas = new Map();

/**
 * Associates a run's key and Schemas with its Trace, so every print and export redacts it alike.
 */
export const attachRedaction = (trace: Trace, redaction: Redaction) => {
  redactions.set(trace, redaction);

  return trace;
};

/**
 * Marks a Trace as already redacted: an imported one, whose values are digests.
 */
export const markImported = (trace: Trace) => {
  imported.add(trace);

  return trace;
};

/**
 * Whether a Trace came from `trace.import`.
 */
export const isImported = (trace: Trace) => imported.has(trace);

const isActorId = (value: unknown): value is ActorId =>
  Predicate.hasProperty(value, "machine") &&
  Predicate.hasProperty(value, "name") &&
  Predicate.isString(value.machine) &&
  Predicate.isString(value.name);

// FLOW_STATE_ALLOW_UNKNOWN: a step's fields, read by their names before they are trusted.
type StepValue = unknown;

// Notes the input a step's actor is made from and, for a send, its event's payload.
const learnStepActor = (redactor: Redactor, schemas: Schemas, step: StepValue) => {
  if (!Predicate.hasProperty(step, "actor") || !isActorId(step.actor)) return;

  learnActor(redactor, schemas, step.actor);

  if (Predicate.hasProperty(step, "event") && Predicate.hasProperty(step.event, "_tag"))
    learnEvent(redactor, schemas, step.actor, String(step.event._tag), { ...step.event });
};

// Notes every string a step's world words hold: a fake's truth and a control's input.
const learnWords = (redactor: Redactor, step: StepValue, keep: ReadonlySet<string>) => {
  const words = Predicate.hasProperty(step, "words") ? step.words : [];

  for (const word of isList(words) ? words : []) {
    if (Predicate.hasProperty(word, "input")) redactor.learnAll(word.input, keep);

    if (Predicate.hasProperty(word, "text")) redactor.learnAll(word.text, keep);
  }
};

// Notes what a step names, and what each step of a scope it opens names.
const learnStep = (
  redactor: Redactor,
  schemas: Schemas,
  root: StepValue,
  keep: ReadonlySet<string>,
) => {
  const pending = [root];

  for (let step = pending.pop(); step !== undefined; step = pending.pop()) {
    learnStepActor(redactor, schemas, step);
    learnWords(redactor, step, keep);

    const inner = Predicate.hasProperty(step, "steps") ? step.steps : [];

    pending.push(...(isList(inner) ? inner : []));
  }
};

const learnEvent_ = (
  redactor: Redactor,
  schemas: Schemas,
  event: TraceEvent,
  keep: ReadonlySet<string>,
) =>
  TraceRecord.$match(event.record, {
    Step: ({ step }) => learnStep(redactor, schemas, step, keep),
    Request: ({ input }) => redactor.learnAll(input, keep),
    Write: () => undefined,
    Runtime: ({ evidence }) => learnEvidence(redactor, schemas, evidence),
    Task: () => undefined,
    Report: () => undefined,
  });

// The run's own names, never redacted: its tabs, and its machines' ids, states, events and
// operations.
const namesOf = (trace: Trace, schemas: Schemas) =>
  new Set([
    ...trace.events.map((event) => event.tab.name),
    ...[...schemas.values()].flatMap((compiled) => [
      compiled.id,
      ...compiled.states.keys(),
      ...compiled.events.keys(),
      ...compiled.operations.keys(),
    ]),
  ]);

/**
 * The redactor of a Trace: its run's key, with every sensitive value its events hold learned.
 */
export const redactorOf = (trace: Trace) => {
  const known = redactors.get(trace);

  if (known !== undefined) return known;

  const redaction = redactions.get(trace);
  const redactor = makeRedactor(redaction?.key ?? processKey);
  const schemas = redaction?.schemas() ?? NO_SCHEMAS;

  const keep = namesOf(trace, schemas);

  for (const event of trace.events) learnEvent_(redactor, schemas, event, keep);

  redactors.set(trace, redactor);

  return redactor;
};

/**
 * Notes the sensitive values a checkpoint's cut holds: each actor's memory and the input its name
 * is made from.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a checkpoint's cut, read by its actors before it is trusted.
export const learnCut = (trace: Trace, inspection: unknown) => {
  const redactor = redactorOf(trace);
  const actors = Predicate.hasProperty(inspection, "actors") ? inspection.actors : [];

  learnCutActors(
    redactor,
    redactions.get(trace)?.schemas() ?? NO_SCHEMAS,
    isList(actors) ? actors : [],
  );

  return redactor;
};

// FLOW_STATE_ALLOW_UNKNOWN: a request's input holds whatever its contract takes.
const digestedInput = (redactor: Redactor, input: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(input).map(([field, value]) => [field, redactor.digest(value)]),
  );

/**
 * A Trace as it leaves the process: every sensitive value, request input and fake's truth a
 * digest, each learned secret replaced wherever it is quoted. An imported Trace is already so.
 */
// RETURN_TYPE: the Trace contract every printer reads.
export const redactedOf = (trace: Trace): Trace => {
  if (imported.has(trace)) return trace;

  const known = redacted.get(trace);

  if (known !== undefined) return attachPrivateFields(known, privateFieldsOf(trace));

  const redactor = redactorOf(trace);

  const events = trace.events.map((event) =>
    TraceRecord.$is("Request")(event.record)
      ? {
          ...event,
          record: TraceRecord.Request({
            ...event.record,
            input: digestedInput(redactor, event.record.input),
          }),
        }
      : event,
  );

  // SAFETY: a copy keeps every field of the Trace; only its values become digests and text.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the redacted copy of a Trace
  const copy = redactor.value({ ...trace, events }) as Trace;

  attachPrivateFields(copy, privateFieldsOf(trace));
  redacted.set(trace, copy);
  imported.add(copy);

  return copy;
};

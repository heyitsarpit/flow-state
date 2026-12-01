import { Predicate } from "effect";
import { copiedAs, makeRedactor, processKey, type Redactor } from "./redact.ts";
import {
  cutAt,
  emitAt,
  eventAt,
  evidenceAt,
  learnActors,
  memoryAt,
  propsAt,
  type Schemas,
} from "./redact-positions.ts";
import type { Evidence } from "../core/evidence.ts";
import { type Step, StepData } from "./testing/steps.ts";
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

// A Trace's redactor, its events with every Schema position digested, and what a record beside
// the run is read with, made once.
type Prepared = {
  readonly redactor: Redactor;
  readonly events: ReadonlyArray<TraceEvent>;
  readonly schemas: Schemas;
  readonly keep: ReadonlySet<string>;
};

const redactions = new WeakMap<Trace, Redaction>();
const prepared = new WeakMap<Trace, Prepared>();
const redacted = new WeakMap<Trace, Trace>();

// The Traces `trace.import` returned (S8): already redacted, so never digested again.
const imported = new WeakSet<Trace>();

// The redacted copies this module made: each is redacted, and reads its original's redactor.
const copies = new WeakSet<Trace>();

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

// Learns every string a step's world words hold: a fake's truth, a control's input and a fake
// stream's key.
const learnWords = <W>(redactor: Redactor, words: ReadonlyArray<W>, keep: ReadonlySet<string>) => {
  for (const word of words) {
    if (Predicate.hasProperty(word, "input")) redactor.learnAll(word.input, keep);

    if (Predicate.hasProperty(word, "text")) redactor.learnAll(word.text, keep);

    if (Predicate.hasProperty(word, "keyText")) redactor.learnAll(word.keyText, keep);
  }
};

// One Story step with every value its machine's Schemas type digested at its sensitive parts: a
// created actor's input and props, a props patch, a sent event's payload and an emit's payload.
// RETURN_TYPE: recursive: a scope's steps are steps.
const stepAt = (
  redactor: Redactor,
  schemas: Schemas,
  keep: ReadonlySet<string>,
  step: Step,
): Step => {
  const inner = (steps: ReadonlyArray<Step>) =>
    steps.map((s) => stepAt(redactor, schemas, keep, s));

  learnActors(redactor, schemas, step);

  return StepData.$match(step, {
    ensure: () => step,
    create: (s) =>
      StepData.create({
        ...s,
        input: memoryAt(redactor, schemas, s.machine, s.input),
        props: propsAt(redactor, schemas, s.machine, s.props),
      }),
    props: (s) =>
      StepData.props({
        ...s,
        patch: propsAt(redactor, schemas, s.actor.machine, s.patch),
      }),
    detach: () => step,
    send: (s) => {
      const { _tag, ...payload } = s.event;

      return StepData.send({
        ...s,
        event: { ...eventAt(redactor, schemas, s.actor, _tag, payload), _tag },
      });
    },
    dispose: () => step,
    disposeRuntime: () => step,
    world: (s) => {
      learnWords(redactor, s.words, keep);

      return step;
    },
    advance: () => step,
    advanceTo: () => step,
    advanceNext: () => step,
    together: (s) => StepData.together({ steps: inner(s.steps) }),
    setContext: () => step,
    reload: () => step,
    closeTab: () => step,
    openTab: (s) => StepData.openTab({ ...s, steps: inner(s.steps) }),
    inTab: (s) => StepData.inTab({ ...s, steps: inner(s.steps) }),
    hide: () => step,
    show: () => step,
    freeze: () => step,
    resume: () => step,
    checkpoint: () => step,
    dehydrate: () => step,
    hydrate: () => step,
    emits: (s) =>
      StepData.emits({
        ...s,
        emits: s.emits.map((emit) => ({
          ...emit,
          payload: emitAt(redactor, schemas, s.actor, emit.name, emit.payload),
        })),
      }),
    render: () => step,
  });
};

// One trace record with every value it carries digested at its Schema's sensitive parts.
// RETURN_TYPE: the TraceRecord contract every printer reads.
const recordAt = (
  redactor: Redactor,
  schemas: Schemas,
  keep: ReadonlySet<string>,
  record: TraceRecord,
): TraceRecord =>
  TraceRecord.$match(record, {
    Step: (r) => TraceRecord.Step({ ...r, step: stepAt(redactor, schemas, keep, r.step) }),
    Request: (r) => {
      redactor.learnAll(r.input, keep);

      return TraceRecord.Request({
        ...r,
        input: Object.fromEntries(
          Object.entries(r.input).map(([field, value]) => [field, redactor.digest(value)]),
        ),
      });
    },
    Write: () => record,
    Runtime: (r) => TraceRecord.Runtime({ evidence: evidenceAt(redactor, schemas, r.evidence) }),
    Commit: () => record,
    SelectorThrow: () => record,
    Task: () => record,
    Report: () => record,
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

const preparedOf = (trace: Trace) => {
  const known = prepared.get(trace);

  if (known !== undefined) return known;

  const redaction = redactions.get(trace);
  const redactor = makeRedactor(redaction?.key ?? processKey);
  const schemas = redaction?.schemas() ?? NO_SCHEMAS;
  const keep = namesOf(trace, schemas);

  const events = trace.events.map((event) => ({
    ...event,
    record: recordAt(redactor, schemas, keep, event.record),
  }));

  const made = { redactor, events, schemas, keep };

  prepared.set(trace, made);

  return made;
};

/**
 * The redactor of a Trace: its run's key, with every sensitive value its events hold learned.
 */
export const redactorOf = (trace: Trace) => preparedOf(trace).redactor;

/**
 * A checkpoint's cut as it leaves the process: each actor's memory, context and props with their
 * sensitive parts digested, then every secret the run learned replaced in its text.
 */
export const redactedCut = <A>(trace: Trace, cut: A) => {
  const { redactor } = preparedOf(trace);
  const schemas = redactions.get(trace)?.schemas() ?? NO_SCHEMAS;

  return copiedAs(cut, (held) => cutAt(redactor, schemas, held));
};

/**
 * A Trace as it leaves the process: every sensitive value, request input and fake's truth a
 * digest, each learned secret replaced wherever it is quoted. An imported Trace is already so.
 */
// RETURN_TYPE: the Trace contract every printer reads.
export const redactedOf = (trace: Trace): Trace => {
  if (imported.has(trace) || copies.has(trace)) return trace;

  const known = redacted.get(trace);

  if (known !== undefined) return attachPrivateFields(known, privateFieldsOf(trace));

  const { redactor, events } = preparedOf(trace);
  const copy: Trace = redactor.value({ ...trace, events });

  attachPrivateFields(copy, privateFieldsOf(trace));
  redacted.set(trace, copy);
  prepared.set(copy, { ...preparedOf(trace), events: copy.events });
  copies.add(copy);

  return copy;
};

/**
 * How records that leave the process beside a run are redacted by that run's own redaction: a
 * trace record, an evidence record and a Story step digested at their Schema positions, and
 * `value` for the rest, once every part is read. A thrown Story error's printed fields use it.
 */
export const besideRun = (trace: Trace) => {
  const { redactor, schemas, keep } = preparedOf(trace);

  return {
    record: (record: TraceRecord) => recordAt(redactor, schemas, keep, record),
    evidence: (evidence: Evidence) => evidenceAt(redactor, schemas, evidence),
    step: (step: Step) => stepAt(redactor, schemas, keep, step),
    text: redactor.text,
    value: redactor.value,
  };
};

import { Predicate } from "effect";
import { Evidence } from "../core/evidence.ts";
import {
  copiedAs,
  type DigestMode,
  makeRedactor,
  processKey,
  type Redactor,
  rewriteText,
} from "./redact.ts";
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
const terminalPrepared = new WeakMap<Trace, Prepared>();
const redacted = new WeakMap<Trace, Trace>();
const terminalRedacted = new WeakMap<Trace, Trace>();

// The Traces `trace.import` returned (S8): already redacted, so never digested again.
const imported = new WeakSet<Trace>();

// The redacted copies this module made: each is redacted, and reads its original's redactor.
const copies = new WeakSet<Trace>();
const terminalCopies = new WeakSet<Trace>();

const NO_SCHEMAS: Schemas = new Map();

const shortenDigest = (text: string) => text.replaceAll(/hmac:([0-9a-f]{4})[0-9a-f]{60}/gu, "#$1");

/**
 * Whether `trace` was redacted specifically for CLI terminal text (`#xxxx` 4-hex digests).
 */
export const isTerminalTrace = (trace: Trace) => terminalCopies.has(trace);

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
  blanket: boolean,
): Step => {
  const inner = (steps: ReadonlyArray<Step>) =>
    steps.map((s) => stepAt(redactor, schemas, keep, s, blanket));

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
      if (blanket) learnWords(redactor, s.words, keep);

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

const learnPrivateMemory = (
  redactor: Redactor,
  evidence: Evidence,
  privateFields: Readonly<Record<string, ReadonlyArray<string>>>,
  keep: ReadonlySet<string>,
) => {
  if (!Evidence.$is("Published")(evidence)) return evidence;

  const hidden = privateFields[evidence.actor.machine];

  if (hidden === undefined || hidden.length === 0) return evidence;

  const hiddenSet = new Set(hidden);

  const secretValues = Object.entries(evidence.memory)
    .filter(([k]) => hiddenSet.has(k))
    .map(([, v]) => v);

  redactor.learnAll(secretValues, keep);

  return evidence;
};

// One trace record with every value it carries digested at its Schema's sensitive parts.
// RETURN_TYPE: the TraceRecord contract every printer reads.
const recordAt = (
  redactor: Redactor,
  schemas: Schemas,
  keep: ReadonlySet<string>,
  record: TraceRecord,
  blanket: boolean,
  privateFields: Readonly<Record<string, ReadonlyArray<string>>> = {},
): TraceRecord =>
  TraceRecord.$match(record, {
    Step: (r) => TraceRecord.Step({ ...r, step: stepAt(redactor, schemas, keep, r.step, blanket) }),
    Request: (r) => {
      if (!blanket) return record;

      redactor.learnAll(r.input, keep);

      return TraceRecord.Request({
        ...r,
        input: Object.fromEntries(
          Object.entries(r.input).map(([field, value]) => [field, redactor.digest(value)]),
        ),
      });
    },
    Write: () => record,
    Runtime: (r) =>
      TraceRecord.Runtime({
        evidence: evidenceAt(
          redactor,
          schemas,
          blanket ? r.evidence : learnPrivateMemory(redactor, r.evidence, privateFields, keep),
        ),
      }),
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

const preparedFor = (trace: Trace, digestMode: DigestMode) => {
  const cache = digestMode === "terminal" ? terminalPrepared : prepared;
  const known = cache.get(trace);

  if (known !== undefined) return known;

  const redaction = redactions.get(trace);
  const schemas = redaction?.schemas() ?? NO_SCHEMAS;
  const keep = namesOf(trace, schemas);
  const redactor = makeRedactor(redaction?.key ?? processKey, digestMode, keep);
  const privateFields = privateFieldsOf(trace);
  const blanket = digestMode === "digest";

  const events = trace.events.map((event) => ({
    ...event,
    record: recordAt(redactor, schemas, keep, event.record, blanket, privateFields),
  }));

  const made = { redactor, events, schemas, keep };

  cache.set(trace, made);

  return made;
};

const preparedOf = (trace: Trace) => preparedFor(trace, "digest");

/**
 * The redactor of a Trace: its run's key, with every sensitive value its events hold learned.
 */
export const redactorOf = (trace: Trace) => preparedOf(trace).redactor;

/**
 * The redactor of a Trace for CLI terminal output (`#xxxx` 4-hex on Schema-sensitive fields only).
 */
export const cliRedactorOf = (trace: Trace) => preparedFor(trace, "terminal").redactor;

/**
 * A checkpoint's cut as it leaves the process: each actor's memory, context and props with their
 * sensitive parts digested, then every secret the run learned replaced in its text.
 */
export const redactedCut = <A>(trace: Trace, cut: A) => {
  const { redactor, schemas } = preparedOf(trace);

  return copiedAs(cut, (held) => cutAt(redactor, schemas, held));
};

/**
 * A checkpoint's cut redacted for CLI terminal output (`#xxxx` 4-hex for Schema-sensitive values).
 */
export const cliRedactedCut = <A>(trace: Trace, cut: A) => {
  const { redactor, schemas } = preparedFor(trace, "terminal");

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
  const redaction = redactions.get(trace);

  attachPrivateFields(copy, privateFieldsOf(trace));

  if (redaction !== undefined) redactions.set(copy, redaction);
  redacted.set(trace, copy);
  prepared.set(copy, { ...preparedOf(trace), events: copy.events });
  copies.add(copy);

  return copy;
};

/**
 * A Trace as formatted for CLI terminal text: Schema-`sensitive` values are shortened to `#xxxx`
 * (4 hex), while non-sensitive request inputs and fake truths remain readable.
 */
// RETURN_TYPE: the Trace contract CLI text printers read.
export const cliRedactedOf = (trace: Trace): Trace => {
  if (terminalCopies.has(trace)) return trace;

  const known = terminalRedacted.get(trace);

  if (known !== undefined) return attachPrivateFields(known, privateFieldsOf(trace));

  if (imported.has(trace)) {
    const copy: Trace = { ...trace, events: rewriteText(trace.events, shortenDigest) };

    attachPrivateFields(copy, privateFieldsOf(trace));
    terminalRedacted.set(trace, copy);
    copies.add(copy);
    terminalCopies.add(copy);

    return copy;
  }

  const { redactor, events, schemas, keep } = preparedFor(trace, "terminal");
  const copy: Trace = redactor.value({ ...trace, events });
  const redaction = redactions.get(trace);

  attachPrivateFields(copy, privateFieldsOf(trace));

  if (redaction !== undefined) redactions.set(copy, redaction);
  terminalRedacted.set(trace, copy);
  terminalPrepared.set(copy, { redactor, events: copy.events, schemas, keep });
  copies.add(copy);
  terminalCopies.add(copy);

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
    record: (record: TraceRecord) => recordAt(redactor, schemas, keep, record, true),
    evidence: (evidence: Evidence) => evidenceAt(redactor, schemas, evidence),
    step: (step: Step) => stepAt(redactor, schemas, keep, step, true),
    text: redactor.text,
    value: redactor.value,
  };
};

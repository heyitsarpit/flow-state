import {
  type Array as Arr,
  Cause,
  Data,
  Option,
  Schema,
  type SchemaAST,
  SchemaGetter,
} from "effect";
import { CATALOG, Code, DETAILS, type DetailsOf } from "./core/catalog.ts";
import type { CheckReason, Subject } from "./core/checks.ts";
import type { Evidence } from "./core/evidence.ts";
import { MESSAGES, type Message } from "./messages.ts";

export { CATALOG, Code } from "./core/catalog.ts";

export { MESSAGES } from "./messages.ts";

/**
 * What kind of failure a diagnostic reports.
 */
export const Classification = Schema.Literals(["Failure", "Defect", "Interruption"]);

/**
 * What kind of failure a diagnostic reports.
 */
export type Classification = typeof Classification.Type;

const Path = Schema.Array(Schema.Union([Schema.String, Schema.Finite]));

// FLOW_STATE_ALLOW_UNKNOWN: details are checked against their code's own Schema, next.
const AnyDetails = Schema.Record(Schema.String, Schema.Unknown);

// Each code's details Schema, refusing a key the code does not name.
const fits = (code: Code, details: Readonly<Record<string, unknown>>) =>
  Option.isSome(
    Schema.decodeUnknownOption(DETAILS[code])(details, {
      onExcessProperty: "error",
    }),
  );

// One code's diagnostic as data: what the arbitrary of a Diagnostic draws from, so every sample's
// details are its code's.
const variantOf = (code: Code) =>
  Schema.Struct({
    classification: Classification,
    code: Schema.Literal(code),
    path: Path,
    details: DETAILS[code],
  });

class DiagnosticData extends Schema.TaggedError<DiagnosticData>()(
  "Diagnostic",
  Schema.Struct({
    classification: Classification,
    code: Code,
    path: Path,
    details: AnyDetails,
  }).check(
    Schema.makeFilter(({ code, details }) =>
      fits(code, details) ? undefined : { path: ["details"], issue: "not this code's details" },
    ),
  ),
  {
    // RETURN_TYPE: named, since the link it draws makes this class.
    toCodecArbitrary: (): SchemaAST.Link => drawn(),
  },
) {
  get summary() {
    return messageOf(this.code, this.path, this.details).summary;
  }

  get help() {
    return messageOf(this.code, this.path, this.details).help;
  }
}

// A Diagnostic drawn as one code's data: so every sample's details are its code's.
// RETURN_TYPE: named, since it makes the class whose arbitrary it is.
function drawn(): SchemaAST.Link {
  return Schema.link<DiagnosticData>()(Schema.Union(Code.literals.map(variantOf)), {
    decode: SchemaGetter.transform((data) => new DiagnosticData(data)),
    encode: SchemaGetter.passthroughSupertype(),
  });
}

// What a diagnostic says: its code's message entry over the details its code's Schema decodes.
// RETURN_TYPE: the Message every table entry returns.
const messageOf = <C extends Code>(
  code: C,
  path: ReadonlyArray<string | number>,
  // FLOW_STATE_ALLOW_UNKNOWN: the class's check decoded these with this code's Schema.
  details: unknown,
): Message => MESSAGES[code](path, Schema.decodeUnknownSync(DETAILS[code])(details));

type DiagnosticOf<C extends Code> = Omit<DiagnosticData, "code" | "details"> & {
  readonly code: C;
  readonly details: DetailsOf<C>;
};

/**
 * One finding Flow reports: its class, its code, where it is and what was found, with what it says
 * read from Flow's message table.
 *
 * **Details**
 *
 * `path` names the field, identity or bound (strings or finite numbers); `details` holds the safe
 * values its code names, narrowed by `code`. `summary` and `help` are not stored: they are read
 * from the code's message entry, so a Diagnostic made from its data alone reads the same. The
 * value is its own Schema: it encodes and decodes as data, and decoding refuses an unknown code, a
 * reason outside its code's closed set or a non-finite number.
 */
export type Diagnostic = { readonly [C in Code]: DiagnosticOf<C> }[Code];

/**
 * A Diagnostic's data: its class, code, path and details.
 */
export type DiagnosticInput = {
  readonly [C in Code]: {
    readonly classification: Classification;
    readonly code: C;
    readonly path: ReadonlyArray<string | number>;
    readonly details: DetailsOf<C>;
  };
}[Code];

type DiagnosticSchema = Schema.Codec<Diagnostic, Schema.Codec.Encoded<typeof DiagnosticData>> & {
  new (input: DiagnosticInput): Diagnostic;
};

/**
 * {@link Diagnostic}'s Schema and constructor.
 */
// SAFETY: one class makes every code's Diagnostic; its check decodes the details with the code's Schema, so each value is the member of the union its code names.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the class is one runtime shape whose type is the union narrowed by code
export const Diagnostic = DiagnosticData as DiagnosticSchema;

/**
 * What a diagnostic finds, before Flow classes it: its code, where, and its details.
 */
export type Finding = {
  readonly [C in Code]: {
    readonly code: C;
    readonly path: ReadonlyArray<string | number>;
    readonly details: DetailsOf<C>;
  };
}[Code];

// A Cause's class: a die is a Defect, a typed failure a Failure, else an interruption.
const byCause = (
  // FLOW_STATE_ALLOW_UNKNOWN: a failure Flow wraps is whatever its source raised.
  cause: Option.Option<Cause.Cause<unknown>>,
) => {
  if (Option.isNone(cause)) return "Failure" as const;

  if (Cause.hasDies(cause.value)) return "Defect" as const;

  return Cause.hasFails(cause.value) ? ("Failure" as const) : ("Interruption" as const);
};

/**
 * The one rule that classes a diagnostic: its code's catalog row, or for a code classed by its
 * Cause, the Cause its own failure carries.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a failure Flow wraps is whatever its source raised.
export const classOf = (code: Code, cause: Option.Option<Cause.Cause<unknown>>) => {
  const rule = CATALOG[code].class;

  return rule === "ByCause" ? byCause(cause) : rule;
};

/**
 * A finding as the Diagnostic it reports, classed by its code and its own Cause.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a failure Flow wraps is whatever its source raised.
export const diagnosticOf = (finding: Finding, cause: Option.Option<Cause.Cause<unknown>>) =>
  new Diagnostic({ ...finding, classification: classOf(finding.code, cause) });

const flowEvidence = new WeakMap<FlowError, ReadonlyArray<Evidence>>();

/**
 * Every Flow failure at a host boundary: one error with a closed code and every finding.
 *
 * **Details**
 *
 * `diagnostics` is never empty and `code` is its first entry's code: the failure that names the
 * boundary. A construction lists every violation it found, in declaration order, each with its
 * field path. `cause` keeps the failure Flow wraps whole, in the process only: no renderer prints
 * it.
 */
export class FlowError extends Data.TaggedError("FlowError")<{
  readonly code: Code;
  readonly diagnostics: readonly [Diagnostic, ...Array<Diagnostic>];
  // FLOW_STATE_ALLOW_UNKNOWN: the failure Flow wraps, kept whole (an Effect error's standard field).
  readonly cause?: unknown;
}> {
  override get message() {
    return `${this.code}: ${this.diagnostics[0].summary}`;
  }

  get evidence() {
    return Option.fromUndefinedOr(flowEvidence.get(this));
  }
}

/**
 * Returns a copy of `error` carrying the run's recorded evidence up to the boundary rejection.
 */
export const withFlowEvidence = (error: FlowError, evidence: ReadonlyArray<Evidence>) => {
  const attached = new FlowError({
    code: error.code,
    diagnostics: error.diagnostics,
    cause: error.cause,
  });

  flowEvidence.set(attached, [...evidence]);

  return attached;
};

/**
 * One FlowError over its findings; its code is the first finding's.
 */
export const flowError = (findings: readonly [Finding, ...Array<Finding>]) => {
  const [first, ...rest] = findings;

  return new FlowError({
    code: first.code,
    diagnostics: [
      diagnosticOf(first, Option.none()),
      ...rest.map((f) => diagnosticOf(f, Option.none())),
    ],
  });
};

/**
 * One FlowError over its findings and the failure it wraps, which classes them.
 */
// FLOW_STATE_ALLOW_UNKNOWN: the failure Flow wraps, kept whole.
export const flowErrorOf = (findings: readonly [Finding, ...Array<Finding>], cause: unknown) => {
  const [first, ...rest] = findings;
  const own = Cause.isCause(cause) ? Option.some(cause) : Option.none();

  return new FlowError({
    code: first.code,
    diagnostics: [diagnosticOf(first, own), ...rest.map((f) => diagnosticOf(f, own))],
    cause,
  });
};

/**
 * One FlowError over diagnostics already classed, each by its own Cause, and the whole Cause.
 */
// FLOW_STATE_ALLOW_UNKNOWN: the failure Flow wraps, kept whole.
export const flowErrorOver = (
  diagnostics: readonly [Diagnostic, ...Array<Diagnostic>],
  cause: Cause.Cause<unknown>,
) => new FlowError({ code: diagnostics[0].code, diagnostics, cause });

/**
 * An InvalidConfiguration finding: the check that refused it, what it is about and the names it
 * compares.
 */
// RETURN_TYPE: the Finding protocol its callers collect.
export const invalid = (
  path: ReadonlyArray<string | number>,
  reason: CheckReason,
  facts: {
    readonly about?: Subject;
    readonly name?: string;
    readonly other?: string;
  } = {},
): Finding => ({ code: "InvalidConfiguration", path, details: { reason, ...facts } });

/**
 * Throws a FlowError: the one way a public call refuses. Every other throw in Flow is a defect.
 */
// RETURN_TYPE: never, so a call stands in any expression.
export const raise = (error: FlowError): never => {
  throw error;
};

/**
 * Refuses a ref or a step that names a machine its Runtime's or its Story's app does not run.
 */
export const foreignActorRef = (
  path: ReadonlyArray<string>,
  machine: string,
  owner: "Runtime" | "Story",
) =>
  raise(
    flowError([
      { code: "ForeignActorRef", path, details: { reason: "NotInApp", name: machine, owner } },
    ]),
  );

/**
 * Throws one FlowError listing every finding, when there is one; an invalid construction returns
 * nothing and starts nothing.
 */
export const refuse = (findings: ReadonlyArray<Finding>) => {
  const [first, ...rest] = findings;

  if (first !== undefined) raise(flowError([first, ...rest]));
};

/**
 * Throws one FlowError listing every finding and keeping any caught defect value.
 */
export const refuseWithCause = (
  findings: Arr.NonEmptyReadonlyArray<Finding>,
  // FLOW_STATE_ALLOW_UNKNOWN: a caught value from reading an untrusted input, kept whole.
  thrown: Option.Option<unknown>,
) =>
  Option.match(thrown, {
    onNone: () => raise(flowError(findings)),
    onSome: (v) => raise(flowErrorOf(findings, v)),
  });

/**
 * The finding of a public call the Runtime's life rejects: before it is ready, or after its life
 * ended, by its disposal or by a defect that stopped it.
 */
// RETURN_TYPE: the Finding protocol its callers throw.
export const lifeRejection = (
  code: "RuntimeNotReady" | "RuntimeDisposed",
  at: string,
  call: string,
  ended: "dispose" | "stop",
): Finding => {
  if (code === "RuntimeNotReady") return { code, path: [at], details: { call } };

  return { code, path: [at], details: { reason: ended === "stop" ? "Stopped" : "Disposed", call } };
};

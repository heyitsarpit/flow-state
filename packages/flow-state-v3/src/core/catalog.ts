import { Schema, Struct } from "effect";
import { CheckReason, Subject } from "./checks.ts";
import { LiveIssueCode } from "./vocabulary.ts";

/**
 * How a code's diagnostics are classed: always as one class, or by the Cause each one carries.
 */
export type ClassRule = "Failure" | "Defect" | "Interruption" | "ByCause";

const opt = Schema.optionalKey;

// What an issue's diagnostic carries: the refusal it records and the callback slot that raised it.
const issue = { refused: opt(LiveIssueCode), slot: opt(Schema.NullOr(Schema.String)) };

// A name a finding is about, and a second one it is compared with.
const named = { name: opt(Schema.String), other: opt(Schema.String) };

// A record the boot did not read: what happens to its bytes, and what failed.
const unread = {
  fate: opt(Schema.Literals(["Reset", "Kept", "Dormant"])),
  detail: opt(Schema.String),
};

type Row = {
  readonly class: ClassRule;
  readonly report: boolean;
  readonly reasons: ReadonlyArray<string>;
  readonly details: Schema.Struct.Fields;
};

const NO_REASONS: ReadonlyArray<never> = [];

// A code with no reasons.
const row = <const C extends ClassRule, const F extends Schema.Struct.Fields>(
  rule: C,
  details: F,
) => ({ class: rule, report: false as const, reasons: NO_REASONS, details });

// A code whose every diagnostic names one of its closed reasons.
const withReasons = <
  const C extends ClassRule,
  const R extends ReadonlyArray<string>,
  const F extends Schema.Struct.Fields,
>(
  rule: C,
  reasons: R,
  details: F,
) => ({
  class: rule,
  report: false as const,
  reasons,
  details: { reason: Schema.Literals(reasons), ...details },
});

// A code whose diagnostics name one of its closed reasons, except an issue's, which names its
// refusal instead.
const optionalReasons = <
  const C extends ClassRule,
  const R extends ReadonlyArray<string>,
  const F extends Schema.Struct.Fields,
>(
  rule: C,
  reasons: R,
  details: F,
) => ({
  class: rule,
  report: false as const,
  reasons,
  details: { reason: opt(Schema.Literals(reasons)), ...details },
});

// A code a boot report names.
const reported = <const C extends ClassRule, const F extends Schema.Struct.Fields>(
  rule: C,
  details: F,
) => ({ ...row(rule, details), report: true as const });

/**
 * A store's refusal: full, closed under the Runtime, given up by the store, fenced by a later
 * build's claim on the scope, or anything else.
 */
export const StorageReason = Schema.Literals(["quota", "closed", "aborted", "failed", "fenced"]);

/**
 * The decoded {@link StorageReason}.
 */
export type StorageReason = typeof StorageReason.Type;

/**
 * Why a StorageFailure was reported: a store's refusal (the store was called), or why a forget
 * called no store: the Runtime never booted, its store did not load the scope at boot, the
 * disposal's own writes were not confirmed, its work outlived the disposal bound, the forget was
 * asked after the close had passed it, or after a defect stopped the Runtime and began its close.
 */
export const StorageFailureReason = Schema.Literals([
  ...StorageReason.literals,
  "unbooted",
  "unloaded",
  "unsaved",
  "overdue",
  "late",
  "stopped",
]);

/**
 * The decoded {@link StorageFailureReason}.
 */
export type StorageFailureReason = typeof StorageFailureReason.Type;

/**
 * Flow's closed list of diagnostic codes, each with how it is classed, whether a boot report names
 * it, its closed reasons and the Schema of its details. A code outside it is a defect in Flow; a
 * feature that produces a new code adds its row here.
 */
export const CATALOG = {
  SchemaValidation: withReasons(
    "Failure",
    ["InputRefused", "InputUnencodable", "PropsRefused"],
    named,
  ),
  InvalidConfiguration: {
    class: "Failure",
    report: false as const,
    reasons: CheckReason.literals,
    details: { reason: opt(CheckReason), about: opt(Subject), ...named, ...issue },
  },
  InvariantViolation: row("Defect", named),
  Defect: optionalReasons(
    "Defect",
    [
      "OperationsThrew",
      "BodyThrew",
      "CallFailed",
      "ReadThrew",
      "ListenerThrew",
      "ServicesFailed",
      "CommandDied",
    ],
    { ...named, ...issue },
  ),
  GuardDefect: row("Defect", issue),
  CleanupFailed: optionalReasons("ByCause", ["Closing", "RunEnded", "AfterDispose"], issue),
  TwoDefaults: row("Failure", named),
  ImpureDefault: row("Failure", named),
  IdentityFieldOptional: row("Failure", named),
  ReservedStateName: row("Failure", named),
  UnknownNotUncertain: row("Failure", named),
  RuntimeNotReady: row("Failure", { call: opt(Schema.String) }),
  RuntimeDisposed: withReasons("Failure", ["Disposed", "Stopped"], { call: opt(Schema.String) }),
  ConflictingActorRef: row("Failure", named),
  ForeignActorRef: withReasons("Failure", ["NotInApp", "OtherRuntime", "ProviderNotInApp"], {
    ...named,
    owner: opt(Schema.Literals(["Runtime", "Story"])),
  }),
  MissingContextProvider: row("Failure", named),
  ContextCycle: row("Failure", named),
  BlockedByDependents: row("Failure", named),
  EntryMismatch: row("Defect", named),
  EntryLoadFailed: row("Failure", named),
  DehydratePersistentSetup: row("Failure", named),
  DehydrateUnsettled: reported("Failure", named),
  ConcurrentCapture: row("Failure", named),
  DehydrateCommitInFlight: reported("Failure", named),
  HydrateOutsideProvider: row("Defect", named),
  HydrationCrossRequest: row("Defect", named),
  HydrationScopeMismatch: row("Failure", named),
  HydrationIncompatible: reported("Failure", named),
  HydrationMalformed: reported("Failure", named),
  HydrationRejected: reported("Failure", named),
  ServerOnlyImport: row("Defect", named),
  InvalidEvent: withReasons("Failure", ["PayloadRefused", "NotPublic"], named),
  RecordUndecodable: reported("Failure", unread),
  RecordShapeChanged: reported("Failure", unread),
  RecordKept: reported("Failure", unread),
  SharedContract: row("Failure", {
    name: opt(Schema.String),
    contract: opt(Schema.String),
    first: opt(Schema.String),
  }),
  KeyFieldOptional: row("Failure", named),
  InvalidKey: row("Failure", named),
  ReleaseOverdue: row("Failure", issue),
  UserClosure: row("Failure", issue),
  SelectedNoKey: row("Failure", issue),
  StorageFailure: {
    class: "Failure",
    report: true as const,
    reasons: StorageFailureReason.literals,
    details: { reason: StorageFailureReason, ...issue },
  },
  InvalidUsage: withReasons(
    "Failure",
    [
      "UnknownStory",
      "UnknownMachine",
      "AmbiguousMachine",
      "Arguments",
      "UnknownCheckpoint",
      "TraceOutput",
    ],
    named,
  ),
  InvalidArtifactOperand: withReasons("Failure", ["UnknownSelector"], named),
  ConfigLoadFailed: withReasons(
    "Failure",
    [
      "Missing",
      "NotLoaded",
      "NotAConfig",
      "Unreadable",
      "GlobUnreadable",
      "GlobEmpty",
      "OutsideRoot",
      "ForeignStory",
      "DuplicateStory",
      "NoStory",
    ],
    named,
  ),
  OutputFailed: row("Failure", {}),
  RunFailed: row("ByCause", {}),
  UnencodableValue: reported("Failure", named),
  FieldDropped: reported("Failure", named),
  EntityDiscarded: reported("Failure", named),
  StorageSilent: reported("Failure", named),
  SecondTabNoPersistence: reported("Failure", named),
  UnboundLane: reported("Failure", named),
  HoldWithoutRecord: reported("Failure", named),
  OldVersionActor: reported("Failure", unread),
  RestoreMissingInput: reported("Failure", named),
  NonDurableContextProvider: reported("Failure", named),
  RecordNotPersisted: reported("Failure", unread),
  ObligationCarried: reported("Failure", named),
  InstanceReset: reported("Failure", named),
  CorruptBookmark: reported("Failure", named),
  FillsOtherKey: reported("Failure", named),
  DuplicateSession: reported("Failure", named),
  CodecMalformed: withReasons(
    "Failure",
    [
      "utf8",
      "json",
      "nonCanonical",
      "cycle",
      "negativeZero",
      "nonFinite",
      "loneSurrogate",
      "notPlain",
      "sparse",
    ],
    named,
  ),
  CodecSchemaMismatch: row("Failure", named),
  TypeFactsUnavailable: row("Failure", named),
  InvalidInspectorCapacity: row("Failure", named),
  InspectorAlreadyAttached: row("Failure", named),
  InspectorSinkFailed: row("Failure", named),
  InvalidTraceRecord: row("Failure", named),
  InvalidLifecycleTransition: row("Failure", named),
  InvalidStoryEvidence: row("Failure", named),
  ArtifactIdentityMismatch: row("Failure", named),
  EvidenceUnavailable: row("Failure", named),
  NoDigestKey: row("Failure", named),
} as const satisfies Record<string, Row>;

/**
 * One of Flow's diagnostic codes: a key of {@link CATALOG}.
 */
export const Code = Schema.Literals(Struct.keys(CATALOG));

/**
 * The decoded {@link Code}.
 */
export type Code = typeof Code.Type;

/**
 * The details one code's catalog row decodes.
 */
export type OwnDetails<C extends Code> = (typeof DETAILS)[C]["Type"];

interface DetailsSchema extends Struct.Lambda {
  (row: Row): Schema.Struct<Schema.Struct.Fields>;
  readonly "~lambda.out": Schema.Struct<
    this["~lambda.in"] extends { readonly details: infer F extends Schema.Struct.Fields }
      ? F
      : never
  >;
}

/**
 * Each code's details Schema, from its catalog row.
 */
export const DETAILS = Struct.map(
  CATALOG,
  Struct.lambda<DetailsSchema>((row) => Schema.Struct(row.details)),
);

type DetailKey<C extends Code> = keyof (typeof CATALOG)[C]["details"];

type AnyDetailKey = { readonly [C in Code]: DetailKey<C> }[Code];

/**
 * The details a diagnostic of one code carries, as its catalog row's Schema decodes them; a key
 * another code names is absent, so any key reads on a Diagnostic not yet narrowed by its code.
 */
export type DetailsOf<C extends Code> = OwnDetails<C> & {
  readonly [K in Exclude<AnyDetailKey, DetailKey<C>>]?: never;
};

/**
 * A code a boot report names.
 */
export type ReportCode = {
  readonly [C in Code]: (typeof CATALOG)[C]["report"] extends true ? C : never;
}[Code];

import { Schema, Struct } from "effect";

/**
 * What a check's finding does: an error refuses the construction, a warning only reports.
 */
export type Severity = "error" | "warning";

type Check = { readonly severity: Severity };

const ERROR = { severity: "error" } as const satisfies Check;

const WARNING = { severity: "warning" } as const satisfies Check;

/**
 * Every check `flow check` reports, by the reason its finding names, and each code a definition
 * raises outside `InvalidConfiguration`: how severe it is.
 */
export const CHECKS = {
  WrongKind: ERROR,
  MissingField: ERROR,
  UnknownField: ERROR,
  ForeignToken: ERROR,
  UnknownEvent: ERROR,
  UnknownState: ERROR,
  DuplicateName: ERROR,
  InvalidName: ERROR,
  EmptyCompound: ERROR,
  NoSource: ERROR,
  ReservedField: ERROR,
  ComputedStart: ERROR,
  NameCollision: ERROR,
  ControlNamedLikeEndpoint: ERROR,
  PropWithoutDefault: ERROR,
  PersistWithoutOutput: ERROR,
  KeyOutsideInput: ERROR,
  TwoProviders: ERROR,
  DelayOutOfRange: ERROR,
  ArmedAndDisarmed: ERROR,
  ArmOnKeyed: ERROR,
  ArmOnBesideRestart: ERROR,
  ScheduleUndeclared: ERROR,
  KeysMissing: ERROR,
  KeysUnexpected: ERROR,
  RestartOnUndeclared: ERROR,
  RestartOnMissing: ERROR,
  ReasonUndeclared: ERROR,
  ReasonMissing: ERROR,
  Unfilled: ERROR,
  LeavesPlacement: ERROR,
  ReactionUnhandled: ERROR,
  DuplicateReaction: ERROR,
  LeafHasChildren: ERROR,
  DefaultNotChild: ERROR,
  MissingDefault: ERROR,
  RuleNameTwice: ERROR,
  RulesEmpty: ERROR,
  RulesWrongSubject: ERROR,
  TerminalLeft: ERROR,
  DuplicatePlacement: ERROR,
  VerbMismatch: ERROR,
  KeyRequired: ERROR,
  MachineTwice: ERROR,
  DuplicateMachineId: ERROR,
  DuplicateContractId: ERROR,
  RulesDiffer: ERROR,
  FanOutNeverHandled: WARNING,
  UnhandledEvent: WARNING,
  StateUnreachable: WARNING,
  EventNeverProduced: WARNING,
  ExitUnreachable: WARNING,
  CancelOnOwnedLane: WARNING,
  AsksForever: WARNING,
  SavedNeverKept: WARNING,
  RuleSubjectUnreachable: WARNING,
  KeyOmitsInput: WARNING,
  SharedTransaction: WARNING,
  RulesBypassed: WARNING,
  LazyHeldEagerly: WARNING,
  LoaderNotImport: WARNING,
  DuplicateEntityId: ERROR,
  DuplicateDomainId: ERROR,
  DuplicateDomainOperation: ERROR,
  DuplicateByKeyLoader: ERROR,
  UndeclaredEntity: ERROR,
  GoneWithoutKey: ERROR,
  InvalidVersionField: ERROR,
  DeleteVersionMissing: ERROR,
  VersionInFilter: ERROR,
  VersionInOrder: ERROR,
  VersionInPatch: ERROR,
  IncompleteOrderTail: ERROR,
  UncoveredReadInput: ERROR,
  UndeclaredPredictTarget: ERROR,
  InvalidWriteKeySelection: ERROR,
  CallSiteOptimisticOnDomain: ERROR,
  DomainWriteCancelConcurrency: ERROR,
  ListenRequiresEvery: ERROR,
  GuardedUnbound: ERROR,
  GuardedWithoutVersion: ERROR,
  GuardedWithoutTarget: ERROR,
  TwoDefaults: ERROR,
  ImpureDefault: ERROR,
  IdentityFieldOptional: ERROR,
  ReservedStateName: ERROR,
  UnknownNotUncertain: ERROR,
  SharedContract: ERROR,
  KeyFieldOptional: ERROR,
  SharedFills: ERROR,
  UnresolvedHold: ERROR,
  UnusedOperation: WARNING,
  UnusedEmit: WARNING,
} as const satisfies Record<string, Check>;

/**
 * A reason whose finding only reports: what a config may silence.
 */
export type WarningReason = {
  readonly [R in Reported]: (typeof CHECKS)[R]["severity"] extends "warning" ? R : never;
}[Reported];

/**
 * How severe a reason's or a code's finding is: its row's, or an error for one with no row.
 */
// RETURN_TYPE: a missing row reads as an error, so the result widens to Severity.
export const severityOf = (key: string): Severity =>
  Object.entries(CHECKS).find(([row]) => row === key)?.[1].severity ?? "error";

// The reasons only a running Runtime raises, on a hand-made Compiled, a services Layer or an
// actor call: `flow check` never reports them, so they have no row.
const RUNTIME_ONLY = [
  "MissingEvents",
  "BareFunction",
  "MissingService",
  "PropsOnSharedActor",
  "NameNeedsInput",
  "WrongProvider",
] as const;

type Reported = keyof typeof CHECKS;

/**
 * A check's reason: a row of {@link CHECKS}, or a reason only a running Runtime raises.
 */
export const CheckReason = Schema.Literals([...Struct.keys(CHECKS), ...RUNTIME_ONLY]);

/**
 * The decoded {@link CheckReason}.
 */
export type CheckReason = typeof CheckReason.Type;

// The warnings a project config may not silence.
const UNSILENCED = [
  "RuleSubjectUnreachable",
  "RulesBypassed",
  "LazyHeldEagerly",
  "LoaderNotImport",
] as const satisfies ReadonlyArray<WarningReason>;

/**
 * Warning reasons that a project config may silence via `silence`.
 */
export type SilenceableWarningReason = Exclude<WarningReason, (typeof UNSILENCED)[number]>;

const isSilenceableReason = (reason: Reported): reason is SilenceableWarningReason =>
  CHECKS[reason].severity === "warning" && !UNSILENCED.some((r) => r === reason);

/**
 * Schema matching every warning reason silenceable in `flow.config.ts`.
 */
export const SilenceableReason = Schema.Literals(Struct.keys(CHECKS).filter(isSilenceableReason));

/**
 * What a finding is about: a value Flow makes, a part of a configuration or a declared name. The
 * message table words each one.
 */
export const Subject = Schema.Literals([
  "definition",
  "machine",
  "app",
  "ref",
  "contract",
  "bound",
  "state",
  "history",
  "event",
  "mapping",
  "action",
  "activity",
  "guard",
  "send",
  "change",
  "propChange",
  "initial",
  "input",
  "private",
  "uncertain",
  "entry",
  "context",
  "memory",
  "stateName",
  "fragment",
  "placement",
  "placed",
  "subroutineState",
  "exit",
  "exitTo",
  "callback",
  "raise",
  "notify",
  "emit",
  "guardPort",
  "optional",
  "ending",
  "events",
  "states",
  "memoryField",
  "scheduleDecl",
  "definitionId",
  "persist",
  "operationsCallback",
  "operations",
  "emits",
  "props",
  "definitionFields",
  "handlers",
  "delay",
  "schedulePlacement",
  "filling",
  "stateBody",
  "machineBody",
  "body",
  "setupApp",
  "servicesLayer",
  "scope",
  "captureMs",
  "repairSlots",
  "checkReplays",
  "scopeWithPersistence",
  "setupFields",
  "appFields",
  "contextSchema",
  "contextReads",
  "contextSelect",
  "contextToken",
  "sendEvent",
  "reactionWhen",
  "reactionEvent",
  "abandoned",
  "pauseReason",
  "slot",
  "schedule",
  "prop",
  "publicEvent",
  "internalEvent",
  "unknownOtherwise",
  "ignore",
  "rule",
  "rules",
  "terminals",
  "configuration",
  "entity",
  "domain",
  "domainEntry",
  "domainBinding",
  "fieldRef",
  "inputRef",
  "orderTerm",
  "entityOrder",
  "instruction",
  "where",
]);

/**
 * The decoded {@link Subject}.
 */
export type Subject = typeof Subject.Type;

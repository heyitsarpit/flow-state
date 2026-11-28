import { Schema, Struct } from "effect";

/**
 * When a check finds its fault: in a definition, a machine body, an app, a Runtime setup, a
 * running Runtime's call, or a Story.
 */
export type Stage = "definition" | "machine" | "app" | "setup" | "runtime" | "story";

/**
 * What a check's finding does: an error refuses the construction, a warning only reports.
 */
export type Severity = "error" | "warning";

type Check = { readonly severity: Severity; readonly stage: Stage };

const error = (stage: Stage) => ({ severity: "error", stage }) satisfies Check;

const warning = (stage: Stage) => ({ severity: "warning", stage }) satisfies Check;

/**
 * Every configuration check Flow runs, by the reason its finding names: how severe it is and when
 * it runs. `InvalidConfiguration`'s closed reasons are its keys.
 */
export const CHECKS = {
  WrongKind: error("definition"),
  MissingField: error("definition"),
  UnknownField: error("definition"),
  ForeignToken: error("machine"),
  UnknownEvent: error("definition"),
  UnknownState: error("machine"),
  DuplicateName: error("definition"),
  InvalidName: error("definition"),
  EmptyCompound: error("definition"),
  NoSource: error("definition"),
  ReservedField: error("definition"),
  ComputedStart: error("definition"),
  NameCollision: error("definition"),
  ControlNamedLikeEndpoint: error("definition"),
  PropWithoutDefault: error("definition"),
  PersistWithoutOutput: error("definition"),
  KeyOutsideInput: error("definition"),
  TwoProviders: error("definition"),
  DelayOutOfRange: error("machine"),
  ArmedAndDisarmed: error("machine"),
  ArmOnKeyed: error("machine"),
  ArmOnBesideRestart: error("machine"),
  ScheduleUndeclared: error("machine"),
  KeysMissing: error("machine"),
  KeysUnexpected: error("machine"),
  RestartOnUndeclared: error("machine"),
  RestartOnMissing: error("machine"),
  ReasonUndeclared: error("machine"),
  ReasonMissing: error("machine"),
  Unfilled: error("machine"),
  LeavesPlacement: error("machine"),
  UnhandledEvent: error("machine"),
  DuplicateReaction: error("machine"),
  LeafHasChildren: error("machine"),
  DefaultNotChild: error("machine"),
  MissingDefault: error("machine"),
  RuleNameTwice: error("machine"),
  RulesEmpty: error("machine"),
  RulesWrongSubject: error("machine"),
  TerminalLeft: error("machine"),
  DuplicatePlacement: error("machine"),
  VerbMismatch: error("machine"),
  KeyRequired: error("machine"),
  MachineTwice: error("app"),
  DuplicateMachineId: error("app"),
  DuplicateContractId: error("app"),
  MissingEvents: error("app"),
  BareFunction: error("app"),
  MissingService: error("setup"),
  PropsOnSharedActor: error("runtime"),
  NameNeedsInput: error("runtime"),
  WrongProvider: error("runtime"),
  RulesDiffer: error("story"),
  FanOutNeverHandled: warning("machine"),
  ExitUnreachable: warning("machine"),
  CancelOnOwnedLane: warning("machine"),
  AsksForever: warning("machine"),
  SavedNeverKept: warning("machine"),
  RuleSubjectUnreachable: warning("machine"),
  KeyOmitsInput: warning("definition"),
  SharedTransaction: warning("app"),
  RulesBypassed: warning("app"),
  LazyHeldEagerly: warning("app"),
  LoaderNotImport: warning("app"),
  DuplicateEntityId: error("app"),
  DuplicateDomainId: error("app"),
  DuplicateDomainOperation: error("app"),
  DuplicateByKeyLoader: error("app"),
  UndeclaredEntity: error("definition"),
  GoneWithoutKey: error("definition"),
  InvalidVersionField: error("definition"),
  DeleteVersionMissing: error("definition"),
  VersionInFilter: error("definition"),
  VersionInOrder: error("definition"),
  VersionInPatch: error("definition"),
  IncompleteOrderTail: error("definition"),
  UncoveredReadInput: error("definition"),
  UndeclaredPredictTarget: error("definition"),
  InvalidWriteKeySelection: error("definition"),
  CallSiteOptimisticOnDomain: error("machine"),
  DomainWriteCancelConcurrency: error("definition"),
  ListenRequiresEvery: error("definition"),
  GuardedUnbound: error("definition"),
  GuardedWithoutVersion: error("definition"),
  GuardedWithoutTarget: error("definition"),
} as const satisfies Record<string, Check>;

/**
 * A reason whose finding only reports: what a config may silence.
 */
export type WarningReason = {
  readonly [R in keyof typeof CHECKS]: (typeof CHECKS)[R]["severity"] extends "warning" ? R : never;
}[keyof typeof CHECKS];

/**
 * A check's reason: one key of {@link CHECKS}.
 */
export const CheckReason = Schema.Literals(Struct.keys(CHECKS));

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

const isSilenceableReason = (reason: CheckReason): reason is SilenceableWarningReason =>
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
  "scopeWithPersistence",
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

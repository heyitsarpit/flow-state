import { type Cause, Data, Schema } from "effect";

/**
 * Flow's decline reasons: why a commit ends NotSent, the tag of its `Flow.NotSent`.
 */
export const Decline = Schema.Literals([
  "Cancelled",
  "Restored",
  "Rejected",
  "StorageFailure",
  "Disposed",
  "NoPersistence",
  "Unencodable",
]);

/**
 * The decoded {@link Decline}.
 */
export type Decline = typeof Decline.Type;

/**
 * Saved ending text an earlier release wrote, by the name that replaced it: a store's refusal was
 * `StorageRefused` before it took the one store refusal name.
 */
export const RENAMED = new Map<string, Decline>([["StorageRefused", "StorageFailure"]]);

/**
 * The channel an ending was decided on.
 */
export const Channel = Schema.Literals(["success", "failure", "unknown", "notSent"]);

/**
 * The decoded {@link Channel}.
 */
export type Channel = typeof Channel.Type;

/**
 * Why a turn was refused before commit.
 */
export const RefusedCode = Schema.Literals(["Defect", "InvalidTurn", "GuardDefect"]);

/**
 * The decoded {@link RefusedCode}.
 */
export type RefusedCode = typeof RefusedCode.Type;

/**
 * The codes of the issues reported: a turn's refusal, a callback's or a call's defect, a final
 * write still pending when the Runtime's disposal bound passes, or a cleanup that failed when its
 * Scope closed.
 */
export const IssueCode = Schema.Literals([
  ...RefusedCode.literals,
  "StorageFailure",
  "CleanupFailed",
  "ReleaseOverdue",
]);

/**
 * The decoded {@link IssueCode}.
 */
export type IssueCode = typeof IssueCode.Type;

/**
 * Every code a refusal or a live issue names: the saved ones, and a stream placement's, which is
 * never saved since it is read again from its select: a select that threw (`UserClosure`) or named
 * no key (`SelectedNoKey`).
 */
export const LiveIssueCode = Schema.Literals([
  ...IssueCode.literals,
  "UserClosure",
  "SelectedNoKey",
]);

/**
 * The decoded {@link LiveIssueCode}.
 */
export type LiveIssueCode = typeof LiveIssueCode.Type;

/**
 * The codes of a live incarnation's open issues: a saved one's, or a context slot bound to a
 * provider of a lazy machine not adopted, which is never saved.
 */
export type OpenIssueCode = LiveIssueCode | "MissingContextProvider";

/**
 * The nine ways a write's outcome can be uncertain.
 */
export type Unknown = Data.TaggedEnum<{
  // FLOW_STATE_ALLOW_UNKNOWN: an Outcome.unknown error payload, typed at the contract.
  Outcome: { error: unknown };
  // FLOW_STATE_ALLOW_UNKNOWN: a StillUnknown definite failure payload, typed at the contract.
  StillUnknown: { failure: unknown };
  // FLOW_STATE_ALLOW_UNKNOWN: a Defect carries the Effect Cause.
  Defect: { cause: Cause.Cause<unknown> };
  Cancelled: {};
  Restored: {};
  Interrupted: {};
  StorageFailure: {};
  Disposed: {};
  Abandoned: {};
}>;

/**
 * The eight Flow-produced reasons on the unknown channel; `"Outcome"` holds contract
 * `Outcome.unknown` errors even if their tag collides with one of these names.
 */
export const SYSTEM_UNKNOWN_TAGS = [
  "StillUnknown",
  "Defect",
  "Cancelled",
  "Restored",
  "Interrupted",
  "StorageFailure",
  "Disposed",
  "Abandoned",
] as const;

/**
 * All nine {@link Unknown} branch tags in declaration order.
 */
export const UNKNOWN_TAGS: ReadonlySet<string> = new Set(["Outcome", ...SYSTEM_UNKNOWN_TAGS]);

/**
 * Constructors and matchers for {@link Unknown}.
 */
export const Unknown = Data.taggedEnum<Unknown>();

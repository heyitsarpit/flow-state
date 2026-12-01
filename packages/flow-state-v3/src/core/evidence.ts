import { Data, Option } from "effect";
import type { ReportCode } from "./catalog.ts";
import type { Channel, LiveIssueCode } from "./vocabulary.ts";
import type { ActorId } from "./world.ts";
import type { Values } from "./compiled.ts";
import type { Input } from "./input.ts";
import type { EndCause, Status } from "./instances.ts";
import type { PartCause } from "./walk-types.ts";
import type { StreamFlag } from "./stream-world.ts";

export type { Channel } from "./vocabulary.ts";

/**
 * A lane fact that is not an ending's disposition.
 */
export type LaneFact =
  | "Superseded"
  | "Released"
  | "InFlight"
  | "NothingToResend"
  | "StorageFailure"
  | "StorageSilent"
  | "CancelMissed";

/**
 * A diagnostic about the Runtime's records: a code the catalog marks as a boot report's.
 */
export type { ReportCode } from "./catalog.ts";

/**
 * What a diagnostic reports: its code, the record it names when it names one, and the reason.
 */
export type Reported = {
  readonly code: ReportCode;
  readonly record: Option.Option<string>;
  readonly reason: string;
};

/**
 * Why a send reached no actor: its target has no record, its record does not decode, or it is a
 * lazy entry not adopted.
 */
export type SendDrop =
  | "NoRecord"
  | "RecordUndecodable"
  | "RecordShapeChanged"
  | "RecordKept"
  | "NotAdopted";

/**
 * Why an ending was recorded and not delivered.
 */
export type RecordedWhy = "evidence" | "letGo" | "replaced";

/**
 * The lanes a member acts on: an unkeyed operation's one lane, one key's lane, or none.
 */
export type MemberTarget = Data.TaggedEnum<{
  Only: {};
  Key: { key: Values };
  Nothing: {};
}>;

/**
 * Constructors and matchers for {@link MemberTarget}.
 */
export const MemberTarget = Data.taggedEnum<MemberTarget>();

/**
 * One lane member a turn ran.
 */
export type Member = {
  readonly operation: string;
  readonly kind: "commit" | "retry" | "cancel";
  readonly target: MemberTarget;
};

/**
 * One alternative a turn ran: its place and the node that held it, its target, the scope it ran
 * in (`""` for the root, else an instance's address text), why it ran and the names of the emits
 * it told, in order.
 */
export type Part = {
  readonly at: string;
  readonly node: string;
  readonly target: string;
  readonly address: string;
  readonly cause: PartCause;
  readonly emits: ReadonlyArray<string>;
};

/**
 * One instance a publication shows: its address text, its id and its status.
 */
export type Shown = { readonly address: string; readonly id: string; readonly status: Status };

/**
 * One instance step of a turn, as evidence names it: a start, an end with its cause, a freeze or a
 * thaw, at an address text.
 */
export type StepShown = Data.TaggedEnum<{
  Start: { address: string };
  End: { address: string; cause: EndCause };
  Freeze: { address: string };
  Thaw: { address: string };
}>;

/**
 * Constructors and matchers for {@link StepShown}.
 */
export const StepShown = Data.taggedEnum<StepShown>();

/**
 * What happened to a timer, as its `Schedule` evidence names it.
 */
export type ScheduleAction = "arm" | "fire" | "restart" | "pause" | "resume" | "disarm";

/**
 * Why a publication was made: an incarnation's start, an accepted turn, or any other change.
 */
export type Why = "Begin" | "Turn" | "Other";

/**
 * An actor as evidence names it.
 */
export type Who = ActorId;

/**
 * The work an issue names: an operation of an actor, with the Attempt it ran when it has one.
 */
export type CleanupOf = {
  readonly operation: string;
  readonly attempt: Option.Option<string>;
  readonly actor: Who;
  readonly store: Option.Option<string>;
};

/**
 * One Runtime decision, in the order it happened.
 *
 * **Details**
 *
 * Each record is accepted with the publication it describes; a host attaches a sink with
 * `attachInspector`.
 */
export type Evidence = Data.TaggedEnum<{
  Turn: {
    actor: Who;
    event: string;
    from: string;
    to: string;
    parts: ReadonlyArray<Part>;
    steps: ReadonlyArray<StepShown>;
    skipped: ReadonlyArray<string>;
    members: ReadonlyArray<Member>;
  };
  ListRepair: { actor: Who; address: string; keys: ReadonlyArray<string> };
  Exited: { actor: Who; address: string; fragment: string; exit: string };
  Called: { actor: Who; address: string; fragment: string; callback: string };
  Minted: {
    operation: string;
    attempt: string;
    actor: Who;
    key: Values;
  };
  Sent: { operation: string; attempt: string };
  Ended: {
    operation: string;
    attempt: Option.Option<string>;
    channel: Channel;
    reason: string;
    actor: Who;
  };
  Delivered: {
    operation: string;
    attempt: Option.Option<string>;
    event: string;
    actor: Who;
  };
  Parked: { operation: string; attempt: Option.Option<string> };
  Unparked: { operation: string; attempt: Option.Option<string> };
  Recorded: {
    operation: string;
    attempt: Option.Option<string>;
    why: RecordedWhy;
  };
  Unhandled: { actor: Who; event: string };
  // A lookup whose input its Schema refused: nothing was asked.
  InvalidInput: { actor: Who; operation: string };
  // A refetch whose life had neither slot nor active placement: nothing was asked.
  RefetchDropped: { actor: Who; operation: string };
  // A success write or listener frame whose value its read refuses or whose version has no valid
  // form, or a writer that threw or gave no list.
  InvalidUpdate: {
    actor: Who;
    store: Option.Option<string>;
    operation: string;
  };
  // A write batch with a change whose key has no valid form: nothing applied. `contract` and
  // `field` name the first such change's read and the key field with no valid form.
  InvalidKey: {
    actor: Who;
    store: Option.Option<string>;
    operation: string;
    contract: string;
    field: string;
  };
  SendTargetAbsent: { actor: Who; event: string; reason: SendDrop; sender: Option.Option<Who> };
  Denied: { actor: Who; event: string; reasons: ReadonlyArray<string> };
  // A timer's change: armed, fired, restarted, paused (with its reasons and the time left),
  // resumed or disarmed; `address` is its fragment instance's, "" for the actor's own.
  Schedule: {
    actor: Who;
    schedule: string;
    address: string;
    action: ScheduleAction;
    key: Option.Option<Values>;
    reasons: ReadonlyArray<string>;
    dueAt: Option.Option<number>;
    left: Option.Option<number>;
  };
  Lane: {
    kind: LaneFact;
    operation: string;
    attempt: Option.Option<string>;
  };
  Issue: {
    code: LiveIssueCode;
    ending: Option.Option<CleanupOf>;
    slot: Option.Option<string>;
  };
  Incarnated: { actor: Who };
  Finished: { actor: Who };
  RuntimeDisposed: {};
  Published: {
    actor: Who;
    incarnation: string;
    why: Why;
    state: string;
    memory: Values;
    instances: ReadonlyArray<Shown>;
  };
  Emitted: { actor: Who; address: string; name: string; payload: Values };
  Heard: {
    actor: Who;
    address: string;
    name: string;
    payload: Values;
    handler: number;
    turn: number;
    commit: number;
  };
  PropsChanged: { actor: Who; props: Values };
  Reported: Reported;
  HoldForgotten: { actor: Who; operation: string; record: string };
  SlowWork: { work: "turn" | "capture"; input: Input["_tag"]; ms: number; budgetMs: number };
  // An operation's endings for one input failed `RuntimeDefaults.turnStorm` times in a row.
  TurnStorm: { actor: Who; operation: string; failures: number };
  // An actor's end stopped live work of its machine: told once per machine and kind.
  EndedWithWork: { actor: Who; work: "read" | "stream"; operation: string };
  DiscardedOnRelease: {
    actor: Who;
    store: Option.Option<string>;
    operation: string;
    count: number;
  };
  DeliveryDenied: { actor: Who; operation: string; event: string };
  StreamDown: {
    actor: Who;
    store: Option.Option<string>;
    operation: string;
    reason: string;
  };
  // A stream session's diagnostic flag, set once: it decides nothing.
  StreamFlagged: { flag: StreamFlag; operation: string; key: string };
  // An answer older than the record the store holds: dropped, its field not shown.
  Stale: { entity: string; key: string };
  // An answer at the version the store holds with a different value: the stored value stays.
  ContestedField: { entity: string; key: string; field: string };
  // A list answer out of its declared order: repaired as the server ranks it.
  HiddenOrder: { domain: string; entry: string; records: ReadonlyArray<string> };
  // A pushed delta with no version: dropped whole.
  VersionRequiredOnDelta: { entity: string; key: string };
  // A prediction that threw, or a field it predicted that its Schema refused.
  PredictionFault: { operation: string; attempt: string; field: Option.Option<string> };
  // A record an unknown write holds while its forced repair runs.
  RecordHeld: { entity: string; key: string; attempt: string };
  // A forced repair asked as many times as the Runtime allows without placing its record.
  RepairOverdue: { entity: string; key: string };
  // A guarded write that succeeded over a base the store knew was stale.
  GuardContradicted: { operation: string; attempt: string };
}>;

/**
 * Constructors and matchers for {@link Evidence}.
 */
export const Evidence = Data.taggedEnum<Evidence>();

/**
 * The one {@link Evidence} variant a tag names; a misspelt tag does not compile.
 */
export type EvidenceOf<T extends Evidence["_tag"]> = Extract<Evidence, { readonly _tag: T }>;

/**
 * The entity store's evidence as one line of text: the fields it names, in order.
 */
export const entityDetail = (
  evidence: EvidenceOf<
    | "Stale"
    | "ContestedField"
    | "HiddenOrder"
    | "VersionRequiredOnDelta"
    | "PredictionFault"
    | "RecordHeld"
    | "RepairOverdue"
    | "GuardContradicted"
  >,
) =>
  Object.entries(evidence)
    .filter(([k]) => k !== "_tag")
    .map(
      ([k, v]) => `${k}=${Option.isOption(v) ? String(Option.getOrElse(v, () => "")) : String(v)}`,
    )
    .join(" ");

import { Data, type Option } from "effect";
import type { Channel, IssueCode } from "./vocabulary.ts";
import type { ActorId } from "./world.ts";
import type { Values } from "./compiled.ts";
import type { Input } from "./input.ts";
import type { EndCause, Status } from "./instances.ts";
import type { PartCause } from "./walk-types.ts";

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
  | "StorageSilent";

/**
 * A diagnostic about the Runtime's records: one that cannot encode, one the boot did not read and
 * kept or reset (undecodable, or written by another definition), one it keeps unread by design (a
 * newer build's or an undeclared machine's), one of a machine no longer persisted, a part of one the boot dropped because the definition no longer reads it, a work
 * part it carries unread, a store that failed to load or has not answered its load yet, or a work
 * record no actor holds, reported at each boot.
 */
export type ReportCode =
  | "UnencodableValue"
  | "RecordUndecodable"
  | "RecordShapeChanged"
  | "RecordKept"
  | "RecordNotPersisted"
  | "FieldDropped"
  | "ObligationCarried"
  | "StorageFailure"
  | "StorageSilent"
  | "UnboundLane"
  | "InstanceReset";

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
 * Why a publication was made: an incarnation's start, an accepted turn, or any other change.
 */
export type Why = "Begin" | "Turn" | "Other";

/**
 * An actor as evidence names it.
 */
export type Who = ActorId;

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
  // A success write whose read key has no valid form, or whose callback threw: nothing applied.
  InvalidUpdate: { actor: Who; operation: string };
  SendTargetAbsent: { actor: Who; event: string; reason: SendDrop; sender: Option.Option<Who> };
  Denied: { actor: Who; event: string; reasons: ReadonlyArray<string> };
  Paused: {
    actor: Who;
    schedule: string;
    key: Option.Option<Values>;
    reasons: ReadonlyArray<string>;
    left: number;
  };
  Resumed: { actor: Who; schedule: string; key: Option.Option<Values>; dueAt: number };
  Lane: {
    kind: LaneFact;
    operation: string;
    attempt: Option.Option<string>;
  };
  Issue: {
    code: IssueCode;
    ending: Option.Option<{
      readonly operation: string;
      readonly attempt: Option.Option<string>;
      readonly actor: Who;
    }>;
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
  PropsChanged: { actor: Who; props: Values };
  Reported: Reported;
  HoldForgotten: { actor: Who; operation: string; record: string };
  SlowWork: { work: "turn" | "capture"; input: Input["_tag"]; ms: number; budgetMs: number };
}>;

/**
 * Constructors and matchers for {@link Evidence}.
 */
export const Evidence = Data.taggedEnum<Evidence>();

/**
 * The one {@link Evidence} variant a tag names; a misspelt tag does not compile.
 */
export type EvidenceOf<T extends Evidence["_tag"]> = Extract<Evidence, { readonly _tag: T }>;

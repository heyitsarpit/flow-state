import { Data, Option } from "effect";
import type { Values } from "./compiled.ts";
import { type Channel, Decline } from "./vocabulary.ts";
import { type CallId, type Head, type OwnedBy, Phase, sentBefore, type TicketId } from "./world.ts";

/**
 * What happens to a lane: a member, a turn's end, a store's or a call's answer, or the Runtime's
 * disposal.
 *
 * **Details**
 *
 * `CommitReject`, `CommitLatest`, `CommitSerialize` and `CommitCancel` are a commit under each
 * concurrency policy. `Answered` is a call's classified result, applied to its lane in the step the
 * call settles; from then on the ending is an owed row. `Leave` is a release on leave: the head is
 * released in the turn that ends its instance, whatever its phase.
 */
export type Cue = Data.TaggedEnum<{
  CommitReject: { input: Values; owner: OwnedBy };
  CommitLatest: { input: Values; owner: OwnedBy };
  CommitSerialize: { input: Values; owner: OwnedBy };
  CommitCancel: { input: Values; owner: OwnedBy };
  Retry: { owner: OwnedBy };
  Cancel: {};
  TurnEnded: {};
  Stored: {};
  Refused: {};
  // FLOW_STATE_ALLOW_UNKNOWN: a call's value is the contract's own, mapped when its row is heard.
  Answered: { channel: Channel; reason: string; value: unknown; outcome: boolean };
  DisposalStarts: {};
  BoundPassed: {};
  // An ended instance's release on leave of a head commanded before the turn that ended it.
  Leave: {};
  // Every record queue a waiting domain write joined has it first: it may be sent.
  RecordFree: {};
  // A ready domain write waits on a record behind this lane's held head, whose identity is
  // unbound: the hold yields (EntityStore Q7).
  Yield: {};
}>;

/**
 * Constructors and matchers for {@link Cue}.
 */
export const Cue = Data.taggedEnum<Cue>();

/**
 * Why a never-sent Attempt ends `NotSent`.
 */
export const NotSentWhy = Decline.pick([
  "Rejected",
  "Cancelled",
  "StorageFailure",
  "Disposed",
  "NoPersistence",
  "Unencodable",
  "Restored",
]);

/**
 * The decoded {@link NotSentWhy}.
 */
export type NotSentWhy = typeof NotSentWhy.Type;

/**
 * What a cell decides, as data; the step applies it.
 *
 * **Details**
 *
 * - `Mint`: a new head, `Unsent`, for the commit's input and owning activation.
 * - `Decline`: the commit ends `NotSent` and mints nothing.
 * - `Queue`: the commit waits behind the head; `latest` ends a commit already waiting Superseded
 *   (evidence) and keeps only this one.
 * - `Replace`: the head ends as evidence, `Superseded` or `Released`, with any queued commit, and
 *   the commit mints the new head.
 * - `Displace`: the head leaves the lane to await its call or ticket, interrupted when on the wire,
 *   its ending owed when a cancel was pending on it, else evidence; the commit mints the new head.
 * - `Become`: the head moves to a phase it already has the fields for.
 * - `Owe`: a retry owes the head's re-send.
 * - `Withdraw`: a cancel waits for the acknowledgement's storage.
 * - `EndUnsent`: the never-sent head ends `NotSent` and the next queued commit is promoted.
 * - `Release`: the head is let go, as evidence, its open rows closed, and the next queued commit
 *   is promoted.
 * - `Interrupt`: the call is interrupted; the head is `Cancelling`.
 * - `Flush`: the turn ended; the head is acknowledged or captured, or invoked when nothing persists.
 * - `Send`, `Resend`: the head is invoked, a re-send counting one more.
 * - `StepAside`: a released head on the wire leaves the lane to await its interrupted call, its
 *   ending recorded as evidence, and the oldest queued commit is promoted.
 * - `HoldRefused`: a refused capture holds the head and ends it unknown `StorageFailure`.
 * - `Yield`: an unbound held head leaves the lane, unknown `Abandoned` owed to the identity's next
 *   instance, and the oldest queued commit is promoted.
 * - `Answer`: the call's ending, as its Attempt delivers it, is owed; an unknown holds the head,
 *   any other ending promotes the next queued commit. A promoted commit mints a new head, and a
 *   lane with nothing queued drops. `interrupt` names a call the disposal bound interrupts.
 * - `Impossible`: a pair the table rules out, or leaves open; a defect in Flow.
 */
export type Move = Data.TaggedEnum<{
  Stay: {};
  Mint: { input: Values; owner: OwnedBy };
  Decline: { why: NotSentWhy };
  Queue: { input: Values; owner: OwnedBy; latest: boolean };
  Replace: { input: Values; owner: OwnedBy; ended: Replaced };
  Displace: { input: Values; owner: OwnedBy; owed: boolean };
  Become: { phase: Phase };
  Owe: { owner: OwnedBy };
  Withdraw: { ticket: TicketId };
  EndUnsent: { why: NotSentWhy };
  Release: {};
  Interrupt: { call: CallId };
  Flush: { purpose: "acknowledge" | "capture" };
  Send: {};
  Resend: {};
  HoldRefused: {};
  Yield: {};
  StepAside: {};
  Answer: {
    channel: Channel;
    reason: string;
    // FLOW_STATE_ALLOW_UNKNOWN: a call's value is the contract's own, mapped when its row is heard.
    value: unknown;
    outcome: boolean;
    interrupt: Option.Option<CallId>;
  };
  Impossible: {};
}>;

/**
 * Constructors and matchers for {@link Move}.
 */
export const Move = Data.taggedEnum<Move>();

/**
 * How a replaced head ends: `Superseded` by the newer commit, or `Released`, its open rows closed.
 */
export type Replaced = Data.TaggedEnum<{ Superseded: {}; Released: {} }>;

/**
 * Constructors and matchers for {@link Replaced}.
 */
export const Replaced = Data.taggedEnum<Replaced>();

/**
 * The move of a pair the table rules out or leaves open.
 */
export type Impossible = Data.TaggedEnum.Value<Move, "Impossible">;

type CueOf<C extends Cue["_tag"]> = Data.TaggedEnum.Value<Cue, C>;

/**
 * A head in one phase.
 */
type HeadAt<P extends Phase["_tag"]> = Head & {
  readonly phase: Data.TaggedEnum.Value<Phase, P>;
};

type Row<C extends Cue["_tag"]> = {
  readonly Idle: (cue: CueOf<C>) => Move;
} & {
  readonly [P in Phase["_tag"]]: (head: HeadAt<P>, cue: CueOf<C>) => Move;
};

/**
 * The write lane's table: one cell per cue and lane state, total by its type.
 */
export type Table = { readonly [C in Cue["_tag"]]: Row<C> };

// RETURN_TYPE: the open and ruled-out cells are typed Impossible, so a check can name them.
const impossible = (): Impossible => Move.Impossible();
const stay = () => Move.Stay();
const decline = Move.Decline({ why: "Rejected" });

const declineBeside = () => decline;
const release = () => Move.Release();
const stepAside = () => Move.StepAside();

type Commit = { readonly input: Values; readonly owner: OwnedBy };

const mint = (cue: Commit) => Move.Mint({ input: cue.input, owner: cue.owner });

const queueLatest = (_head: Head, cue: Commit) =>
  Move.Queue({ input: cue.input, owner: cue.owner, latest: true });

const queueSerial = (_head: Head, cue: Commit) =>
  Move.Queue({ input: cue.input, owner: cue.owner, latest: false });

const supersede = (_head: Head, cue: Commit) =>
  Move.Replace({ input: cue.input, owner: cue.owner, ended: Replaced.Superseded() });

const releaseFor = (_head: Head, cue: Commit) =>
  Move.Replace({ input: cue.input, owner: cue.owner, ended: Replaced.Released() });

const displace = (owed: boolean) => (_head: Head, cue: Commit) =>
  Move.Displace({ input: cue.input, owner: cue.owner, owed });

// How the head's Attempt delivers an ending: a definite failure after an earlier unknown send of
// the same Attempt is unknown StillUnknown.
const delivered = (head: Head, channel: Channel, reason: string, outcome: boolean) => {
  const still: Channel = "unknown";

  return channel === "failure" && sentBefore(head)
    ? { channel: still, reason: "StillUnknown", outcome: false }
    : { channel, reason, outcome };
};

// A call's result, classified by the phase it found: the definite answer beats the cancel, so a
// call a cancel interrupted ends unknown Cancelled, with no value, only when its Exit is the
// interruption; a definite failure after an earlier send is unknown StillUnknown.
const answered = (head: Head, cue: CueOf<"Answered">, cancelling: boolean) => {
  const cancelled = cancelling && cue.channel === "unknown" && cue.reason === "Interrupted";
  const asked: Channel = cancelled ? "unknown" : cue.channel;
  const reason = cancelled ? "Cancelled" : cue.reason;

  return Move.Answer({
    ...delivered(head, asked, reason, !cancelled && cue.outcome),
    value: cancelled ? undefined : cue.value,
    interrupt: Option.none(),
  });
};

const disposedOnWire = (head: HeadAt<"OnWire" | "Cancelling">) =>
  Move.Answer({
    channel: "unknown",
    reason: "Disposed",
    value: undefined,
    outcome: false,
    interrupt: Option.some(head.phase.call),
  });

/**
 * Whether a cue is a definite answer to a call a cancel interrupted: the answer beats the cancel,
 * which missed.
 */
export const beatsCancel = (phase: Phase, cue: Cue) =>
  Phase.$is("Cancelling")(phase) &&
  Cue.$is("Answered")(cue) &&
  (cue.channel === "success" || cue.channel === "failure");

/**
 * Every cell of the write lane, by cue and lane state. A Kept row's decline of a commit, or under
 * the cancel policy its letting go, comes before the table, which reads no row.
 */
export const table = {
  CommitReject: {
    Idle: mint,
    Acknowledging: declineBeside,
    Unsent: declineBeside,
    WaitRecord: declineBeside,
    Withdrawing: declineBeside,
    Recapturing: declineBeside,
    Resending: declineBeside,
    OnWire: declineBeside,
    Cancelling: declineBeside,
    Held: declineBeside,
  },
  CommitLatest: {
    Idle: mint,
    Acknowledging: supersede,
    Unsent: supersede,
    WaitRecord: supersede,
    Withdrawing: queueLatest,
    Recapturing: queueLatest,
    Resending: queueLatest,
    OnWire: queueLatest,
    Cancelling: queueLatest,
    Held: queueLatest,
  },
  CommitSerialize: {
    Idle: mint,
    Acknowledging: queueSerial,
    Unsent: queueSerial,
    WaitRecord: queueSerial,
    Withdrawing: queueSerial,
    Recapturing: queueSerial,
    Resending: queueSerial,
    OnWire: queueSerial,
    Cancelling: queueSerial,
    Held: queueSerial,
  },
  CommitCancel: {
    Idle: mint,
    Acknowledging: supersede,
    Unsent: supersede,
    WaitRecord: supersede,
    Withdrawing: displace(true),
    Recapturing: releaseFor,
    Resending: releaseFor,
    OnWire: displace(false),
    Cancelling: displace(true),
    Held: releaseFor,
  },
  Retry: {
    Idle: stay,
    Acknowledging: stay,
    Unsent: stay,
    WaitRecord: stay,
    Withdrawing: stay,
    Recapturing: stay,
    Resending: stay,
    OnWire: stay,
    Cancelling: stay,
    Held: (_head, cue) => Move.Owe({ owner: cue.owner }),
  },
  Cancel: {
    Idle: stay,
    Acknowledging: (head) => Move.Withdraw({ ticket: head.phase.ticket }),
    Unsent: () => Move.EndUnsent({ why: "Cancelled" }),
    WaitRecord: () => Move.EndUnsent({ why: "Cancelled" }),
    Withdrawing: stay,
    Recapturing: () => Move.Release(),
    Resending: () => Move.Release(),
    OnWire: (head) => Move.Interrupt({ call: head.phase.call }),
    Cancelling: stay,
    Held: () => Move.Release(),
  },
  TurnEnded: {
    Idle: stay,
    Acknowledging: stay,
    Unsent: () => Move.Flush({ purpose: "acknowledge" }),
    WaitRecord: stay,
    Withdrawing: stay,
    Recapturing: stay,
    Resending: () => Move.Flush({ purpose: "capture" }),
    OnWire: stay,
    Cancelling: stay,
    Held: stay,
  },
  Stored: {
    Idle: impossible,
    Acknowledging: () => Move.Send(),
    Unsent: impossible,
    WaitRecord: impossible,
    Withdrawing: () => Move.EndUnsent({ why: "Cancelled" }),
    Recapturing: () => Move.Resend(),
    Resending: impossible,
    OnWire: impossible,
    Cancelling: impossible,
    Held: impossible,
  },
  Refused: {
    Idle: impossible,
    Acknowledging: () => Move.EndUnsent({ why: "StorageFailure" }),
    Unsent: impossible,
    WaitRecord: impossible,
    Withdrawing: () => Move.EndUnsent({ why: "StorageFailure" }),
    Recapturing: () => Move.HoldRefused(),
    Resending: impossible,
    OnWire: impossible,
    Cancelling: impossible,
    Held: impossible,
  },
  Answered: {
    Idle: impossible,
    Acknowledging: impossible,
    Unsent: impossible,
    WaitRecord: impossible,
    Withdrawing: impossible,
    Recapturing: impossible,
    Resending: impossible,
    OnWire: (head, cue) => answered(head, cue, false),
    Cancelling: (head, cue) => answered(head, cue, true),
    Held: impossible,
  },
  DisposalStarts: {
    Idle: stay,
    Acknowledging: () => Move.EndUnsent({ why: "Disposed" }),
    Unsent: () => Move.EndUnsent({ why: "Disposed" }),
    WaitRecord: () => Move.EndUnsent({ why: "Disposed" }),
    Withdrawing: () => Move.EndUnsent({ why: "Disposed" }),
    Recapturing: () => Move.Become({ phase: Phase.Held() }),
    Resending: () => Move.Become({ phase: Phase.Held() }),
    OnWire: stay,
    Cancelling: stay,
    Held: stay,
  },
  BoundPassed: {
    Idle: stay,
    Acknowledging: stay,
    Unsent: stay,
    WaitRecord: stay,
    Withdrawing: stay,
    Recapturing: stay,
    Resending: stay,
    OnWire: disposedOnWire,
    Cancelling: disposedOnWire,
    Held: stay,
  },
  Leave: {
    Idle: stay,
    Acknowledging: release,
    Unsent: release,
    WaitRecord: release,
    Withdrawing: release,
    Recapturing: release,
    Resending: release,
    OnWire: stepAside,
    Cancelling: stepAside,
    Held: release,
  },
  Yield: {
    Idle: stay,
    Acknowledging: stay,
    Unsent: stay,
    WaitRecord: stay,
    Withdrawing: stay,
    Recapturing: stay,
    Resending: stay,
    OnWire: stay,
    Cancelling: stay,
    Held: () => Move.Yield(),
  },
  RecordFree: {
    Idle: stay,
    Acknowledging: stay,
    Unsent: stay,
    WaitRecord: () => Move.Flush({ purpose: "acknowledge" }),
    Withdrawing: stay,
    Recapturing: stay,
    Resending: () => Move.Flush({ purpose: "capture" }),
    OnWire: stay,
    Cancelling: stay,
    Held: stay,
  },
} as const satisfies Table;

/**
 * Where a lane stands: Idle, or its head with how many commits are queued behind it.
 */
export type LaneState = Data.TaggedEnum<{ Idle: {}; Head: { head: Head; queued: number } }>;

/**
 * Constructors and matchers for {@link LaneState}.
 */
export const LaneState = Data.taggedEnum<LaneState>();

const at = <C extends Cue["_tag"]>(row: Row<C>, state: LaneState, cue: CueOf<C>) =>
  LaneState.$match(state, {
    Idle: () => row.Idle(cue),
    Head: ({ head }) =>
      Phase.$match(head.phase, {
        Acknowledging: (phase) => row.Acknowledging({ ...head, phase }, cue),
        Unsent: (phase) => row.Unsent({ ...head, phase }, cue),
        WaitRecord: (phase) => row.WaitRecord({ ...head, phase }, cue),
        Withdrawing: (phase) => row.Withdrawing({ ...head, phase }, cue),
        Recapturing: (phase) => row.Recapturing({ ...head, phase }, cue),
        Resending: (phase) => row.Resending({ ...head, phase }, cue),
        OnWire: (phase) => row.OnWire({ ...head, phase }, cue),
        Cancelling: (phase) => row.Cancelling({ ...head, phase }, cue),
        Held: (phase) => row.Held({ ...head, phase }, cue),
      }),
  });

/**
 * The one total function from the table: the move a cue makes on a lane state.
 */
export const cell = (state: LaneState, cue: Cue) =>
  Cue.$match(cue, {
    CommitReject: (c) => at(table.CommitReject, state, c),
    CommitLatest: (c) => at(table.CommitLatest, state, c),
    CommitSerialize: (c) => at(table.CommitSerialize, state, c),
    CommitCancel: (c) => at(table.CommitCancel, state, c),
    Retry: (c) => at(table.Retry, state, c),
    Cancel: (c) => at(table.Cancel, state, c),
    TurnEnded: (c) => at(table.TurnEnded, state, c),
    Stored: (c) => at(table.Stored, state, c),
    Refused: (c) => at(table.Refused, state, c),
    Answered: (c) => at(table.Answered, state, c),
    DisposalStarts: (c) => at(table.DisposalStarts, state, c),
    BoundPassed: (c) => at(table.BoundPassed, state, c),
    Leave: (c) => at(table.Leave, state, c),
    RecordFree: (c) => at(table.RecordFree, state, c),
    Yield: (c) => at(table.Yield, state, c),
  });

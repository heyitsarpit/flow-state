import { Data, Option } from "effect";
import { beatsCancel, Cue, LaneState } from "./cells.ts";
import type { Values } from "./compiled.ts";
import {
  type Channel,
  Evidence,
  type LaneFact,
  type Member,
  type Part,
  type StepShown,
  type RecordedWhy,
  type Reported,
  type ScheduleAction,
  type SendDrop,
} from "./evidence.ts";
import type { LiveIssueCode } from "./vocabulary.ts";
import { type ActorId, Command, type Incarnation, Phase } from "./world.ts";
import type { CleanupOf, Why } from "./evidence.ts";
import { shownState } from "./shown.ts";
import type { Emit } from "./walk-types.ts";
import type { StreamFlag } from "./stream-world.ts";

// An owed row as its reports name it.
type RowRef = { readonly operation: string; readonly attempt: Option.Option<string> };

/**
 * An act whose reports it determines: a lane's cue with its states before and after and the
 * commands it gave, a replaced lookup, a silent store, an owed ending, a row's move or close, a
 * try heard, a turn's verdict, an incarnation's life, a defect, or the Runtime's end.
 */
export type Act = Data.TaggedEnum<{
  RowWaits: { row: RowRef };
  RowQueued: { row: RowRef };
  RowRecorded: { row: RowRef; why: RecordedWhy };
  Heard: { row: RowRef; event: string; actor: ActorId };
  Turned: {
    actor: ActorId;
    event: string;
    from: string;
    to: string;
    parts: ReadonlyArray<Part>;
    steps: ReadonlyArray<StepShown>;
    skipped: ReadonlyArray<string>;
    members: ReadonlyArray<Member>;
  };
  Repaired: { actor: ActorId; address: string; keys: ReadonlyArray<string> };
  Exited: { actor: ActorId; address: string; fragment: string; exit: string };
  Called: { actor: ActorId; address: string; fragment: string; callback: string };
  Unhandled: { actor: ActorId; event: string };
  SendTargetAbsent: {
    actor: ActorId;
    event: string;
    reason: SendDrop;
    sender: Option.Option<ActorId>;
  };
  Denied: { actor: ActorId; event: string; reasons: ReadonlyArray<string> };
  Schedule: {
    actor: ActorId;
    schedule: string;
    address: string;
    action: ScheduleAction;
    key: Option.Option<Values>;
    reasons: ReadonlyArray<string>;
    dueAt: Option.Option<number>;
    left: Option.Option<number>;
  };
  Refused: {
    code: LiveIssueCode;
    actor: ActorId;
    ending: Option.Option<RowRef>;
    slot: Option.Option<string>;
  };
  Started: { actor: ActorId };
  Published: {
    actor: ActorId;
    incarnation: Incarnation;
    why: Why;
    // The memory it shows, its slots' instances under their names.
    shown: Values;
    // The emits of the turn it shows, in walk order; none for any other change.
    emits: ReadonlyArray<Emit>;
  };
  Finished: { actor: ActorId };
  PropsChanged: { actor: ActorId; props: Values };
  Defect: {};
  RuntimeEnded: {};
  WriteFailed: {};
  CleanupFailed: { ending: Option.Option<CleanupOf> };
  HoldForgotten: { actor: ActorId; operation: string; record: string };
  TurnStorm: { actor: ActorId; operation: string; failures: number };
  EndedWithWork: { actor: ActorId; work: "read" | "stream"; operation: string };
  Lane: {
    actor: ActorId;
    operation: string;
    key: Option.Option<Values>;
    before: LaneState;
    cue: Cue;
    after: LaneState;
    commands: ReadonlyArray<Command>;
  };
  // A handle cancel whose Attempt heads no lane its key names: nothing changed.
  CancelMissed: { actor: ActorId; operation: string; attempt: Option.Option<string> };
  ReadReplaced: { operation: string };
  ReadReleased: { operation: string };
  ReleaseOverdue: {};
  DiscardedOnRelease: {
    actor: ActorId;
    store: Option.Option<string>;
    operation: string;
    count: number;
  };
  DeliveryDenied: { actor: ActorId; operation: string; event: string };
  StreamDown: {
    actor: ActorId;
    store: Option.Option<string>;
    operation: string;
    reason: string;
  };
  StreamFlagged: { flag: StreamFlag; operation: string; key: string };
  InvalidInput: { actor: ActorId; operation: string };
  RefetchDropped: { actor: ActorId; operation: string };
  InvalidUpdate: {
    actor: ActorId;
    store: Option.Option<string>;
    operation: string;
  };
  InvalidKey: {
    actor: ActorId;
    store: Option.Option<string>;
    operation: string;
    contract: string;
    field: string;
  };
  Reported: Reported;
  // What the entity store reports: each maps to its evidence of the same name.
  Stale: { entity: string; key: string };
  ContestedField: { entity: string; key: string; field: string };
  HiddenOrder: { domain: string; entry: string; records: ReadonlyArray<string> };
  VersionRequiredOnDelta: { entity: string; key: string };
  PredictionFault: { operation: string; attempt: string; field: Option.Option<string> };
  RecordHeld: { entity: string; key: string; attempt: string };
  RepairOverdue: { entity: string; key: string };
  GuardContradicted: { operation: string; attempt: string };
  Silent: { operation: string; attempt: string };
  Ended: {
    actor: ActorId;
    ending: {
      readonly operation: string;
      readonly attempt: Option.Option<string>;
      readonly channel: Channel;
      readonly reason: string;
    };
  };
}>;

/**
 * Constructors and matchers for {@link Act}.
 */
export const Act = Data.taggedEnum<Act>();

const headOf = (state: LaneState) =>
  LaneState.$match(state, {
    Idle: () => Option.none(),
    Head: ({ head }) => Option.some(head),
  });

// A displaced head (Withdrawing, OnWire, Cancelling) ends when its call or ticket answers; a cancel
// releases exactly the heads a commit would release.
const REPLACED = {
  Acknowledging: Option.some<LaneFact>("Superseded"),
  Unsent: Option.some<LaneFact>("Superseded"),
  WaitRecord: Option.some<LaneFact>("Superseded"),
  Withdrawing: Option.none<LaneFact>(),
  Recapturing: Option.some<LaneFact>("Released"),
  Resending: Option.some<LaneFact>("Released"),
  OnWire: Option.none<LaneFact>(),
  Cancelling: Option.none<LaneFact>(),
  Held: Option.some<LaneFact>("Released"),
} as const satisfies Record<Phase["_tag"], Option.Option<LaneFact>>;

// The cues that are a commit, under each concurrency policy.
const COMMITS = {
  CommitReject: true,
  CommitLatest: true,
  CommitSerialize: true,
  CommitCancel: true,
  Retry: false,
  Cancel: false,
  TurnEnded: false,
  Stored: false,
  Refused: false,
  Answered: false,
  DisposalStarts: false,
  BoundPassed: false,
  Leave: false,
  RecordFree: false,
  Yield: false,
} as const satisfies Record<Cue["_tag"], boolean>;

const queuedOf = (state: LaneState) =>
  LaneState.$match(state, { Idle: () => 0, Head: ({ queued }) => queued });

/**
 * The reports an act determines, derived from the act alone: Minted for a new head, Sent for
 * each invocation, the lane facts of a retry, cancel or refusal, and Ended for an ending.
 */
// RETURN_TYPE: every act gives a list of the one Evidence type, whichever case built it.
export const evidenceOf = (act: Act): ReadonlyArray<Evidence> =>
  Act.$match(act, {
    RowWaits: ({ row }) => [Evidence.Parked({ operation: row.operation, attempt: row.attempt })],
    RowQueued: ({ row }) => [Evidence.Unparked({ operation: row.operation, attempt: row.attempt })],
    RowRecorded: ({ row, why }) => [
      Evidence.Recorded({ operation: row.operation, attempt: row.attempt, why }),
    ],
    Heard: ({ row, event, actor }) => [
      Evidence.Delivered({ operation: row.operation, attempt: row.attempt, event, actor }),
    ],
    Turned: (turn) => [
      Evidence.Turn({
        actor: turn.actor,
        event: turn.event,
        from: turn.from,
        to: turn.to,
        parts: turn.parts,
        steps: turn.steps,
        skipped: turn.skipped,
        members: turn.members,
      }),
    ],
    Repaired: (repair) => [Evidence.ListRepair(repair)],
    Exited: (exited) => [Evidence.Exited(exited)],
    Called: (called) => [Evidence.Called(called)],
    Unhandled: ({ actor, event }) => [Evidence.Unhandled({ actor, event })],
    SendTargetAbsent: (absent) => [Evidence.SendTargetAbsent(absent)],
    Denied: ({ actor, event, reasons }) => [Evidence.Denied({ actor, event, reasons })],
    Schedule: (change) => [Evidence.Schedule(change)],
    Refused: ({ code, actor, ending, slot }) => [
      Evidence.Issue({
        code,
        ending: Option.map(ending, (e) => ({
          operation: e.operation,
          attempt: e.attempt,
          actor,
          store: Option.none(),
        })),
        slot,
      }),
    ],
    Started: ({ actor }) => [Evidence.Incarnated({ actor })],
    Published: ({ actor, incarnation, why, shown, emits }) => [
      Evidence.Published({
        actor,
        incarnation: incarnation.id,
        why,
        state: shownState(incarnation.state, incarnation.instances),
        memory: shown,
        instances: [...incarnation.instances.values()].map((i) => ({
          address: i.at,
          id: String(i.id),
          status: i.status,
        })),
      }),
      ...emits.map(({ address, name, payload }) =>
        Evidence.Emitted({ actor, address, name, payload }),
      ),
    ],
    Finished: ({ actor }) => [Evidence.Finished({ actor })],
    PropsChanged: (changed) => [Evidence.PropsChanged(changed)],
    Defect: () => [Evidence.Issue({ code: "Defect", ending: Option.none(), slot: Option.none() })],
    RuntimeEnded: () => [Evidence.RuntimeDisposed()],
    WriteFailed: () => [
      Evidence.Issue({ code: "StorageFailure", ending: Option.none(), slot: Option.none() }),
    ],
    CleanupFailed: ({ ending }) => [
      Evidence.Issue({ code: "CleanupFailed", ending, slot: Option.none() }),
    ],
    HoldForgotten: (forgotten) => [Evidence.HoldForgotten(forgotten)],
    TurnStorm: (storm) => [Evidence.TurnStorm(storm)],
    EndedWithWork: (ended) => [Evidence.EndedWithWork(ended)],
    Reported: (report) => [Evidence.Reported(report)],
    Stale: (e) => [Evidence.Stale(e)],
    ContestedField: (e) => [Evidence.ContestedField(e)],
    HiddenOrder: (e) => [Evidence.HiddenOrder(e)],
    VersionRequiredOnDelta: (e) => [Evidence.VersionRequiredOnDelta(e)],
    PredictionFault: (e) => [Evidence.PredictionFault(e)],
    RecordHeld: (e) => [Evidence.RecordHeld(e)],
    RepairOverdue: (e) => [Evidence.RepairOverdue(e)],
    GuardContradicted: (e) => [Evidence.GuardContradicted(e)],
    CancelMissed: ({ operation, attempt }) => [
      Evidence.Lane({ kind: "CancelMissed", operation, attempt }),
    ],
    ReadReplaced: ({ operation }) => [
      Evidence.Lane({ kind: "Superseded", operation, attempt: Option.none() }),
    ],
    ReadReleased: ({ operation }) => [
      Evidence.Lane({ kind: "Released", operation, attempt: Option.none() }),
    ],
    ReleaseOverdue: () => [
      Evidence.Issue({ code: "ReleaseOverdue", ending: Option.none(), slot: Option.none() }),
    ],
    DiscardedOnRelease: (discarded) => [Evidence.DiscardedOnRelease(discarded)],
    DeliveryDenied: (denied) => [Evidence.DeliveryDenied(denied)],
    StreamDown: (down) => [Evidence.StreamDown(down)],
    StreamFlagged: (flagged) => [Evidence.StreamFlagged(flagged)],
    InvalidInput: ({ actor, operation }) => [Evidence.InvalidInput({ actor, operation })],
    RefetchDropped: ({ actor, operation }) => [Evidence.RefetchDropped({ actor, operation })],
    InvalidUpdate: ({ actor, store, operation }) => [
      Evidence.InvalidUpdate({ actor, store, operation }),
    ],
    InvalidKey: (invalid) => [Evidence.InvalidKey(invalid)],
    Silent: ({ operation, attempt }) => [
      Evidence.Lane({ kind: "StorageSilent", operation, attempt: Option.some(attempt) }),
    ],
    Ended: ({ actor, ending }) => [
      Evidence.Ended({
        operation: ending.operation,
        attempt: ending.attempt,
        channel: ending.channel,
        reason: ending.reason,
        actor,
      }),
    ],
    Lane: ({ actor, operation, key, before, cue, after, commands }) => {
      const was = headOf(before);
      const attempt = Option.map(was, (h) => h.id);

      const now = headOf(after);
      const replaced = Option.isSome(was) && !Option.exists(now, (h) => h.id === was.value.id);

      const minted = Option.toArray(now).flatMap((h) =>
        Option.exists(was, (w) => w.id === h.id)
          ? []
          : Option.toArray(key).map((k) =>
              Evidence.Minted({ operation, attempt: h.id, actor, key: k }),
            ),
      );

      const commit = COMMITS[cue._tag];

      const ended =
        commit && replaced
          ? Option.toArray(was).flatMap((h) => {
              return Option.toArray(
                Option.map(REPLACED[h.phase._tag], (kind) =>
                  Evidence.Lane({ kind, operation, attempt }),
                ),
              );
            })
          : [];

      // Queued commits a commit dropped, with no Attempt: latest keeps only the newest.
      const droppedCount =
        commit && (replaced || Cue.$is("CommitLatest")(cue)) ? queuedOf(before) : 0;

      const dropped = Array.from({ length: droppedCount }, () =>
        Evidence.Lane({ kind: "Superseded", operation, attempt: Option.none() }),
      );

      const sent = commands.flatMap((c) =>
        Command.$is("Invoke")(c) ? [Evidence.Sent({ operation, attempt: c.attempt.id })] : [],
      );

      // What a retry, a cancel or a refused write tells beyond the lane's move.
      const none = () => [];

      const told = Cue.$match(cue, {
        Retry: () =>
          Option.match(was, {
            onNone: () => [
              Evidence.Lane({ kind: "NothingToResend", operation, attempt: Option.none() }),
            ],
            onSome: (h) =>
              Phase.$is("Held")(h.phase)
                ? []
                : [Evidence.Lane({ kind: "InFlight", operation, attempt })],
          }),
        Cancel: () =>
          Option.exists(was, (h) => Option.contains(REPLACED[h.phase._tag], "Released"))
            ? [Evidence.Lane({ kind: "Released", operation, attempt })]
            : [],
        Refused: () => [Evidence.Lane({ kind: "StorageFailure", operation, attempt })],
        Leave: () => [Evidence.Lane({ kind: "Released", operation, attempt })],
        CommitReject: none,
        CommitLatest: none,
        CommitSerialize: none,
        CommitCancel: none,
        TurnEnded: none,
        Stored: none,
        Answered: (answered) =>
          Option.exists(was, (h) => beatsCancel(h.phase, answered))
            ? [Evidence.Lane({ kind: "CancelMissed", operation, attempt })]
            : [],
        DisposalStarts: none,
        BoundPassed: none,
        RecordFree: none,
        Yield: none,
      });

      return [...ended, ...dropped, ...minted, ...told, ...sent];
    },
  });

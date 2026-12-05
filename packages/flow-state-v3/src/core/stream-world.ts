import { Brand, Data, type Deferred, Option } from "effect";
import type { Series, Values } from "./compiled.ts";
import type { AddressKey } from "./instances.ts";
import type { ActorId, CallId, IncarnationId, OwnedBy } from "./world.ts";

/**
 * A reactive stream session's id, minted once per opened session.
 */
export type StreamSessionId = string & Brand.Brand<"flow-state/StreamSessionId">;

/**
 * Canonical lookup key for a stream session: target, operation and key text.
 */
export type StreamSessionKey = string;

/**
 * Opaque demand-pull acknowledgement gate held by the host pull loop and released by
 * {@link Command.AckStreamPull} after slice publication.
 */
export type StreamAck = Deferred.Deferred<void>;

/**
 * Decoded chunk or signal inside an `Input.StreamBatch` delivered from host `Stream.toPull`.
 */
export type StreamBatchItem = Data.TaggedEnum<{
  // FLOW_STATE_ALLOW_UNKNOWN: decoded item matching the contract's output Schema.
  Data: { value: unknown };
  Signal: {
    kind: "Live" | "Ping" | "Down";
    // FLOW_STATE_ALLOW_UNKNOWN: decoded position field matching the contract's position Schema.
    head: Option.Option<unknown>;
    // FLOW_STATE_ALLOW_UNKNOWN: decoded position field matching the contract's position Schema.
    restartAt: Option.Option<unknown>;
    proof: Option.Option<string>;
    reason: Option.Option<string>;
  };
}>;

/**
 * Constructors and matchers for {@link StreamBatchItem}.
 */
export const StreamBatchItem = Data.taggedEnum<StreamBatchItem>();

/**
 * Typed failure payload carried on a flapped stream session (`Silent` vs `Flapping`).
 */
export type StreamFlapCause = Data.TaggedEnum<{ Closed: {}; Silent: {}; Flapping: {} }>;

/**
 * Constructors and matchers for {@link StreamFlapCause}.
 */
export const StreamFlapCause = Data.taggedEnum<StreamFlapCause>();

/**
 * Persisted bookmark state for one `(operation, keyText)` stream slice.
 */
export type BookmarkLeaf = {
  // FLOW_STATE_ALLOW_UNKNOWN: decoded position cursor typed by contract position Schema.
  readonly at: Option.Option<unknown>;
  readonly filled: boolean;
  // FLOW_STATE_ALLOW_UNKNOWN: decoded last value typed by contract output Schema.
  readonly last: Option.Option<{ readonly value: unknown; readonly at: number }>;
  readonly resetPending: boolean;
  readonly dropAt: Option.Option<number>;
  readonly heard: boolean;
};

/**
 * Empty bookmark leaf with no position, filled flag, last value, reset marker, drop, or heard bit.
 */
export const EMPTY_BOOKMARK: BookmarkLeaf = {
  at: Option.none(),
  filled: false,
  last: Option.none(),
  resetPending: false,
  dropAt: Option.none(),
  heard: false,
};

/**
 * Per-slice bookmark map keyed by `[operation][keyText]`.
 */
export type BookmarkMap = ReadonlyMap<string, ReadonlyMap<string, BookmarkLeaf>>;

/**
 * Where a stream session delivers: an actor slice (root or live fragment instance) or an Entity
 * Store listener without an actor or persisted bookmark.
 */
export type StreamTarget = Data.TaggedEnum<{
  ActorHolder: { actor: ActorId; subject: Option.Option<AddressKey>; operation: string };
  StoreListen: { listenerId: string; scopeKey: string };
}>;

/**
 * Constructors and matchers for {@link StreamTarget}.
 */
export const StreamTarget = Data.taggedEnum<StreamTarget>();

/**
 * Why a `Waiting` stream session will open once its prior releasing calls settle.
 */
export type ReopenReason = "Initial" | "Reconnect" | "Restored" | "Refetch" | "PageResume";

/**
 * Why a stream session entered `Reconnecting`.
 */
export type ReconnectCause = "Error" | "Down" | "Silent";

/**
 * Live event item buffered while a positioned stream repairs through `catchUp`.
 */
export type BufferedItem = {
  // FLOW_STATE_ALLOW_UNKNOWN: decoded item matching the contract's output Schema.
  readonly value: unknown;
  // FLOW_STATE_ALLOW_UNKNOWN: extracted position matching the contract's position Schema.
  readonly pos: Option.Option<unknown>;
};

/**
 * A repairing session's catch-up: one running call, a restart waiting for the call it replaced
 * to release (I2), or none while the page a call returned is being applied.
 */
export type CatchUp = Data.TaggedEnum<{
  Running: { call: CallId };
  Restarting: { releasing: CallId };
  Idle: {};
}>;

/**
 * Constructors and matchers for {@link CatchUp}.
 */
export const CatchUp = Data.taggedEnum<CatchUp>();

/**
 * The catch-up call a slot has in flight: a running one, none while a restart waits.
 */
export const runningCatchUp = (catchUp: CatchUp) =>
  CatchUp.$match(catchUp, {
    Running: ({ call }) => Option.some(call),
    Restarting: () => Option.none<CallId>(),
    Idle: () => Option.none<CallId>(),
  });

/**
 * Current lifecycle phase of a {@link StreamSession}.
 */
export type StreamPhase = Data.TaggedEnum<{
  Waiting: { releasingCalls: ReadonlySet<CallId>; reopenReason: ReopenReason };
  Connecting: { call: CallId; awaitingSignal: boolean };
  Live: { call: CallId; proof: Option.Option<string> };
  Repairing: {
    call: CallId;
    catchUp: CatchUp;
    nextCursor: Option.Option<string>;
    // FLOW_STATE_ALLOW_UNKNOWN: catch-up cursor position typed by contract position Schema.
    through: Option.Option<unknown>;
    // FLOW_STATE_ALLOW_UNKNOWN: server head position typed by contract position Schema.
    targetHead: Option.Option<unknown>;
    buffered: ReadonlyArray<BufferedItem>;
    overflowed: boolean;
  };
  Reconnecting: { dueAt: Option.Option<number> };
  Flapping: { cause: StreamFlapCause };
  Down: {
    // FLOW_STATE_ALLOW_UNKNOWN: terminal error payload matching the contract's failure outcomes.
    cause: unknown;
  };
}>;

/**
 * Constructors and matchers for {@link StreamPhase}.
 */
export const StreamPhase = Data.taggedEnum<StreamPhase>();

/**
 * One active or parked reactive stream session owned by `core/streams.ts`.
 */
export type StreamSession = {
  readonly id: StreamSessionId;
  readonly keyTextKey: StreamSessionKey;
  readonly target: StreamTarget;
  readonly operation: string;
  readonly contract: string;
  readonly key: Values;
  readonly keyText: string;
  readonly input: Values;
  readonly generation: number;
  readonly phase: StreamPhase;
  readonly idleDueAt: Option.Option<number>;
  readonly idleGraceApplied: boolean;
  readonly reconnectAttempt: number;
  readonly reconnectSeries: Option.Option<Series>;
  readonly reconnectCause: Option.Option<ReconnectCause>;
  readonly restoredRetryUsed: boolean;
  readonly drop: Option.Option<{ readonly at: number }>;
  // FLOW_STATE_ALLOW_UNKNOWN: last terminal or flapping error value exposed on StreamRow.
  readonly failure: Option.Option<unknown>;
  // FLOW_STATE_ALLOW_UNKNOWN: latest live item value held for "latest" stream snapshots.
  readonly latestValue: Option.Option<{ readonly value: unknown; readonly at: number }>;
  // FLOW_STATE_ALLOW_UNKNOWN: cached latest value when snapshot exposes it separately.
  readonly currentValue: Option.Option<unknown>;
  // The diagnostic flags set on the session, each once, in the order they were set; they decide
  // nothing.
  readonly flags: ReadonlyArray<StreamFlag>;
  // Whether the open connection has pinged since it connected, for `IdleWithoutPing`.
  readonly pinged: boolean;
  // What its live deliveries did to its operation's `fills` field, for `FillsUntouched`.
  readonly fills: FillsSeen;
};

/**
 * What a session's live deliveries did to its operation's `fills` field: none delivered yet,
 * delivered and never changed it, or changed it at least once.
 */
export type FillsSeen = "Unheard" | "Untouched" | "Touched";

/**
 * A stream session's diagnostic flag: a fact about its feed, set once and kept for its life.
 */
export type StreamFlag =
  | "ValuesWhileDown"
  | "RegistrationChurn"
  | "ProofWithoutPosition"
  | "PingsWithoutLive"
  | "IdleWithoutPing"
  | "FillsUntouched";

/**
 * One active holder of a placed stream subscription.
 */
export type StreamHolder = {
  readonly life: IncarnationId;
  readonly actor: ActorId;
  readonly subject: Option.Option<AddressKey>;
  readonly operation: string;
  readonly holderKey: Option.Option<string>;
  readonly owner: OwnedBy;
  readonly keyText: string;
  readonly input: Values;
};

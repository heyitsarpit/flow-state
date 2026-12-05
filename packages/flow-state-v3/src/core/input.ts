import { type Cause, Data, type Option } from "effect";
import type { Compiled, Operation, Values } from "./compiled.ts";
import type { CleanupOf } from "./evidence.ts";
import type { ReportCode } from "./catalog.ts";
import type { ActorId, CallId, Marks, Ticket, TicketId, Use, Wiring } from "./world.ts";
import type { StreamAck, StreamBatchItem, StreamSessionId, StreamTarget } from "./stream-world.ts";

/**
 * How a call ended, as the host classifies its fiber's Exit.
 */
export type CallResult = Data.TaggedEnum<{
  // FLOW_STATE_ALLOW_UNKNOWN: a call's value and error are the contract's own, mapped at admission.
  Success: { value: unknown };
  // FLOW_STATE_ALLOW_UNKNOWN: a call's value and error are the contract's own, mapped at admission.
  Failure: { reason: string; error: unknown };
  // FLOW_STATE_ALLOW_UNKNOWN: a call's value and error are the contract's own, mapped at admission.
  Unknown: { reason: string; error: unknown };
  Defect: { cause: Cause.Cause<unknown> };
  Interrupted: {};
}>;

/**
 * Constructors and matchers for {@link CallResult}.
 */
export const CallResult = Data.taggedEnum<CallResult>();

/**
 * What an ensure may start: `create` starts a fresh incarnation when the identity has none and no
 * record; `wake` starts one only from a saved record.
 */
export type Start = "create" | "wake";

/**
 * What a boot found in its store: every record text of the scope, a load the store refused, or
 * nothing at all, since another open of the app holds the scope's lock and this one is `Second`.
 */
export type Stored = Data.TaggedEnum<{
  Loaded: { records: ReadonlyMap<string, string> };
  Refused: {};
  Second: {};
}>;

/**
 * Constructors and matchers for {@link Stored}.
 */
export const Stored = Data.taggedEnum<Stored>();

/**
 * A diagnostic a payload owes the client: a code the catalog marks as reported, the record it
 * names, and why.
 */
export type HydrationReport = {
  readonly code: ReportCode;
  readonly record: Option.Option<string>;
  readonly reason: string;
};

/**
 * A resource entry's piece: its data as canonical text and its age at capture, in milliseconds.
 */
export type EntryPiece = { readonly text: string; readonly age: number };

/**
 * One payload as the host's gate passed it: applied by the merge table, with the id it is known
 * by and the instant its server captured it; or refused, with the one report the refusal makes.
 */
export type Hydrating = Data.TaggedEnum<{
  Apply: {
    id: string;
    capturedAt: number;
    actors: ReadonlyMap<string, string>;
    entries: ReadonlyMap<string, EntryPiece>;
    reports: ReadonlyArray<HydrationReport>;
  };
  Refuse: { report: HydrationReport };
}>;

/**
 * Constructors and matchers for {@link Hydrating}.
 */
export const Hydrating = Data.taggedEnum<Hydrating>();

/**
 * One input to the core: a public call, a step of the bootstrap, a host answer or a timer.
 */
export type Input = Data.TaggedEnum<{
  Start: {};
  // The store's record texts, decoded by the core once, or why the boot has none; the machine
  // ids of the app's lazy entries no eager wiring holds, whose records wait dormant; and the
  // payloads hydrated before ready, merged once the store is admitted.
  Boot: { stored: Stored; inactive: ReadonlySet<string>; hydrations: ReadonlyArray<Hydrating> };
  BootFailed: {};
  // The boot's load is still unanswered at the storage silence default.
  LoadSilent: {};
  // A holding call's closure of lazy machines, checked and bound by the host: each is added to the
  // catalog, then its dormant records are judged and installed beside the World's own.
  // `refused`: the staged hydrated pieces the host's sensitive and decode checks refuse once the
  // closure's Schemas are loaded, by record key with why.
  Adopt: {
    machines: ReadonlyArray<Compiled>;
    inactive: ReadonlySet<string>;
    refused: ReadonlyMap<string, string>;
  };
  // A payload hydrated after ready: one step of the merge table.
  Hydrate: { hydration: Hydrating; inactive: ReadonlySet<string> };
  Ensure: {
    actor: ActorId;
    use: Option.Option<Use>;
    start: Start;
    wiring: Option.Option<Wiring>;
  };
  // A local actor's props: each given prop decoded by the host, the rest from their defaults.
  Create: { actor: ActorId; input: Values; props: Values; use: Use };
  // A local actor's props patch, decoded by the host; an `undefined` field returns to its default.
  Props: { actor: ActorId; patch: Values };
  ProviderAcquire: {};
  ProviderRelease: { graceMs: number };
  Serve: {};
  Release: { actor: ActorId; use: Use };
  // A hydrate boundary's mount takes one hydrate use on each unclaimed actor its payload inserted;
  // its unmount gives back the ones it still holds.
  Hold: { payload: string };
  Unhold: { payload: string };
  Send: { actor: ActorId; tag: string; payload: Values };
  Settled: { call: CallId; result: CallResult };
  // A commit on the wire reported how far it got, with `progress(p)`.
  // FLOW_STATE_ALLOW_UNKNOWN: a progress value has the type its contract's progress Schema decodes.
  Progress: { call: CallId; value: unknown };
  // The host's wake came: the alarms due by now are taken.
  Tick: {};
  Stored: { ticket: TicketId };
  Refused: { ticket: TicketId };
  // The edge issues a batch: the tickets it carries, and the marks of a refused batch to write again.
  Capture: { tickets: ReadonlyArray<Ticket>; again: Marks };
  // The store refused the edge for good (closed or fenced): nothing is written again.
  StoreLost: {};
  DisposeRuntime: {};
  DisposeActor: { actor: ActorId };
  Forget: { actor: ActorId };
  // A host's Effect run with the app's services; the core admits it and changes nothing.
  Run: {};
  // The host judged one failed cleanup of a task it ended, as it found it.
  CleanupFailed: { ending: Option.Option<CleanupOf> };
  // Reactive stream batch of decoded data items and/or lifecycle signals paired with pull ack.
  StreamBatch: {
    session: StreamSessionId;
    generation: number;
    call: CallId;
    items: ReadonlyArray<StreamBatchItem>;
    ack: StreamAck;
  };
  // A stream's pull ended on its own, told before its cleanup runs, so the call releases meanwhile.
  StreamEnded: {
    session: StreamSessionId;
    generation: number;
    call: CallId;
    result: CallResult;
  };
  // Opens an Entity Store listener stream session using StoreListen target (no ActorId/bookmark).
  OpenStoreListen: {
    target: Extract<StreamTarget, { readonly _tag: "StoreListen" }>;
    compiled: Extract<Operation, { readonly _tag: "Stream" }>;
    input: Values;
  };
  // Stops an active Entity Store listener stream session cleanly.
  CloseStoreListen: { listenerId: string };
  // Host network restored signal reopening eligible Flapping sessions at most once per episode.
  ConnectionRestored: {};
  // Browser bfcache pageshow restore: reconnects pagehide-interrupted active stream sessions.
  PageResumed: { calls: ReadonlyArray<CallId> };
}>;

/**
 * Constructors and matchers for {@link Input}.
 */
export const Input = Data.taggedEnum<Input>();

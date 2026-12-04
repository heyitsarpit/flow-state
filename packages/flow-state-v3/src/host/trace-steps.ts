import { Data, Option, Predicate, type Duration } from "effect";
import type { StorageReason } from "../core/catalog.ts";
import type { Values } from "../core/compiled.ts";
import type { ActorId, Wiring } from "../core/world.ts";
import type { Envelope } from "../definition.ts";
import { builder } from "../entry.ts";
import type { AnyServer, TabOpen } from "./fake-world.ts";
import type { MutationKind } from "./mutation-kinds.ts";

/**
 * Where a wire word acts on a call: before the server's handler runs, or after it, on its answer.
 */
export type At = "request" | "response";

// A tab's identity: two values of one name are two tabs, which a run refuses.
class TabValue {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  toString() {
    return this.name;
  }
}

/**
 * A page of a Story, declared by its name: `const second = Tab("second")`. The root chain runs in
 * the default tab, `main`, which no declaration names.
 */
export type Tab = TabValue;

/**
 * Declares a tab of a Story by its name.
 *
 * **When to use**
 *
 * Once per extra page a Story opens, as a constant beside the Story: `openTab(second, build)`
 * opens it, `inTab(second, build)` acts on it again, and the page words take it.
 *
 * **Gotchas**
 *
 * - Two Tab values of one name in one Story, or a declared `Tab("main")`, are the script fault
 *   `DuplicateTab`: a tab is its value, and the root chain already is `main`.
 */
export const Tab = builder("Tab", (name: string) => new TabValue(name));

/**
 * Whether a value is a tab, made by `Tab(name)`.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a page word's first argument is a tab or its options.
// RETURN_TYPE: a type guard narrows the argument to a tab.
export const isTab = (value: unknown): value is Tab => value instanceof TabValue;

/**
 * The default tab every Story's root chain runs in.
 */
export const DEFAULT_TAB: Tab = new TabValue("main");

/**
 * What a dying open's held store batches become: `abort` leaves the records as before them, as
 * Safari does; `land` applies them in issue order, as Chrome does. The dead page hears neither.
 */
export type Inflight = "abort" | "land";

/**
 * A storage word: what the run's store does to its next batch (`hold`, `refuse`), to its oldest
 * held batch (`release`, `refuseHeld`), to the next load (`refuseLoad`), or to every live
 * connection (`close`, and `wipe`, which also removes every record).
 */
export type StorageWord =
  | "hold"
  | "refuse"
  | "release"
  | "refuseHeld"
  | "refuseLoad"
  | "close"
  | "wipe";

/**
 * How a fake call's cleanup ends when the call is interrupted: it dies with a defect, or fails
 * with a typed error.
 */
export type Cleanup = "dies" | "fails";

/**
 * One word a `world` step applies, as data: a fake control, a wire word on an endpoint, how an
 * endpoint's next held call cleans up, or a storage word. Made by a server's controls and
 * endpoints and by `Fake.storage`, never by hand.
 */
export type WorldWord = Data.TaggedEnum<{
  control: { server: AnyServer; control: string; input: Values };
  wire: {
    server: AnyServer;
    endpoint: string;
    word: "hold" | "release" | "lose" | "drop" | "never" | "duplicate" | "refuse" | "close";
    at: At;
    times: number;
  };
  late: { server: AnyServer; endpoint: string; after: Duration.Input };
  cleanup: { server: AnyServer; endpoint: string; outcome: Cleanup };
  storage: { word: StorageWord; reason: StorageReason };
  stored: { key: string; text: string };
  mutated: { kind: MutationKind };
  network: { word: "offline" | "online" };
  lockLost: { tab: Tab };
  locksAbsent: {};
}>;

/**
 * A server's control word: what a fake server's control returns, and what a sample's failures and
 * controls take.
 */
export type ControlWord = Data.TaggedEnum.Value<WorldWord, "control">;

/**
 * One deterministic fake stream control or delivery word created by `Fake.stream(...)`.
 */
export type StreamWord = Data.TaggedEnum<{
  streamEmit: { streamId: string; keyText: string; summary: string };
  streamLive: { streamId: string; keyText: string; summary: string };
  streamPing: { streamId: string; keyText: string };
  streamDown: { streamId: string; keyText: string; summary: string };
  streamFail: { streamId: string; keyText: string; summary: string };
  streamClose: { streamId: string; keyText: string };
  streamCatchUpPage: { streamId: string; keyText: string; summary: string };
  streamIgnoreAbort: { streamId: string; keyText: string };
}>;

/**
 * Constructors and matchers for {@link StreamWord}.
 */
export const StreamWord = Data.taggedEnum<StreamWord>();

const STREAM_WORD_TAGS = {
  streamEmit: true,
  streamLive: true,
  streamPing: true,
  streamDown: true,
  streamFail: true,
  streamClose: true,
  streamCatchUpPage: true,
  streamIgnoreAbort: true,
} satisfies Record<StreamWord["_tag"], true>;

/**
 * Whether a world word is a deterministic stream word created by `Fake.stream`.
 */
// RETURN_TYPE: type guard narrows WorldWord | StreamWord cleanly.
export const isStreamWord = (word: WorldWord | StreamWord): word is StreamWord =>
  word._tag in STREAM_WORD_TAGS;

/**
 * Constructors and matchers for {@link WorldWord}.
 */
export const WorldWord = Data.taggedEnum<WorldWord>();

/**
 * One step of a Story, as data, tagged with its step word's name. A chained Story's `steps` is an
 * array of these, and a run takes one back.
 */
export type Step = Data.TaggedEnum<{
  ensure: { actor: ActorId; context: Wiring };
  create: { machine: string; input: Values; props: Values; remade: boolean };
  props: { actor: ActorId; patch: Values };
  detach: { actor: ActorId };
  send: { actor: ActorId; event: Envelope };
  dispose: { actor: ActorId; how: "dispose" | "forget" };
  disposeRuntime: { forget: boolean };
  world: { words: ReadonlyArray<WorldWord | StreamWord> };
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a background window: absent unless the Story writes it
  advance: { duration: Duration.Input; suspended?: true };
  advanceTo: { to: number };
  advanceNext: { next: DeadlineMatch };
  together: { steps: ReadonlyArray<Step> };
  setContext: { actor: ActorId; context: Values };
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a dishonest death word: absent unless the Story writes it
  reload: { tab: Tab; reattach: boolean; inflight: Inflight; hide: boolean; lostAcked?: number };
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a dishonest death word: absent unless the Story writes it
  closeTab: { tab: Tab; inflight: Inflight; hide: boolean; lostAcked?: number };
  openTab: { tab: Tab; steps: ReadonlyArray<Step> };
  inTab: { tab: Tab; steps: ReadonlyArray<Step> };
  hide: { tab: Tab; persisted: boolean };
  show: { tab: Tab; persisted: boolean };
  freeze: { tab: Tab };
  resume: { tab: Tab };
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a checkpoint at a settlement: absent for a plain checkpoint
  checkpoint: { name: string; settled?: SettledOperation };
  dehydrate: { label: string; within: Duration.Input };
  hydrate: { from: HydrateFrom };
  emits: {
    actor: ActorId;
    emits: ReadonlyArray<{
      readonly name: string;
      readonly payload: Values;
      readonly address: string;
    }>;
  };
  render: { component: string; transition: boolean };
}>;

/**
 * Where a hydrate step's payload comes from: given as a value, one the run already holds under a
 * label, or the label a source Story dehydrates, the source run once in this run's world and clock.
 */
export type HydrateFrom = Data.TaggedEnum<{
  // FLOW_STATE_ALLOW_UNKNOWN: a given payload is checked by the Runtime's gate before it is trusted.
  Given: { payload: unknown };
  Held: { label: string };
  Source: { id: string; steps: ReadonlyArray<Step>; label: string };
}>;

/**
 * Constructors and matchers for {@link HydrateFrom}.
 */
export const HydrateFrom = Data.taggedEnum<HydrateFrom>();

/**
 * What `advance({ next })` matches, as data: each field narrows the match, none matches every
 * running deadline of the default tab.
 */
export type DeadlineMatch = {
  readonly actor: Option.Option<ActorId>;
  readonly schedule: Option.Option<string>;
  readonly timer: Option.Option<string>;
  readonly tab: Option.Option<Tab>;
};

/**
 * A write operation a checkpoint names by its settlement: its machine and its name.
 */
export type SettledOperation = { readonly machine: string; readonly operation: string };

/**
 * Constructors and matchers for every {@link Step}, actor steps included: Flow's own tooling builds
 * steps from refs its app already checked.
 */
export const StepData = Data.taggedEnum<Step>();

/**
 * How a Story's `hide` or `show` reaches the page: `persisted`, named after
 * `PageTransitionEvent.persisted`, says the page enters or leaves the back-forward cache.
 *
 * **When to use**
 *
 * To drive what a bfcache navigation does: `hide({ persisted: true })` fires the hidden listeners
 * and then pagehide, which interrupts the calls on the wire; `show({ persisted: true })` fires
 * pageshow, which resumes what pagehide parked.
 *
 * **Details**
 *
 * A plain `hide()` or `show()` changes visibility only: no pagehide or pageshow is heard.
 *
 * @example
 * ```ts
 * story.hide({ persisted: true }).show({ persisted: true })
 * ```
 */
export type PageTransition = { readonly persisted: boolean };

/**
 * Whether a page transition a Story word was handed is persisted: only `persisted: true` is.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a transition as a caller handed it, read before it is trusted.
export const persistedOf = (transition: unknown) =>
  Predicate.hasProperty(transition, "persisted") && transition.persisted === true;

export type { TabOpen };

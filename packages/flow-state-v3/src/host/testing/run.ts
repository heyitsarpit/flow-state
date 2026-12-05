import type { HydrationOf } from "./story.ts";
import type { Fields } from "../../contract-types.ts";
import { recordView } from "../../core/entity-view.ts";
import type { Entity, EntityKeyOf, EntityRecordView } from "../../entity-types.ts";
import {
  Cause,
  Context,
  Duration,
  Effect,
  Exit,
  Formatter,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";
import { Evidence } from "../../core/evidence.ts";
import { sameValue } from "../../core/same.ts";
import type { EvidenceIn } from "./select.ts";
import { dependentsOf, Input } from "../../core/step.ts";
import { LOCAL_PREFIX } from "../../core/identity.ts";
import { type Compiled, InternalsId, Operation, type Values } from "../../core/compiled.ts";
import { checkedProps } from "../actor-handle.ts";
import { Life } from "../../core/life.ts";
import { retain, Touched } from "../../core/tx.ts";
import { type Entry, type EntryKey, Placement, Releasing, Request } from "../../core/entry-view.ts";
import {
  type ActorId,
  actorKey,
  type CallId,
  type Incarnation,
  type IncarnationId,
  type Lane,
  type LaneId,
  type Wiring,
  type World,
} from "../../core/world.ts";
import { Alarm, alarmKey } from "../../core/alarms.ts";
import { positionKey } from "../../core/persist.ts";
import { scopeDrift } from "../../core/scope-drift.ts";
import { Scopes } from "../../core/scopes.ts";
import { placementDrift } from "../../core/placings.ts";
import { ROOT } from "../../core/instances.ts";
import { indexDrift } from "../../core/world-indexes.ts";
import { alarmDrift, touchedAlarmDrift } from "../../core/alarm-drift.ts";
import { touchedDrift } from "../../core/touched-drift.ts";
import type { Saved as SavedEntry } from "../../core/record-work.ts";
import {
  keptLaneDrift,
  keptLanesOf,
  madeEntryDrift,
  type WorkEntry,
  workDrift,
  workEntriesOf,
  workHolders,
} from "../../core/work-drift.ts";
import { copyIndexDrift } from "../../core/copy-drift.ts";
import type { AnyDefinition } from "../../definition.ts";
import { RuntimeDefaults } from "../../core/defaults.ts";
import { FlowError, foreignActorRef, withFlowEvidence } from "../../error.ts";
import {
  type Hiding,
  ConnectionRestored,
  PageResume,
  Host,
  LazyLoads,
  type Ownership,
  ScopeLock,
  type ScopeClaims,
} from "../host.ts";
import { captureOf, isSettled } from "../hydration-capture.ts";
import { Envelope, payloadIdOf } from "../hydration-envelope.ts";
import { Store } from "../store.ts";
import { StreamHooks, type StreamTestHooks } from "../streams.ts";
import { inspect, type RuntimeCut } from "../inspect.ts";
import { cutAt } from "../inspect-cut.ts";
import { processKey } from "../redact.ts";
import { traceFingerprintOf } from "../inspect-read.ts";
import { attachRedaction } from "../trace-redact.ts";
import {
  actorIdOf,
  type ActorRef,
  buildRuntime,
  internalsOf,
  type RuntimeConfig,
  shareSnapshotBacking,
  type Snapshot,
  snapshotIn,
  entryIdOf,
  type Unsettled,
} from "../runtime.ts";
import { BootWord } from "../boot-queue.ts";
import { lazyNamedOf, storyMachinesOf } from "./named.ts";
import type { OwnerRecord } from "../owners/owners.ts";
import { attachPrivateFields, type Trace, TraceRecord, traceOfOwner } from "../trace.ts";
import { tabClock } from "./clock.ts";
import {
  type AnyServer,
  type CallEntry,
  type CallName,
  type EndpointHandle,
  FakeLost,
  FakeWorld,
  makeWorld,
  noServers,
  type ServersSaved,
} from "./fake.ts";
import {
  type Batch,
  type Clear,
  type Load,
  makeStore,
  noStore,
  type StoreSaved,
} from "./fake-store.ts";
import { digestOf, imageOf, isImageKey } from "./image.ts";
import { summaryText } from "./summary.ts";
import { makeRenderMounts, type OpenRenderLedger } from "./render-mount.ts";
import { EdgePhase, type Waiting } from "../edge-table.ts";
import {
  ambiguousRead,
  type DeadlineMatch,
  duplicateFixture,
  DEFAULT_TAB,
  fakeFault,
  HydrateFrom,
  invalidCommand,
  invalidDuration,
  isStoryFault,
  isStreamWord,
  placed,
  renderElementOf,
  scriptFault,
  sourceSubjectOf,
  type InvalidCommandReason,
  type SettledOperation,
  type Step,
  StepData,
  type StepOf,
  type StoryFault,
  StoryScriptFault,
  type StreamWord,
  subjectAbsent,
  Tab,
  type TabOpen,
  WorldWord,
} from "./steps.ts";
import { makeStreamFakeWorld } from "./stream-fake.ts";
import {
  attachRunToolingMeta,
  type DriftIssue,
  judgeAndRecord,
  type LeftIssue,
  passedVerdict,
  type Rule,
  storyCompiled,
  StoryFailed,
  type Switch,
} from "./verdict.ts";
import { compiledOf } from "../../compiled-of.ts";

/**
 * What a run shows at one step's end, captured then: the time, the runtime cut, what
 * `unsettledWrites()` lists, the store's records and write batches, every call the fake servers
 * received, and `read` for an actor, a fake server or an endpoint.
 *
 * **Details**
 *
 * `calls` is every call of every endpoint in arrival order, each named by its server and endpoint:
 * what a rule over all of a run's requests reads without knowing the app's servers.
 * `read(ref)` is the actor's snapshot, or undefined when it has no incarnation and no record.
 * `read(server)` is the server's truth. `read(endpoint)` is every call the endpoint received, in
 * arrival order, with its status.
 */
// The snapshot a ref's read gives, one per definition when the ref is a union of refs.
type SnapshotOf<R> = R extends ActorRef<infer D> ? Snapshot<D> : never;

export type Cut<Ds extends AnyDefinition = AnyDefinition> = {
  readonly now: number;
  readonly inspection: RuntimeCut<Ds>;
  readonly unsettled: ReadonlyArray<Unsettled<Ds>>;
  readonly records: {
    readonly stored: ReadonlyMap<string, string>;
    readonly batches: ReadonlyArray<Batch>;
    readonly loads: ReadonlyArray<Load>;
    // The keys the world wrote last (Fake.storage.put, mutate), not a batch.
    readonly foreign: ReadonlySet<string>;
    // Each committed cut the default tab's open reached so far, and each clear of the store.
    readonly images: ReadonlyArray<Image>;
    readonly clears: ReadonlyArray<Clear>;
  };
  readonly calls: ReadonlyArray<CallEntry & CallName>;
  readonly tabs: TabLives;
  // Both sides of the persistence edge: the keys the core marked or the edge was given, and where
  // each stands in the edge (waiting, flying) or the store (landed).
  readonly edge: EdgeCut;
  // The published inside snapshot of each identity, by its key, and the world's own for a key.
  readonly published: ReadonlyMap<string, Snapshot>;
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- as `read`: undefined for an identity the world shows no snapshot of
  readonly snapshotOf: (key: string) => Snapshot | undefined;
  // The world's alarms, by their owner fact's key.
  readonly alarms: ReadonlyArray<string>;
  // A record's view at the cut, as `Entity.get` reads it with every field: its confirmed fields with
  // live predictions over them and each field's status; undefined for a record the store lacks.
  readonly entity: <F extends Fields, PK extends ReadonlyArray<keyof F & string>, V extends string>(
    entity: Entity<string, F, PK, V>,
    key: EntityKeyOf<F, PK>,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- as `Entity.get`: undefined for a record the store does not hold
  ) => EntityRecordView<F, PK, ReadonlyArray<keyof F & string>>;
  readonly read: {
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's read: undefined for an absent actor
    <R extends ActorRef<Ds>>(ref: R): SnapshotOf<R> | undefined;
    <I>(endpoint: EndpointHandle<I>): ReadonlyArray<CallEntry<I>>;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom type: it carries the type for reads and holds no value
    <T>(server: { readonly "~server": AnyServer; readonly "~truth"?: T }): T;
  };
};

/**
 * One publication a tab's Runtime committed: the step that ran it (-1 at a tab's first boot), its
 * tab, the world's time, the sequence of the evidence record whose commit published it, and the
 * published actors and work as they stood then.
 *
 * **Details**
 *
 * A run records one frame per publication, in commit order, never collapsing two; a frame refers to
 * evidence by sequence and copies none, and never changes once recorded.
 */
export type Frame<Ds extends AnyDefinition = AnyDefinition> = {
  readonly step: number;
  readonly tab: TabOpen;
  readonly now: number;
  readonly cause: number;
  readonly inspection: RuntimeCut<Ds>;
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- as a cut's read: undefined for an actor the frame does not hold
  readonly read: <R extends ActorRef<Ds>>(ref: R) => SnapshotOf<R> | undefined;
};

/**
 * A committed cut of a run: after `step` steps, with the default tab's open the only live one and
 * quiescent (its edge quiet, no batch held), the digest of its World's image and of the store's
 * records then, each of the actor and work keys only (`digestOf`: equal digests, equal records).
 * A run notes one when either moved since the last.
 */
export type Image = {
  readonly step: number;
  readonly tab: TabOpen;
  readonly image: string;
  readonly stored: string;
};

/**
 * The persistence edge at a cut, by record key: `marked` is every key the core marked or a
 * capture gave the edge; each is `waiting` (marked again or due), `flying` (in a batch in flight)
 * or `landed` (in a landed batch).
 */
export type EdgeCut = {
  readonly marked: ReadonlySet<string>;
  readonly waiting: ReadonlySet<string>;
  readonly flying: ReadonlySet<string>;
  readonly landed: ReadonlySet<string>;
};

/**
 * A tab's life in a run: shown, hidden, frozen while hidden, or gone, with its open count.
 */
export type TabLife = "Shown" | "Hidden" | "Frozen" | "Gone";

/**
 * Every tab a run opened, by name, with its life and its open count at that point.
 */
export type TabLives = {
  readonly [name: string]: { readonly life: TabLife; readonly open: number };
};

/**
 * A finished run: its steps, every evidence record in order, each checkpoint by name, `end`, a cut
 * after the last step, `tabs`, each tab's life at the end, `trace`, every step, evidence record,
 * call and write in order, and `disposals`, the Exit each `disposeRuntime` step's `dispose()`
 * answered, in step order.
 *
 * **Gotchas**
 *
 * - A disposal still running when the run ends (its store held past the last step) has no Exit in
 *   `disposals`.
 */
export type StoryRun<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  C = Cut<Ds>,
> = {
  // A phantom method, so a run of one app reads as a run of any app where its app is not read.
  "~app"?(app: Ds): void;
  readonly steps: ReadonlyArray<StepOf<Ds>>;
  readonly evidence: ReadonlyArray<EvidenceIn<Ds>>;
  readonly checkpoints: { readonly [K in Names]: C };
  readonly end: Cut<Ds>;
  readonly frames: ReadonlyArray<Frame<Ds>>;
  readonly tabs: TabLives;
  readonly trace: Trace;
  readonly disposals: ReadonlyArray<Exit.Exit<void, FlowError>>;
  // FLOW_STATE_ALLOW_UNKNOWN: host report Causes carry whatever failed in a dying tab's cleanup.
  readonly reports: ReadonlyArray<Cause.Cause<unknown>>;
  // The payloads the run's dehydrate steps stored, by label, each of the run's app.
  readonly payloads: Readonly<Record<string, HydrationOf<Ds>>>;
};

// How a trace ends: its end when the run reached it, and a failure's summary when it did not.
type Ending = {
  readonly end: Option.Option<{ readonly step: number; readonly now: number }>;
  readonly failure: Option.Option<string>;
};

type Noted =
  | {
      readonly kind: "record";
      readonly step: number;
      readonly now: number;
      readonly tab: TabOpen;
      readonly record: TraceRecord;
    }
  | {
      readonly kind: "call" | "batch";
      readonly step: number;
      readonly now: number;
      readonly index: number;
    };

/**
 * What a run boots each open of its tabs from: the setup's configuration with its services
 * replaced by the fixtures, which may require only the run's fake servers.
 */
export type Subject = {
  readonly config: RuntimeConfig;
  readonly fixtures: ReadonlyArray<Layer.Layer<never, unknown, FakeWorld>>;
  readonly world: ReadonlyArray<WorldWord | StreamWord>;
  readonly runRules: ReadonlyArray<Rule>;
  readonly off: { readonly ids: ReadonlyArray<string>; readonly all: boolean };
  // A machine Story's one local actor, whose snapshot each checkpoint shows, or a fragment
  // Story's stand-in host with the slot whose memory it shows; none for an app's.
  readonly focus: Option.Option<{ readonly actor: ActorId; readonly slot: Option.Option<string> }>;
};

type Target = ActorRef | EndpointHandle | { readonly "~server": AnyServer };

// What a cut reads: a page's world and its publication, the fake world and the store, as they stood
// at one instant.
type Moment = {
  readonly world: World;
  readonly now: number;
  readonly inspection: RuntimeCut;
  readonly unsettled: Cut["unsettled"];
  readonly shown: ReadonlyArray<readonly [ActorId, Snapshot]>;
  // FLOW_STATE_ALLOW_UNKNOWN: each server's truth, of its own Schema.
  readonly truths: ReadonlyMap<AnyServer, unknown>;
  readonly log: ReturnType<ReturnType<typeof makeWorld>["log"]>;
  readonly batches: ReadonlyArray<Batch>;
  readonly stored: ReadonlyMap<string, string>;
};

// R6's settle cap, which a step's drain shares: its tasks and its microtask hops together.
const SETTLE_CAP = 100_000;

// The tab a source Story runs in: its requests carry this tab's name.
const SERVER_TAB = Tab("server");

// The hops in a row that move nothing before a step's drain ends: a Promise chain an adapter
// awaits (an SDK's fetch, its body, its decode) takes one hop per link. A longer chain carries
// into the next step's drain, and one still pending after the last step is reported.
const QUIET_HOPS = 64;

// One turn of the microtask queue: every microtask queued before it runs first.
// oxlint-disable-next-line lint-bomb/no-unwrapped-promise-in-effect-core -- a step's drain yields to the microtask queue, never to a macrotask
const microtaskTurn = () => Promise.resolve();

// A runaway guard on the turns of one instant: the most an ordinary Story runs at once is 4,200
// (4,200 cancels on one lane); Stories R-tests drive exactly 10,000 to prove the limit.
const TURN_LIMIT = 10_000;

// The lives of a Runtime that has left Open for good by disposal.
const DISPOSED = {
  Inert: false,
  Booting: false,
  Open: false,
  Failed: false,
  Disposing: true,
  Disposed: true,
  Stopped: false,
} as const satisfies Record<Life["_tag"], boolean>;

// An open's session seed: its tab's name, open count and the run's seed as hex, so ids never
// repeat across tabs and reloads and differ between seeds.
const seedOf = (tab: TabOpen, seed: Option.Option<number>) => {
  const text = `${tab.name}:${tab.open}${Option.match(seed, { onNone: () => "", onSome: (s) => `#${s}` })}`;

  return Array.from({ length: text.length }, (_, n) => text.charCodeAt(n).toString(16))
    .join("")
    .padStart(32, "0");
};

// RETURN_TYPE: the core's ActorId, which the driver's inputs take.
const actorOf = <D extends AnyDefinition>(ref: ActorRef<D>): ActorId => actorIdOf(ref);

// Both sides of the edge at a cut: the core's marked keys beside what the edge holds of them.
// RETURN_TYPE: the cut's exported edge view.
const edgeCut = (
  world: World,
  edge: { readonly phase: EdgePhase; readonly issued: ReadonlySet<string> },
  batches: ReadonlyArray<Batch>,
): EdgeCut => {
  const marked = [...world.marked.keys()];

  const waiting = EdgePhase.$match(edge.phase, {
    Quiet: () => Option.none<Waiting>(),
    Marked: ({ waiting: w }) => Option.some(w),
    Out: ({ waiting: w }) => w,
    Backoff: ({ waiting: w }) => Option.some(w),
    Closed: () => Option.none<Waiting>(),
  });

  return {
    marked: new Set([...marked, ...edge.issued]),
    waiting: new Set(
      Option.match(waiting, {
        onNone: () => [],
        onSome: (w) => [...(w.marked ? marked : []), ...w.again],
      }),
    ),
    flying: new Set(
      EdgePhase.$is("Out")(edge.phase) ? edge.phase.flying.flatMap((f) => f.marks) : [],
    ),
    landed: new Set(batches.flatMap((b) => (b.status === "landed" ? b.keys : []))),
  };
};

type Limits = {
  readonly fail: (reason: "Turns" | "Settle") => never;
  readonly admit: (evidence: ReadonlyArray<Evidence>, at: number) => void;
};

// One open of a tab: its clock and event loop, and one Runtime whose every step is admitted by
// the turn limit before it applies.
const openPage = (
  config: RuntimeConfig,
  host: Host["Service"],
  store: Store["Service"],
  lock: ScopeClaims,
  now: number,
  limits: Limits,
  traced: (record: OwnerRecord, at: number) => void,
  onlineListeners: Set<() => void>,
  showListeners: Set<() => void>,
  streamHooks: Option.Option<StreamTestHooks>,
) => {
  const clock = tabClock(host, now, () => limits.fail("Settle"));

  // The open's store and lock are the run's, given in the platform: a Story never builds its
  // setup's services.
  const built = buildRuntime(
    config,
    Context.add(
      Context.add(
        Context.add(
          Context.add(Context.add(clock.platform, Store, store), ScopeLock, lock),
          ConnectionRestored,
          (listener) => {
            onlineListeners.add(listener);

            return () => void onlineListeners.delete(listener);
          },
        ),
        PageResume,
        (listener) => {
          showListeners.add(listener);

          return () => void showListeners.delete(listener);
        },
      ),
      StreamHooks,
      streamHooks,
    ).pipe(Context.add(LazyLoads, false)),
    (evidence) => limits.admit(evidence, clock.now()),
    Option.some((record) => traced(record, clock.now())),
  );

  return {
    built,
    config,
    nextSleep: clock.nextSleep,
    perform: clock.perform,
    resumeAt: clock.resumeAt,
    settle: clock.settle,
    mark: clock.mark,
    settleSince: clock.settleSince,
    idle: () => {
      clock.settle();

      return !built.driver.pending();
    },
    now: clock.now,
  };
};

// One open of a tab, live until its death.
type Opened = ReturnType<typeof openPage>;

/**
 * What a step source reads before it gives the next step: the calls held at the fake servers, each
 * endpoint's call count, every write batch's status and the step that issued it, the held store writes (oldest first, each as
 * the Attempts it acknowledges), whether the default tab's Runtime is disposed, an actor's uses,
 * the live consumers that read it as context, and the write lanes.
 */
export type View = {
  readonly held: ReadonlyArray<{
    readonly server: AnyServer;
    readonly endpoint: string;
    readonly input: CallEntry["input"];
  }>;
  readonly calls: (server: AnyServer, endpoint: string) => number;
  readonly writes: ReadonlyArray<{ readonly status: Batch["status"]; readonly step: number }>;
  readonly inflight: ReadonlyArray<ReadonlyArray<string>>;
  readonly disposed: boolean;
  readonly page: TabLife;
  readonly uses: (actor: ActorId) => number;
  readonly dependents: (actor: ActorId) => ReadonlyArray<ActorId>;
  readonly lanes: () => RuntimeCut["lanes"];
  readonly work: () => RuntimeCut["work"];
  readonly summary: () => string;
};

/**
 * Where a run's steps come from: given the view before a step, the step to run, `skip` to draw
 * again, or `done` to end the run.
 */
export type Source = (view: View) => Step | "skip" | "done";

/**
 * How a run treats its world: `seed` shuffles the store's load order and changes the session
 * seeds; `images` notes the digest of each committed cut in the run's records (a capture of every
 * identity at each quiescent step, so only the sequence sweep asks); `lenient` lets hold, drop and
 * refuse words go unused and reports their steps instead of failing the run.
 */
export type Options = {
  readonly seed: Option.Option<number>;
  readonly lenient: boolean;
  readonly images: boolean;
  // Whether the run records a frame per publication: Stories and their forks do; generated runs
  // and sweeps, which never read one, do not.
  readonly frames: boolean;
  // The key the run digests sensitive values with: the project's, else the process's.
  readonly digestKey: Uint8Array;
};

/**
 * A run of a source: what it recorded, and the indices of the steps whose words went unused.
 */
export type Drawn<Names extends string = string> = {
  readonly run: StoryRun<Names>;
  readonly unused: ReadonlyArray<number>;
};

type Use = { readonly actor: ActorId; readonly context: Wiring; readonly count: number };

// A local actor a reload makes again: its machine, its input and its props as last set.
type Remade = {
  readonly actor: ActorId;
  readonly machine: string;
  readonly input: Values;
  props: Values;
};

/**
 * A run's world between two steps, kept so a reload there can be forked from it: the fake servers,
 * the store, the actors the Story holds with their context and counts, what the run recorded so
 * far, the default tab's open count and the time. The tab itself is not kept: a reload abandons
 * it, and a dead tab is never drained or adjusted again. Only a run with one tab is kept.
 */
export type Saved = {
  readonly servers: ServersSaved;
  readonly store: StoreSaved;
  readonly uses: ReadonlyMap<string, Use>;
  readonly evidence: ReadonlyArray<Evidence>;
  readonly noted: ReadonlyArray<Noted>;
  readonly checkpoints: ReadonlyMap<string, Cut>;
  readonly steps: ReadonlyArray<Step>;
  readonly open: number;
  readonly now: number;
  // Where each actor's previous emits step stood in the evidence, by identity.
  readonly told: ReadonlyMap<string, number>;
  // The local actors a reload makes again, in the order made: each machine, input and last props.
  readonly remade: ReadonlyArray<Remade>;
  readonly locks: Locks;
  readonly disposals: ReadonlyArray<Option.Option<Exit.Exit<void, FlowError>>>;
  readonly images: ReadonlyArray<Image>;
  readonly frames: ReadonlyArray<Recorded>;
  // FLOW_STATE_ALLOW_UNKNOWN: host report Causes carry whatever failed in a dying tab's cleanup.
  readonly reports: ReadonlyArray<Cause.Cause<unknown>>;
};

// A frame as the run keeps it: the frame and its World, the operations whose settlements its
// publication applied and, when it applied any, the world beside it at that commit, which only a
// checkpoint at a settlement reads.
type Recorded = {
  readonly frame: Frame;
  readonly world: World;
  readonly settled: ReadonlyArray<{ readonly machine: string; readonly operation: string }>;
  readonly beside: Option.Option<Beside>;
};

// The world beside a settlement's frame: each server's truth, how far the call log and the store's
// batches stood, the store's records and the writes still unsettled.
type Beside = {
  // FLOW_STATE_ALLOW_UNKNOWN: each server's truth, of its own Schema.
  readonly truths: ReadonlyMap<AnyServer, unknown>;
  readonly calls: number;
  readonly batches: number;
  readonly stored: ReadonlyMap<string, string>;
  readonly unsettled: Cut["unsettled"];
};

/**
 * A reload step, the step a fork starts with.
 */
export type Reload = Extract<Step, { readonly _tag: "reload" }>;

// The platform's lock on the app's scope: absent, or held by one open.
type Locks = { readonly absent: boolean; readonly holder: Option.Option<TabOpen> };

// The world before a run's first open: nothing stored, called or recorded.
const before: Saved = {
  servers: noServers,
  store: noStore,
  uses: new Map(),
  evidence: [],
  noted: [],
  checkpoints: new Map(),
  steps: [],
  open: 1,
  now: 0,
  told: new Map(),
  remade: [],
  locks: { absent: false, holder: Option.none() },
  disposals: [],
  images: [],
  frames: [],
  reports: [],
};

// A schedule's declared name, from its placement slot (`states.READY.schedules.expire.schedule`).
const scheduleNameOf = (slot: string) => {
  const path = slot.split(".");

  return path[path.lastIndexOf("schedules") + 1] ?? slot;
};

// The records whose commit a frame names: a Turn, or a settlement's ending.
const FRAMED: ReadonlySet<Evidence["_tag"]> = new Set(["Turn", "Ended"]);

// Whether an address field it leaves out, or one it names, matches.
const unlessNone = <A>(field: Option.Option<A>, matches: (value: A) => boolean) =>
  Option.isNone(field) || Option.exists(field, matches);

const sameOpen = (a: TabOpen, b: TabOpen) => a.name === b.name && a.open === b.open;

// A page word, an actor step or a scope, as the tab table names it.
type PageWord =
  | "hide"
  | "show"
  | "freeze"
  | "resume"
  | "closeTab"
  | "reload"
  | "openTab"
  | "inTab"
  | "lose";

type Row = { readonly to: TabLife } | { readonly fault: InvalidCommandReason };

// The tab table: what each page word does to a tab in each life, or the script fault it is. The
// one statement of a tab's life; every step reads it before it acts.
const TABS: Record<PageWord, Record<TabLife | "Unopened", Row>> = {
  hide: {
    Shown: { to: "Hidden" },
    Hidden: { fault: "AlreadyHidden" },
    Frozen: { fault: "TabFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  show: {
    Shown: { fault: "AlreadyShown" },
    Hidden: { to: "Shown" },
    Frozen: { fault: "TabFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  freeze: {
    Shown: { fault: "NotHidden" },
    Hidden: { to: "Frozen" },
    Frozen: { fault: "AlreadyFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  resume: {
    Shown: { fault: "NotFrozen" },
    Hidden: { fault: "NotFrozen" },
    Frozen: { to: "Hidden" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  closeTab: {
    Shown: { to: "Gone" },
    Hidden: { to: "Gone" },
    Frozen: { to: "Gone" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  // A frozen page brought back is reloaded: a death that hears no pagehide, then a boot.
  reload: {
    Shown: { to: "Shown" },
    Hidden: { to: "Shown" },
    Frozen: { to: "Shown" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  openTab: {
    Shown: { fault: "TabOpen" },
    Hidden: { fault: "TabOpen" },
    Frozen: { fault: "TabOpen" },
    Gone: { to: "Shown" },
    Unopened: { to: "Shown" },
  },
  // A scope's steps, and every actor step, run on a live page that is not frozen.
  inTab: {
    Shown: { to: "Shown" },
    Hidden: { to: "Hidden" },
    Frozen: { fault: "TabFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  // A lost lock is taken from a live open, frozen or not.
  lose: {
    Shown: { to: "Shown" },
    Hidden: { to: "Hidden" },
    Frozen: { to: "Frozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
};

/**
 * Where a hide, show, freeze or resume moves a tab in the given life, read from the tab table; none
 * where the word is a script fault there.
 *
 * **When to use**
 *
 * Read it to follow a tab's life over a Story's page words without restating the table.
 */
export const pageMove = (word: "hide" | "show" | "freeze" | "resume", life: TabLife) => {
  const row = TABS[word][life];

  return "to" in row ? Option.some(row.to) : Option.none<TabLife>();
};

// The checks a run makes of one open's world after its steps and at its cuts: each derived
// state against a fresh derivation from its facts.
const makeChecks = (opened: Opened) => {
  // Each work entry and kept lane entry a drift check has seen: each is written once, by its object.
  const seen = new WeakSet<WorkEntry>();
  const seenLanes = new WeakSet<SavedEntry>();

  // The world of the last cut, and the actors every step touched since it; none for every actor.
  let lastCut = Option.none<World>();
  let sinceCut = Option.none<Set<string>>();

  // The actors the driver's steps touched since the last take, joined into those since the cut.
  const took = () => {
    const touched = opened.built.driver.takeTouched();

    Touched.$match(touched, {
      All: () => {
        sinceCut = Option.none();
      },
      Some: ({ actors }) => {
        if (Option.isSome(sinceCut)) for (const key of actors) sinceCut.value.add(key);
      },
    });

    return touched;
  };

  // Each actor's incarnation after the last step, by actor key: a step that names an actor's
  // scopes is checked against it (`scopeDrift`).
  const incarnations = new Map<string, Incarnation>();

  // The scopes each actor's changes replaced since the last step, against the scopes they named;
  // after a step that touched every actor, every incarnation is kept afresh.
  const scopesDrifted = (world: World, touched: Touched) => {
    Touched.$match(touched, {
      All: () => {
        incarnations.clear();

        for (const [key, incarnation] of world.incarnations) incarnations.set(key, incarnation);
      },
      Some: ({ actors, scopes }) => {
        const drifted = [...scopes].flatMap(([key, named]) =>
          scopeDrift(
            Option.fromUndefinedOr(incarnations.get(key)),
            Option.fromUndefinedOr(world.incarnations.get(key)),
            named,
          ).map((scope) => (scope === ROOT ? `${key}'s root` : `${key}'s ${scope}`)),
        );

        if (drifted.length > 0)
          // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a change that hides a scope it replaced is a defect in Flow, never the app's
          throw new Error(`Defect: changes replaced ${drifted.join(", ")} and did not say so`);

        for (const key of actors)
          Option.match(Option.fromUndefinedOr(world.incarnations.get(key)), {
            onNone: () => incarnations.delete(key),
            onSome: (incarnation) => incarnations.set(key, incarnation),
          });
      },
    });
  };

  // The world's derived state against a fresh derivation from its facts: every index, alarm, work
  // record and list index at a cut or after a step that touched every actor; after any other step
  // of a Story's own run, the alarms, list indexes and new work entries of the actors it touched.
  const drifted = (world: World, touched: Touched) => {
    const whole = Touched.$is("All")(touched);

    scopesDrifted(world, touched);

    const actors = Touched.$match(touched, {
      All: () => new Set(world.incarnations.keys()),
      Some: ({ actors }) => actors,
    });

    const indexes = whole ? indexDrift(world) : [];

    if (indexes.length > 0)
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- an index out of step with its facts is a defect in Flow, never the app's
      throw new Error(
        `Defect: the world's ${indexes.join(", ")} index is out of step with its facts`,
      );

    // The alarms its owner facts owe, one per fact and no other, and the host's one wake at the
    // earliest of them.
    const alarms = whole ? alarmDrift(world) : touchedAlarmDrift(world, actors);

    if (alarms.length > 0)
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- an alarm out of step with its facts is a defect in Flow, never the app's
      throw new Error(
        `Defect: the world's alarms are out of step with its facts: ${alarms.join("; ")}`,
      );

    // Each work record written from its kept parts, as one written fresh from every part; after
    // a step, each entry no check saw before, as its fresh form.
    const machines = opened.built.driver.machines;

    const works = whole
      ? workDrift(world, machines)
      : [
          ...madeEntryDrift(world, machines, actors, (entry) => !seen.has(entry)),
          ...keptLaneDrift(world, machines, actors, (saved) => !seenLanes.has(saved)),
        ];

    if (works.length > 0)
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a kept record part out of step with its facts is a defect in Flow, never the app's
      throw new Error(
        `Defect: the work records of ${works.join(", ")} are out of step with their parts`,
      );

    for (const key of whole ? workHolders(world).keys() : actors) {
      for (const entry of workEntriesOf(world, key)) seen.add(entry);

      for (const saved of keptLanesOf(world, machines, key)) seenLanes.add(saved);
    }

    const copies = copyIndexDrift(
      [...actors].flatMap((key) =>
        Option.toArray(Option.fromUndefinedOr(world.incarnations.get(key))),
      ),
    );

    if (copies.length > 0)
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- an index out of step with its list is a defect in Flow, never the app's
      throw new Error(`Defect: the list index of copies ${copies.join(", ")} is out of step`);

    // Each placement of every scope at a cut, and of the scopes a step named after it, as its
    // scope's active states place it now.
    const placed = Touched.$match(touched, {
      All: () => [...world.incarnations.values()].map((i) => ({ i, scopes: Scopes.All() })),
      Some: ({ scopes }) =>
        [...scopes].flatMap(([key, named]) =>
          Option.toArray(
            Option.map(Option.fromUndefinedOr(world.incarnations.get(key)), (i) => ({
              i,
              scopes: named,
            })),
          ),
        ),
    }).flatMap(({ i, scopes }) => placementDrift(world, machines, i, scopes));

    if (placed.length > 0)
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a placement out of step with its scope is a defect in Flow, never the app's
      throw new Error(
        `Defect: the placements ${placed.join(", ")} are out of step with their scopes`,
      );
  };

  return {
    // After a step: the actors it touched, checked; after one that touched every actor, the next
    // cut compares with this world.
    afterStep: () => {
      const touched = took();
      const world = opened.built.driver.world();

      if (Touched.$is("All")(touched)) {
        retain(world);
        lastCut = Option.some(world);
        sinceCut = Option.some(new Set());
      }

      drifted(world, touched);
    },
    // At a cut: every actor whose facts changed since the last cut was touched by a step, and
    // every derived state is checked.
    atCut: () => {
      const world = opened.built.driver.world();
      // The cut reads this world after later steps run: they must not take its maps.
      retain(world);
      scopesDrifted(world, took());

      const untouched = Option.match(Option.all({ before: lastCut, touched: sinceCut }), {
        onNone: () => [],
        onSome: ({ before: last, touched }) => touchedDrift(last, world, touched),
      });

      if (untouched.length > 0)
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a step that hides what it changed is a defect in Flow, never the app's
        throw new Error(`Defect: steps changed ${untouched.join(", ")} and did not say so`);

      lastCut = Option.some(world);
      sinceCut = Option.some(new Set());
      drifted(world, Touched.All());

      return world;
    },
  };
};

// One tab of a run: its value, its life and open count, and, while it lives, its open with the
// page's hidden listeners, its checks, the actors the Story holds there and its local actors.
type Page = {
  readonly tab: Tab;
  life: TabLife;
  open: number;
  opened: Opened;
  checks: ReturnType<typeof makeChecks>;
  readonly listeners: Set<(why: Hiding) => void>;
  readonly onlineListeners: Set<() => void>;
  readonly showListeners: Set<() => void>;
  locals: number;
  readonly uses: Map<string, Use>;
  readonly remade: Array<Remade>;
  readonly ledger: OpenRenderLedger;
};

class LimitReached {
  readonly reason: "Turns" | "Settle";

  constructor(reason: "Turns" | "Settle") {
    this.reason = reason;
  }
}

export type RuleSwitch = Switch & { readonly allOff: boolean };

type ActorReadRef = {
  readonly entryKey: EntryKey;
  readonly entry: Option.Option<Entry>;
  readonly call: Option.Option<CallId>;
  readonly releasing: Option.Option<Releasing>;
  readonly releaseAlarm: boolean;
};

type ActorDriftEntry = {
  readonly memoSnap: Snapshot;
  readonly live: Option.Option<Incarnation>;
  readonly record: Option.Option<NonNullable<ReturnType<World["records"]["get"]>>>;
  readonly ended: Option.Option<NonNullable<ReturnType<World["ended"]["get"]>>>;
  readonly kept: Option.Option<NonNullable<ReturnType<World["kept"]["get"]>>>;
  readonly owed: Option.Option<NonNullable<ReturnType<World["owed"]["get"]>>>;
  readonly laneIds: Option.Option<ReadonlySet<LaneId>>;
  readonly laneRefs: ReadonlyArray<Option.Option<Lane>>;
  readonly slots: Option.Option<NonNullable<ReturnType<World["slots"]["get"]>>>;
  readonly placements: Option.Option<NonNullable<ReturnType<World["placements"]["get"]>>>;
  readonly readRefs: ReadonlyArray<ActorReadRef>;
};

type DriftTracker = {
  prevWorld: Option.Option<World>;
  prevPubVersion: number;
  stepStamp: number;
  readonly seenStep: Map<string, number>;
  readonly shownCache: Map<string, ActorDriftEntry>;
  readonly missingNone: Map<string, unknown>;
};

const driftTrackers = new WeakMap<Opened, DriftTracker>();

const trackerFor = (opened: Opened) => {
  const existing = driftTrackers.get(opened);

  if (existing !== undefined) return existing;

  const created: DriftTracker = {
    prevWorld: Option.none(),
    prevPubVersion: -1,
    stepStamp: 0,
    seenStep: new Map(),
    shownCache: new Map(),
    missingNone: new Map(),
  };

  driftTrackers.set(opened, created);

  return created;
};

const sameMapRef = <K, V>(prev: Option.Option<V>, map: ReadonlyMap<K, V>, key: K) =>
  Option.getOrUndefined(prev) === map.get(key);

const laneRefsEqual = (
  prevIds: Option.Option<ReadonlySet<LaneId>>,
  prevRefs: ReadonlyArray<Option.Option<Lane>>,
  nextIds: Option.Option<ReadonlySet<LaneId>>,
  lanes: World["lanes"],
  prevLanes: World["lanes"],
) => {
  if (Option.getOrUndefined(prevIds) !== Option.getOrUndefined(nextIds)) return false;

  if (Option.isNone(nextIds) || lanes === prevLanes) return true;

  let idx = 0;

  for (const id of nextIds.value) {
    const prev = prevRefs[idx];

    if (prev === undefined || !sameMapRef(prev, lanes, id)) return false;

    idx += 1;
  }

  return true;
};

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();
const rootReadContractsMemo = new WeakMap<Compiled, ReadonlyArray<string>>();

const slotOpsOf = (compiled: Compiled, prefix = "") => {
  const names = new Set<string>();

  for (const slot of compiled.slots) {
    const scope = `${prefix}${slot.name}.`;

    for (const name of slot.fragment.operations.keys()) names.add(`${scope}${name}`);

    for (const nested of slotOpsOf(slot.fragment, scope)) names.add(nested);
  }

  return names;
};

const rootReadContractsOf = (compiled: Compiled) => {
  const cached = rootReadContractsMemo.get(compiled);

  if (cached !== undefined) return cached;

  const slotOps = compiled.slots.length === 0 ? EMPTY_STRING_SET : slotOpsOf(compiled);
  const contracts: Array<string> = [];

  for (const [operation, op] of compiled.operations) {
    if (Operation.$is("Read")(op) && !slotOps.has(operation)) contracts.push(op.contract);
  }

  rootReadContractsMemo.set(compiled, contracts);

  return contracts;
};

const affectedMachinesForUnheld = (
  machines: Opened["built"]["driver"]["machines"],
  changed: ReadonlySet<string>,
) => {
  if (changed.size === 0) return EMPTY_STRING_SET;

  const affected = new Set<string>();

  for (const [id, compiled] of machines) {
    if (rootReadContractsOf(compiled).some((c) => changed.has(c))) affected.add(id);
  }

  return affected;
};

const unheldEntryAffectsRow = (entry: Entry) =>
  Option.isSome(entry.data) || entry.layers.some((l) => l.replaces);

const unheldEntryChanged = (prev: Option.Option<Entry>, next: Entry) =>
  !Option.exists(prev, (p) => p === next) &&
  (unheldEntryAffectsRow(next) || Option.exists(prev, unheldEntryAffectsRow));

const changedUnheldEntryContracts = (
  prevEntries: World["entries"],
  nextEntries: World["entries"],
) => {
  const changed = new Set<string>();

  for (const [key, entry] of nextEntries) {
    if (unheldEntryChanged(Option.fromUndefinedOr(prevEntries.get(key)), entry))
      changed.add(entry.contract);
  }

  for (const [key, prev] of prevEntries) {
    if (!nextEntries.has(key) && unheldEntryAffectsRow(prev)) changed.add(prev.contract);
  }

  return changed;
};

const singleReadRefMatch = (ref: ActorReadRef, world: World, releasingOrAlarmsMoved: boolean) => {
  if (!sameMapRef(ref.entry, world.entries, ref.entryKey)) return false;

  if (!releasingOrAlarmsMoved || Option.isNone(ref.call)) return true;

  const call = ref.call.value;

  return (
    sameMapRef(ref.releasing, world.releasing, call) &&
    world.alarms.has(alarmKey(Alarm.Release({ call }))) === ref.releaseAlarm
  );
};

const readRefsMatch = (prevRefs: ReadonlyArray<ActorReadRef>, world: World, prevWorld: World) => {
  if (prevRefs.length === 0) return true;

  const releasingOrAlarmsMoved =
    world.releasing !== prevWorld.releasing || world.alarms !== prevWorld.alarms;

  if (world.entries === prevWorld.entries && !releasingOrAlarmsMoved) return true;

  return prevRefs.every((ref) => singleReadRefMatch(ref, world, releasingOrAlarmsMoved));
};

const actorScalarMatch = (
  prev: ActorDriftEntry,
  prevWorld: World,
  world: World,
  actor: ActorId,
  key: string,
  memoSnap: Snapshot,
) =>
  prev.memoSnap === memoSnap &&
  sameMapRef(prev.live, world.incarnations, key) &&
  (world.records === prevWorld.records || sameMapRef(prev.record, world.records, key)) &&
  (world.ended === prevWorld.ended || sameMapRef(prev.ended, world.ended, key)) &&
  (world.kept === prevWorld.kept || sameMapRef(prev.kept, world.kept, positionKey(actor))) &&
  (world.owed === prevWorld.owed || sameMapRef(prev.owed, world.owed, key));

const actorReleasesClean = (
  prev: ActorDriftEntry,
  world: World,
  prevWorld: World,
  hasSlotsOrPlacements: boolean,
) => {
  if (
    !hasSlotsOrPlacements ||
    (world.releasing.size === 0 && prevWorld.releasing.size === 0) ||
    (world.releasing === prevWorld.releasing && world.alarms === prevWorld.alarms)
  )
    return true;

  return prev.readRefs.every((ref) =>
    [...world.releasing.values()].every(
      (rel) => !(Releasing.$is("Read")(rel) && rel.entry === ref.entryKey),
    ),
  );
};

const actorReadsMatch = (
  prev: ActorDriftEntry,
  prevWorld: World,
  world: World,
  affectedMachines: ReadonlySet<string>,
  actor: ActorId,
  key: string,
) => {
  if (affectedMachines.has(actor.machine)) return false;

  const live = world.incarnations.get(key);
  const slots = live === undefined ? undefined : world.slots.get(live.id);
  const placements = live === undefined ? undefined : world.placements.get(live.id);

  if (
    Option.getOrUndefined(prev.slots) !== slots ||
    Option.getOrUndefined(prev.placements) !== placements
  )
    return false;

  if (!readRefsMatch(prev.readRefs, world, prevWorld)) return false;

  return actorReleasesClean(
    prev,
    world,
    prevWorld,
    slots !== undefined || placements !== undefined,
  );
};

const actorDepsMatch = (
  prev: ActorDriftEntry,
  prevWorld: World,
  world: World,
  affectedMachines: ReadonlySet<string>,
  actor: ActorId,
  key: string,
  memoSnap: Snapshot,
) => {
  if (!actorScalarMatch(prev, prevWorld, world, actor, key, memoSnap)) return false;

  if (
    (world.lanesOfActor !== prevWorld.lanesOfActor || world.lanes !== prevWorld.lanes) &&
    !laneRefsEqual(
      prev.laneIds,
      prev.laneRefs,
      Option.fromUndefinedOr(world.lanesOfActor.get(key)),
      world.lanes,
      prevWorld.lanes,
    )
  )
    return false;

  return actorReadsMatch(prev, prevWorld, world, affectedMachines, actor, key);
};

const pushEntryRef = (into: Array<ActorReadRef>, world: World, entryKey: EntryKey) => {
  const entry = Option.fromUndefinedOr(world.entries.get(entryKey));

  const call = Option.flatMap(entry, (item) =>
    Request.$is("Running")(item.read) ? Option.some(item.read.call) : Option.none(),
  );

  into.push({
    entryKey,
    entry,
    call,
    releasing: Option.flatMap(call, (id) => Option.fromUndefinedOr(world.releasing.get(id))),
    releaseAlarm: Option.exists(call, (id) =>
      world.alarms.has(alarmKey(Alarm.Release({ call: id }))),
    ),
  });
};

const captureActorReads = (world: World, incId: Option.Option<IncarnationId>) => {
  const slots = Option.flatMap(incId, (id) => Option.fromUndefinedOr(world.slots.get(id)));

  const placements = Option.flatMap(incId, (id) =>
    Option.fromUndefinedOr(world.placements.get(id)),
  );

  const readRefs: Array<ActorReadRef> = [];

  if (Option.isSome(slots)) {
    for (const item of slots.value.values()) pushEntryRef(readRefs, world, item.value.entry);
  }

  if (Option.isSome(placements)) {
    for (const item of placements.value.values()) {
      if (Placement.$is("Placed")(item.value)) pushEntryRef(readRefs, world, item.value.entry);
    }
  }

  return { slots, placements, readRefs };
};

const captureActorEntry = (world: World, actor: ActorId, key: string, memoSnap: Snapshot) => {
  const live = Option.fromUndefinedOr(world.incarnations.get(key));
  const laneIds = Option.fromUndefinedOr(world.lanesOfActor.get(key));

  const { slots, placements, readRefs } = captureActorReads(
    world,
    Option.map(live, (i) => i.id),
  );

  return {
    memoSnap,
    live,
    record: Option.fromUndefinedOr(world.records.get(key)),
    ended: Option.fromUndefinedOr(world.ended.get(key)),
    kept: Option.fromUndefinedOr(world.kept.get(positionKey(actor))),
    owed: Option.fromUndefinedOr(world.owed.get(key)),
    laneIds,
    laneRefs: Option.isNone(laneIds)
      ? []
      : [...laneIds.value].map((id) => Option.fromUndefinedOr(world.lanes.get(id))),
    slots,
    placements,
    readRefs,
  } satisfies ActorDriftEntry;
};

const verifyShownActor = (
  tracker: DriftTracker,
  prevWorld: Option.Option<World>,
  world: World,
  machines: Opened["built"]["driver"]["machines"],
  affectedMachines: ReadonlySet<string>,
  actor: ActorId,
  key: string,
  memoSnap: Snapshot,
  tab: TabOpen,
  stepAt: number,
  record: TraceRecord,
  noteDrift: (drift: DriftIssue) => void,
) => {
  const cached = tracker.shownCache.get(key);

  if (
    cached !== undefined &&
    Option.isSome(prevWorld) &&
    actorDepsMatch(cached, prevWorld.value, world, affectedMachines, actor, key, memoSnap)
  )
    return;

  const snap = snapshotIn(world, machines, actor);

  if (Option.isNone(snap)) {
    tracker.shownCache.delete(key);
    noteDrift({
      step: stepAt,
      tab,
      at: key,
      evidence: [record],
      summary: `published memo ${key} absent from world`,
    });

    return;
  }

  if (!sameValue(memoSnap, snap.value)) {
    tracker.shownCache.delete(key);
    noteDrift({
      step: stepAt,
      tab,
      at: key,
      evidence: [record],
      summary: `published memo ${key} drifted from snapshotIn(world)`,
    });

    return;
  }

  tracker.shownCache.set(key, captureActorEntry(world, actor, key, memoSnap));
};

const checkMissingActor = (
  tracker: DriftTracker,
  world: World,
  machines: Opened["built"]["driver"]["machines"],
  key: string,
  actor: ActorId,
  token: unknown,
  tab: TabOpen,
  stepAt: number,
  record: TraceRecord,
  noteDrift: (drift: DriftIssue) => void,
) => {
  if (tracker.missingNone.get(key) === token) return;

  if (Option.isSome(snapshotIn(world, machines, actor))) {
    noteDrift({
      step: stepAt,
      tab,
      at: key,
      evidence: [record],
      summary: `actor ${key} in world was never published`,
    });
  } else {
    tracker.missingNone.set(key, token);
  }
};

const findMissingPublications = (
  tracker: DriftTracker,
  world: World,
  machines: Opened["built"]["driver"]["machines"],
  stamp: number,
  tab: TabOpen,
  stepAt: number,
  record: TraceRecord,
  noteDrift: (drift: DriftIssue) => void,
) => {
  for (const [key, inc] of world.incarnations) {
    if (tracker.seenStep.get(key) !== stamp) {
      checkMissingActor(
        tracker,
        world,
        machines,
        key,
        inc.actor,
        inc,
        tab,
        stepAt,
        record,
        noteDrift,
      );
    }
  }

  if (world.records.size === 0) return;

  for (const [key, rec] of world.records) {
    if (tracker.seenStep.get(key) !== stamp && !world.incarnations.has(key)) {
      checkMissingActor(
        tracker,
        world,
        machines,
        key,
        rec.actor,
        rec,
        tab,
        stepAt,
        record,
        noteDrift,
      );
    }
  }
};

const changedAffectedMachines = (
  prevWorld: Option.Option<World>,
  world: World,
  machines: Opened["built"]["driver"]["machines"],
) =>
  Option.isSome(prevWorld) && prevWorld.value.entries !== world.entries
    ? affectedMachinesForUnheld(
        machines,
        changedUnheldEntryContracts(prevWorld.value.entries, world.entries),
      )
    : EMPTY_STRING_SET;

const pruneUnseenActors = (tracker: DriftTracker, shownCount: number, stamp: number) => {
  if (tracker.shownCache.size === shownCount) return;

  for (const key of tracker.shownCache.keys()) {
    if (tracker.seenStep.get(key) !== stamp) tracker.shownCache.delete(key);
  }
};

const checkPublicationDrift = (
  opened: Opened,
  tab: TabOpen,
  stepAt: number,
  record: TraceRecord,
  noteDrift: (drift: DriftIssue) => void,
) => {
  const world = opened.built.driver.world();

  if (!Life.$is("Open")(world.life) || world.mail.size > 0) return;

  const pubVersion = opened.built.driver.publication.version();
  const tracker = trackerFor(opened);

  if (
    Option.isSome(tracker.prevWorld) &&
    tracker.prevWorld.value === world &&
    tracker.prevPubVersion === pubVersion
  )
    return;

  const { machines } = opened.built.driver;
  const affectedMachines = changedAffectedMachines(tracker.prevWorld, world, machines);

  tracker.stepStamp += 1;
  const stamp = tracker.stepStamp;
  let shownCount = 0;

  opened.built.driver.publication.visitShown((key, actor, memoSnap) => {
    shownCount += 1;
    tracker.seenStep.set(key, stamp);
    verifyShownActor(
      tracker,
      tracker.prevWorld,
      world,
      machines,
      affectedMachines,
      actor,
      key,
      memoSnap,
      tab,
      stepAt,
      record,
      noteDrift,
    );
  });

  pruneUnseenActors(tracker, shownCount, stamp);
  findMissingPublications(tracker, world, machines, stamp, tab, stepAt, record, noteDrift);
  tracker.prevWorld = Option.some(world);
  tracker.prevPubVersion = pubVersion;
};

/**
 * Starts a run of a subject, booted from its world words or forked by a reload from a saved world,
 * and returns its steps: `step` runs one, `view` is what a source reads before it, `save` keeps
 * the world between two steps, and `finish` ends the run.
 */
// RETURN_TYPE: the run's step functions, whose finish keeps the checkpoints' names.
export const startRun = <Names extends string>(
  subject: Subject,
  id: string,
  options: Options,
  from: Option.Option<{ readonly saved: Saved; readonly reload: Reload }>,
  // The steps the run will take, when known: a hydrate leading a tab's open is read ahead.
  planned: ReadonlyArray<Step> = [],
) => {
  if (id === "") scriptFault("a Story's id is empty");

  // A fixture given twice provides its services twice, found before either is built. A Layer
  // names no service until it is built, so two different Layers of one service are refused only
  // by the fixtures' type.
  for (const [at, fixture] of subject.fixtures.entries())
    if (subject.fixtures.indexOf(fixture) !== at) duplicateFixture(`fixture ${String(at)}`);

  const compiledStory = storyCompiled(subject);
  const saved = Option.match(from, { onNone: () => before, onSome: (fork) => fork.saved });

  const evidence = [...saved.evidence];
  // Each cleanup that failed after a dispose stopped waiting for it, which breaks the run.
  // FLOW_STATE_ALLOW_UNKNOWN: a late cleanup fails with whatever it threw.
  const late: Array<Cause.Cause<unknown>> = [];
  // Each host report emitted during a dying tab's pagehide window, exposed on StoryRun.reports.
  // FLOW_STATE_ALLOW_UNKNOWN: host report Causes carry whatever failed in a dying tab's cleanup.
  const reports: Array<Cause.Cause<unknown>> = [...saved.reports];
  const dyingTabs = new Set<string>();
  const checkpoints = new Map(saved.checkpoints);
  const told = new Map(saved.told);
  // Each disposeRuntime step's answer, by its order: none while its dispose still runs.
  const disposals = [...saved.disposals];
  const disposalSteps: Array<number> = [];
  const disposalOpened: Array<Opened> = [];
  const images = [...saved.images];
  const frames = [...saved.frames];
  const drifts: Array<DriftIssue> = [];
  let unfinished = Option.none<"Turns" | "Settle">();
  let closingAfterFinish = false;
  // Where the trace stood when a Promise pending past the last step ended, if one did.
  let lateAtEnd = Option.none<number>();

  // The World and the store's landings and clears the last cut was noted at: an image is costly.
  let lastImaged = Option.none<{
    readonly world: World;
    readonly landed: number;
    readonly clears: number;
  }>();

  let stepAt = saved.steps.length - 1;
  const turns = { instant: -1, count: 0 };
  // The world's one instant: every live open's clock is moved to it, a frozen one at its resume.
  let now = saved.now;
  let clockNow = saved.now;
  const noted = [...saved.noted];

  const note = (event: Noted) => {
    if (!closingAfterFinish) noted.push(event);
  };

  const pageTime = (tab: TabOpen) => {
    const page = pages.get(tab.name);

    return page !== undefined && page.open === tab.open ? page.opened.now() : clockNow;
  };

  const mounts = makeRenderMounts({
    recordNow: (tab) => {
      const nowAt = pageTime(tab);

      clockNow = nowAt;

      return nowAt;
    },
    noteCommit: (tab, record) => {
      const nowAt = pageTime(tab);

      clockNow = nowAt;
      note({ kind: "record", step: stepAt, now: nowAt, tab, record });

      return noted.length;
    },
    noteHeard: (tab, ev) => {
      if (closingAfterFinish) return;

      const nowAt = pageTime(tab);

      clockNow = nowAt;
      evidence.push(ev);
      note({
        kind: "record",
        step: stepAt,
        now: nowAt,
        tab,
        record: TraceRecord.Runtime({ evidence: ev }),
      });
    },
    noteSelectorThrow: (tab, record) => {
      const nowAt = pageTime(tab);

      clockNow = nowAt;
      note({ kind: "record", step: stepAt, now: nowAt, tab, record });
    },
  });

  const privateFields: Readonly<Record<string, ReadonlyArray<string>>> = Object.fromEntries(
    storyMachinesOf(subject.config.app).map((m) => {
      const compiled = compiledOf(m);

      return [
        compiled.id,
        compiled[InternalsId].fields.filter((f) => f.private).map((f) => f.name),
      ] as const;
    }),
  );

  // The machines whose Schemas say what is sensitive: the app's, and every machine an open adopted.
  const schemasOfRun = () =>
    new Map([
      ...storyMachinesOf(subject.config.app).map((m) => [compiledOf(m).id, compiledOf(m)] as const),
      ...[...pages.values()].flatMap((page) => [
        ...internalsOf(page.opened.built.runtime).driver.machines,
      ]),
    ]);

  // Every tab of the run by name, in opening order; the tab value each name is bound to.
  const pages = new Map<string, Page>();
  const named = new Map<string, Tab>([[DEFAULT_TAB.name, DEFAULT_TAB]]);
  const locks = { absent: saved.locks.absent, holder: saved.locks.holder, booted: false };

  // The open booting now, before its page is the tab's: its boot's calls and writes are live.
  let booting = Option.none<TabOpen>();

  const alive = (tab: TabOpen) =>
    Option.exists(booting, (b) => sameOpen(b, tab)) ||
    Option.exists(
      Option.fromUndefinedOr(pages.get(tab.name)),
      (p) => p.open === tab.open && p.life !== "Gone",
    );

  const fakes = makeWorld(
    alive,
    () => stepAt,
    (index) => note({ kind: "call", step: stepAt, now: clockNow, index }),
    saved.servers,
  );

  const streamFakes = makeStreamFakeWorld(() => {
    const err = new FakeLost();

    return Object.assign(err, { reason: "connection-lost" as const });
  });

  const store = makeStore(
    (index) => note({ kind: "batch", step: stepAt, now: clockNow, index }),
    () => stepAt,
    options.seed,
    saved.store,
  );

  // The trace so far, ending as given: a run that failed before its end, or one that reached it.
  const buildTrace = (ending: Ending = { end: Option.none(), failure: Option.none() }) => {
    const log = fakes.log();
    const batches = store.batches();

    const resolve = (event: Noted, sequence: number) => {
      const at = (tab: TabOpen, record: TraceRecord) => ({
        sequence,
        step: event.step,
        now: event.now,
        tab,
        record,
      });

      if (event.kind === "record") return Option.some(at(event.tab, event.record));

      if (event.kind === "call")
        return Option.map(Option.fromUndefinedOr(log[event.index]), ({ server, endpoint, entry }) =>
          at(
            entry.tab,
            TraceRecord.Request({
              server: server.name,
              endpoint,
              input: entry.input,
              status: entry.status,
            }),
          ),
        );

      return Option.map(Option.fromUndefinedOr(batches[event.index]), (batch) =>
        at(
          batch.tab,
          TraceRecord.Write({
            purpose: batch.purpose,
            keys: batch.keys,
            removes: batch.removes,
            acknowledges: batch.acknowledges,
            status: batch.status,
            reason: batch.status === "refused" ? Option.some(batch.reason) : Option.none(),
          }),
        ),
      );
    };

    const cleanup = reports.length === 0 ? ("done" as const) : ("failed" as const);
    const completed = Option.isSome(ending.end) && cleanup === "done";

    return attachRedaction(
      attachPrivateFields(
        {
          storyId: id,
          appId: subject.config.app.id,
          appFingerprint: traceFingerprintOf(subject.config.app),
          seed: options.seed,
          events: noted.flatMap((event, n) => Option.toArray(resolve(event, n + 1))),
          outcome: completed ? ("completed" as const) : ("failed" as const),
          end: ending.end,
          failure: ending.failure,
          cleanup,
        },
        privateFields,
      ),
      { key: options.digestKey, schemas: schemasOfRun },
    );
  };

  // RETURN_TYPE: preserves the generic action return type across synchronous fault enrichment.
  const withTraceContext = <A>(part: () => A): A =>
    Result.match(
      Result.try({
        try: part,
        catch: (fault) => {
          if (isStoryFault(fault))
            return placed(fault, {
              step: stepAt,
              now: clockNow,
              trace: () => buildTrace({ end: Option.none(), failure: Option.some(fault.problem) }),
            });

          if (fault instanceof FlowError) {
            const withEv = Option.isSome(fault.evidence)
              ? fault
              : withFlowEvidence(fault, [...evidence]);

            if (!flowFaultMeta.has(withEv))
              flowFaultMeta.set(withEv, {
                step: stepAt,
                now: clockNow,
                trace: buildTrace({ end: Option.none(), failure: Option.some(withEv.message) }),
              });

            return withEv;
          }

          return fault;
        },
      }),
      {
        onSuccess: (value) => value,
        onFailure: (fault) => {
          // oxlint-disable-next-line lint-bomb/no-throw-in-core -- rethrows the contextualized fault synchronously so startRun callers / attempt catch it
          throw fault;
        },
      },
    );

  const limits: Limits = {
    fail: (reason) => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- caught immediately at step boundary to preserve partial run inside StoryFailed.verdict.unfinished
      throw new LimitReached(reason);
    },
    admit: (given, at) => {
      if (at !== turns.instant) Object.assign(turns, { instant: at, count: 0 });

      if (turns.count + given.filter(Evidence.$is("Turn")).length > TURN_LIMIT)
        limits.fail("Turns");
    },
  };

  // The fake lock an open claims at boot: absent, every open owns; free, the open takes it; held
  // by another live open, it boots Second. The claim's Scope, the open's services, releases it.
  // RETURN_TYPE: the platform's ScopeClaims contract the Runtime reads.
  const lockOf = (open: TabOpen): ScopeClaims => ({
    claim: () =>
      Effect.acquireRelease(
        Effect.sync<Ownership>(() => {
          if (locks.absent) return "Owner";

          if (Option.exists(locks.holder, alive)) return "Second";
          locks.holder = Option.some(open);

          return "Owner";
        }),
        () => Effect.sync(() => release(open)),
      ),
  });

  const release = (open: TabOpen) => {
    if (Option.exists(locks.holder, (h) => sameOpen(h, open))) locks.holder = Option.none();
  };

  const tabOf = (page: Page) => ({ name: page.tab.name, open: page.open });

  // Each actor revision an open's publications moved, in order: a frame keeps how far it stood, so
  // a revision is read back from the changes before it, never copied per frame.
  const revisionLogOf = (opened: Opened) => {
    const { publication } = internalsOf(opened.built.runtime).driver;
    const changes = new Array<readonly [string, number]>();
    const current = new Map<string, number>();

    // How far the log stands after the actors this World holds were read.
    const mark = (world: World) => {
      for (const live of world.incarnations.values()) {
        const key = actorKey(live.actor);
        const revision = publication.revisionOf(key);

        if (current.get(key) !== revision) {
          current.set(key, revision);
          changes.push([key, revision]);
        }
      }

      return changes.length;
    };

    const at = (upTo: number) => (key: string) => {
      for (let n = upTo - 1; n >= 0; n--) {
        const change = changes[n];

        if (change !== undefined && change[0] === key) return change[1];
      }

      return 0;
    };

    // Frames whose publication has not bumped its version and revisions yet: a frame is noted at its
    // Published record, which comes before the publication writes them.
    const awaiting = new Array<{ version: number; upTo: number }>();

    // A frame's version and revisions, read now and again when its publication bumps them.
    const stamp = (world: World) => {
      const held = { version: publication.version(), upTo: mark(world) };

      awaiting.push(held);

      return held;
    };

    // The publication's bump: each frame still waiting reads its version and revisions now.
    const published = () => {
      const world = internalsOf(opened.built.runtime).driver.world();

      for (const held of awaiting.splice(0)) {
        held.version = publication.version();
        held.upTo = mark(world);
      }
    };

    return { at, stamp, published };
  };

  // A frame of one open's publication, with the world beside it at that commit when its
  // publication applied a settlement. It keeps its commit's point, never the Runtime.
  // RETURN_TYPE: the Recorded contract the frame log keeps.
  const recordFrame = (
    opened: Opened,
    revisions: ReturnType<typeof revisionLogOf>,
    tab: TabOpen,
    cause: number,
    settled: Recorded["settled"],
  ): Recorded => {
    const { runtime } = opened.built;
    const { driver, evidence, entries } = internalsOf(runtime);
    const world = driver.world();
    const machines = driver.machines;
    const stamp = revisions.stamp(world);

    const point = {
      world,
      now: driver.now(),
      get version() {
        return stamp.version;
      },
      revisionOf: (key: string) => revisions.at(stamp.upTo)(key),
      sequence: evidence.sequence(),
      machines,
      lazyEntries: entries.view(),
      secondTab: evidence.secondTab(),
    };

    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/prefer-inferred-return-types -- as a cut's read: undefined for an absent actor; an overload states its own result
    function read<R extends ActorRef>(ref: R): SnapshotOf<R> | undefined;
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/prefer-inferred-return-types -- as a cut's read: undefined for an absent actor; the implementation's result is erased and the overload states its own
    function read(ref: ActorRef): Snapshot | undefined {
      return Option.getOrUndefined(snapshotIn(world, machines, actorOf(ref)));
    }

    return {
      frame: {
        step: stepAt,
        tab,
        now: point.now,
        cause,
        // Read when asked, from the commit's point alone.
        get inspection() {
          return cutAt(point);
        },
        read,
      },
      world,
      settled,
      beside:
        settled.length === 0
          ? Option.none()
          : Option.some({
              truths: fakes.truths(),
              calls: fakes.logged(),
              batches: store.batchCount(),
              stored: store.data(),
              unsettled: runtime.unsettledWrites(),
            }),
    };
  };

  const boot = (
    tab: Tab,
    open: number,
    at: number,
    hiding: Set<(why: Hiding) => void>,
    onlineListeners: Set<() => void>,
    showListeners: Set<() => void>,
    setup: Pick<Subject, "config" | "fixtures">,
    // FLOW_STATE_ALLOW_UNKNOWN: each leading payload is checked by the Runtime's gate.
    leading: ReadonlyArray<unknown>,
  ) => {
    const opening = { name: tab.name, open };
    const baseWorld = fakes.service(opening);

    const world = Layer.succeed(
      FakeWorld,
      FakeWorld.of({
        ...baseWorld,
        registerStream: streamFakes.registerStream,
      }),
    );

    const services = Layer.provide(Layer.mergeAll(Layer.empty, ...setup.fixtures), world);
    locks.booted = true;

    const host = Host.of({
      // A booting open is shown; once it is its tab's open, its page's life says.
      hidden: () =>
        Option.exists(
          Option.fromUndefinedOr(pages.get(tab.name)),
          (p) => p.open === open && p.life !== "Shown",
        ),
      onHidden: (listener) => {
        hiding.add(listener);

        return () => void hiding.delete(listener);
      },
      sessionSeed: seedOf(opening, options.seed),
      digestKey: options.digestKey,
      freezeValues: true,
      workClock: Option.none(),
      report: (cause) =>
        void (dyingTabs.has(`${opening.name}:${opening.open}`) ? reports : late).push(cause),
    });

    // Each Owner's tasks and reports go into the trace, as this open's records.
    const opened = openPage(
      { ...setup.config, services },
      host,
      store.at(opening, () => alive(opening)),
      lockOf(opening),
      at,
      limits,
      (record, instant) => {
        clockNow = instant;
        note({
          kind: "record",
          step: stepAt,
          now: instant,
          tab: opening,
          record: traceOfOwner(record),
        });
      },
      onlineListeners,
      showListeners,
      Option.some(streamFakes.hooks),
    );

    // The first Turn or ending since this open's last publication, and the operations settled
    // since then: the next publication's frame names them.
    const unpublished = {
      cause: Option.none<number>(),
      settled: new Array<{ readonly machine: string; readonly operation: string }>(),
    };

    const revisions = revisionLogOf(opened);
    const lastTurnByActor = new Map<string, number>();
    let frameIndex = 0;
    let pendingFrame = Option.none<{ readonly frame: number; readonly cause: number }>();

    // The frame of the turns since the last one, when any ran.
    const framed = () => {
      if (Option.isNone(unpublished.cause)) return;

      const cause = unpublished.cause.value;
      unpublished.cause = Option.none();
      const settled = unpublished.settled.splice(0);

      if (
        !closingAfterFinish &&
        alive(opening) &&
        !dyingTabs.has(`${opening.name}:${opening.open}`)
      ) {
        const index = options.frames ? frames.length : frameIndex;

        frameIndex += 1;
        pendingFrame = Option.some({ frame: index, cause });

        if (options.frames) frames.push(recordFrame(opened, revisions, opening, cause, settled));
      }
    };

    // A publication whose turns showed no snapshot change still commits one frame.
    internalsOf(opened.built.runtime).evidence.onPublished(() => {
      framed();
      revisions.published();
    });

    internalsOf(opened.built.runtime).attach((e) => {
      if (closingAfterFinish) return;

      const instant = opened.now();

      clockNow = instant;
      evidence.push(e);
      note({
        kind: "record",
        step: stepAt,
        now: instant,
        tab: opening,
        record: TraceRecord.Runtime({ evidence: e }),
      });

      if (Evidence.$is("Turn")(e)) lastTurnByActor.set(actorKey(e.actor), noted.length);

      if (FRAMED.has(e._tag) && Option.isNone(unpublished.cause))
        unpublished.cause = Option.some(noted.length);

      if (Evidence.$is("Ended")(e))
        unpublished.settled.push({ machine: e.actor.machine, operation: e.operation });

      // A turn's Published record comes before the slice's work starts, so the frame holds the
      // calls and the store as the turns left them, before anything later in the step. A start
      // or a page word that runs no turn names no cause, and commits no frame.
      if (Evidence.$is("Published")(e)) framed();

      if (!Evidence.$is("Turn")(e)) return;

      if (instant !== turns.instant) Object.assign(turns, { instant, count: 0 });
      turns.count += 1;
    });

    // A leading payload is gated and staged before the bootstrap reads storage.
    for (const payload of leading) internalsOf(opened.built.runtime).hydration.hydrate(payload);

    const ready = opened.perform(opened.built.runtime.ready());

    // A boot that failed names its failure, so a Story of a refused setup reads why; a boot still
    // waiting, on a load behind a held batch, goes on once the store answers.
    if (Option.exists(ready, Exit.isFailure))
      scriptFault(
        `open ${open} of tab ${tab.name} did not boot${Option.match(
          Option.flatMap(ready, (exit) => Exit.findErrorOption(exit)),
          { onNone: () => "", onSome: (error) => `: ${String(error)}` },
        )}`,
      );

    return {
      opened,
      ledger: {
        turnForEmit: (actor) => lastTurnByActor.get(actorKey(actor)) ?? 0,
        takePendingFrame: () => {
          const current = pendingFrame;

          pendingFrame = Option.none();

          return current;
        },
      } satisfies OpenRenderLedger,
    };
  };

  // A tab's next open, shown, at the world's instant: the page's listeners are its own, and it
  // keeps the actors the Story uses there and the local actors it makes again.
  const openOf = (
    tab: Tab,
    open: number,
    kept: { readonly uses: Map<string, Use>; readonly remade: Array<Remade> },
    setup: Pick<Subject, "config" | "fixtures"> = subject,
    // FLOW_STATE_ALLOW_UNKNOWN: each leading payload is checked by the Runtime's gate.
    leading: ReadonlyArray<unknown> = [],
  ) => {
    const listeners = new Set<(why: Hiding) => void>();
    const onlineListeners = new Set<() => void>();
    const showListeners = new Set<() => void>();
    booting = Option.some({ name: tab.name, open });

    const bootedOpen = boot(
      tab,
      open,
      now,
      listeners,
      onlineListeners,
      showListeners,
      setup,
      leading,
    );

    booting = Option.none();

    const page: Page = {
      tab,
      life: "Shown",
      open,
      opened: bootedOpen.opened,
      checks: makeChecks(bootedOpen.opened),
      listeners,
      onlineListeners,
      showListeners,
      locals: 0,
      uses: kept.uses,
      remade: kept.remade,
      ledger: bootedOpen.ledger,
    };

    pages.set(tab.name, page);

    return page;
  };

  // A page's life and local count change only through its tab's entry, the run's own state.
  const setLife = (name: string, life: TabLife) => {
    const page = pages.get(name);

    if (page !== undefined) page.life = life;
  };

  const counted = (name: string) => {
    const page = pages.get(name);

    if (page !== undefined) page.locals += 1;

    return page?.locals ?? 0;
  };

  const apply = (word: WorldWord | StreamWord) => {
    if (isStreamWord(word)) {
      streamFakes.word(word);

      return;
    }

    WorldWord.$match(word, {
      storage: (w) => store.word(w.word, w.reason),
      stored: (w) => store.put(w.key, w.text),
      mutated: (w) => store.mutate(w.kind),
      control: (w) => fakes.word(w),
      wire: (w) => fakes.word(w),
      late: (w) => fakes.word(w),
      cleanup: (w) => fakes.word(w),
      network: (w) => {
        fakes.word(w);
        streamFakes.setOffline(w.word === "offline");

        if (w.word === "online")
          for (const page of pages.values())
            if (page.life !== "Gone")
              for (const listener of Array.from(page.onlineListeners)) listener();
      },
      lockLost: ({ tab }) => {
        const page = pageAt("lose", tab);

        if (!Option.exists(locks.holder, (h) => sameOpen(h, tabOf(page))))
          invalidCommand("NotHolder", `NotHolder: tab ${tab.name} holds no lock to lose`);
        locks.holder = Option.none();
      },
      locksAbsent: () => {
        if (locks.booted)
          scriptFault("LocksKnownAtBoot: Fake.locks.absent() comes before the first open");
        locks.absent = true;
      },
    });
  };

  // FLOW_STATE_ALLOW_UNKNOWN: whatever a booting open's queued attach threw.
  const drainRefusals: Array<unknown> = [];

  const queueOf = (on: Opened) => internalsOf(on.built.runtime).bootQueue;

  const pageAttach = (on: Opened, owner: string, run: () => void) =>
    queueOf(on).offer(
      BootWord.Attach({ owner, run, refused: (thrown) => void drainRefusals.push(thrown) }),
      run,
    );

  const pageWord = (on: Opened, owner: string, run: () => void) =>
    queueOf(on).offer(BootWord.Word({ owner, run }), run);

  // An ensure passes the Runtime's admission, as the public ensureActor does, with the ref's
  // context overrides; an ensure again after a reload passes it with the ones it was first given.
  // A ref carries its machine's code, so an ensure of a lazy machine, or with a lazy provider in
  // its overrides, adopts the machines the Story's refs named first.
  const attach = (on: Opened, actor: ActorId, context: Wiring) =>
    pageAttach(on, actorKey(actor), () => {
      holdNamed(
        on,
        [actor, ...[...context.values()].flatMap((slots) => [...slots.values()])],
        Option.some({ actor, overrides: context }),
      );
      on.built.driver.input(
        Input.Ensure({
          actor,
          use: Option.some("story"),
          start: "create",
          wiring: Option.some(on.built.admission.ensure(actor, context)),
        }),
      );
    });

  const holdNamed = (
    on: Opened,
    actors: ReadonlyArray<ActorId>,
    ensured: Option.Option<{ readonly actor: ActorId; readonly overrides: Wiring }>,
  ) => {
    const named = lazyNamedOf(subject.config.app);

    on.built.admission.holdNamed(
      actors.flatMap((a) => Option.toArray(Option.fromUndefinedOr(named.get(a.machine)))),
      ensured,
    );
  };

  const machineNamed = (machine: string) =>
    Option.getOrElse(
      Option.fromUndefinedOr(
        storyMachinesOf(subject.config.app).find((m) => compiledOf(m).id === machine),
      ),
      () => subjectAbsent(`create of ${machine}, which the app does not run`),
    );

  // A local actor made in an open, from its input and props: the open's first is `~1`, its next
  // `~2`, as its Runtime numbers them.
  const createIn = (page: Page, machine: string, input: Values, props: Values) => {
    const made = machineNamed(machine);
    const actor = { machine, name: `${LOCAL_PREFIX}${String(counted(page.tab.name))}` };

    pageAttach(page.opened, actorKey(actor), () =>
      page.opened.built.admission.createLocal(made, { input, props }, "story", () => undefined),
    );

    return actor;
  };

  // The tab a word names, bound to its value: a second value of a bound name is a script fault.
  const bound = (tab: Tab) => {
    const known = named.get(tab.name);

    if (known !== undefined && known !== tab)
      invalidCommand("DuplicateTab", `DuplicateTab: two tabs are named ${tab.name}`);
    named.set(tab.name, tab);

    return Option.fromUndefinedOr(pages.get(tab.name));
  };

  // The tab a page word names, checked against the tab table: its row's fault, or the tab when
  // it was ever opened.
  const rowAt = (word: PageWord, tab: Tab) => {
    const page = bound(tab);

    const row =
      TABS[word][Option.match(page, { onNone: () => "Unopened" as const, onSome: (p) => p.life })];

    if ("fault" in row) invalidCommand(row.fault, `${row.fault}: ${word} on tab ${tab.name}`);

    return page;
  };

  // The open tab a page word acts on.
  const pageAt = (word: PageWord, tab: Tab) =>
    Option.getOrElse(rowAt(word, tab), () =>
      invalidCommand("TabNotOpen", `TabNotOpen: ${word} on tab ${tab.name}`),
    );

  // The life the tab table gives a word on a tab.
  const lifeAfter = (word: PageWord, page: Page) => {
    const row = TABS[word][page.life];

    return "to" in row ? row.to : page.life;
  };

  // A tab's death: inside its Dying window the page's hidden listeners hear a pagehide (none for a
  // frozen page or a crash), and every batch the open issues meanwhile is held; no task of the
  // open runs after them. Then each held batch takes the fate word in issue order, the lost
  // acknowledgements are undone, the lock is released, and the open is gone.
  const die = (page: Page, death: Pick<Reload, "inflight" | "hide" | "lostAcked">) => {
    const open = tabOf(page);
    const openKey = `${open.name}:${open.open}`;
    store.dying(open);
    queueOf(page.opened).drop();

    if (page.life !== "Frozen" && death.hide) {
      dyingTabs.add(openKey);
      const preHide = page.opened.mark();

      for (const listener of Array.from(page.listeners)) listener("pagehide");

      page.opened.settleSince(preHide, () => page.opened.built.driver.hasPagehideCleanups());
      dyingTabs.delete(openKey);
    }

    store.fate(open, death.inflight);

    if (death.lostAcked !== undefined) store.lostAcked(open, death.lostAcked);
    store.buried(open);
    page.listeners.clear();
    page.showListeners.clear();
    page.onlineListeners.clear();
    release(open);
    setLife(page.tab.name, "Gone");
    mounts.teardownOpenSync(open);
  };

  // The next open of a tab: every actor the Story still uses there is ensured again, and every
  // local actor made again.
  const reopen = (
    page: Pick<Page, "tab" | "open" | "uses" | "remade">,
    reattach: boolean,
    // FLOW_STATE_ALLOW_UNKNOWN: each leading payload is checked by the Runtime's gate.
    leading: ReadonlyArray<unknown> = [],
  ) => {
    const next = openOf(page.tab, page.open + 1, page, subject, leading);

    if (!reattach) next.uses.clear();

    for (const { actor, context, count } of next.uses.values())
      for (let k = 0; k < count; k++) attach(next.opened, actor, context);

    for (const made of next.remade) createIn(next, made.machine, made.input, made.props);

    return next;
  };

  const steps = [...saved.steps];
  const base = saved.steps.length;

  // Every payload the run and its sources dehydrated, by label; each source run's own, by its id;
  // and the leading hydrate steps already applied with their open's boot.
  const payloads = new Map<string, Envelope>();
  const sourced = new Map<string, ReadonlyMap<string, Envelope>>();
  const leadingDone = new Set<Step>();

  // Records a step before it runs: its index, its trace record, and a fresh count of the turns of
  // its instant.
  const begin = (step: Step, tab: TabOpen) => {
    const n = steps.push(step) - 1;
    stepAt = n;
    clockNow = now;
    note({ kind: "record", step: n, now, tab, record: TraceRecord.Step({ index: n, step }) });
    Object.assign(turns, { instant: now, count: 0 });

    return n;
  };

  const livePages = () => [...pages.values()].filter((p) => p.life !== "Gone");

  // A step ends with every live open idle and no handler fault.
  const settled = (n: number) => {
    const refusals = drainRefusals.splice(0);

    if (refusals.length > 0)
      scriptFault(
        `step ${n}: queued words were refused: ${refusals.map((r) => Formatter.format(r)).join("; ")}`,
      );

    for (const page of livePages())
      if (page.life !== "Frozen" && !page.opened.idle())
        scriptFault(`step ${n} left open ${page.open} of tab ${page.tab.name} busy`);
    const [fault, ...more] = fakes.faults();

    if (fault !== undefined)
      fakeFault(fault.reason, [fault, ...more].map((f) => f.problem).join("; "));
  };

  const main = () => pages.get(DEFAULT_TAB.name) ?? scriptFault("the default tab never opened");

  // The default tab's open, when it alone lives and is quiescent: no batch held, its edge quiet,
  // open (a disposal commits no cut) and persisting (a refused load writes nothing).
  const quiescent = () => {
    const live = livePages();
    const page = live[0];

    if (live.length !== 1 || page?.tab.name !== DEFAULT_TAB.name || store.inflight().length > 0)
      return Option.none();
    const { driver } = page.opened.built;
    const world = driver.world();

    const still =
      EdgePhase.$is("Quiet")(driver.edge().phase) &&
      Life.$is("Open")(world.life) &&
      world.persistence;

    return still ? Option.some({ page, world }) : Option.none();
  };

  // After step n, the committed cut of the quiescent open, noted when its World or the store moved
  // since the last and its image or records differ from the last noted.
  const imaged = (n: number) => {
    const ready = options.images ? quiescent() : Option.none();

    if (Option.isSome(ready)) {
      const { page, world } = ready.value;

      const at = {
        world,
        landed: store.batches().filter((b) => b.status === "landed").length,
        clears: store.clears().length,
      };

      const moved = !Option.exists(
        lastImaged,
        (l) => l.world === at.world && l.landed === at.landed && l.clears === at.clears,
      );

      if (moved) {
        lastImaged = Option.some(at);
        noteCut(page, world, n);
      }
    }
  };

  // Notes a cut: the digests of its image and of the store's records then, when either moved.
  const noteCut = (page: Page, world: World, n: number) => {
    const data = store.data();
    const stored = digestOf(new Map([...data].filter(([key]) => isImageKey(key))));

    const image = digestOf(
      imageOf(page.opened.built.driver.machines, world, page.opened.now(), data),
    );

    const last = images.at(-1);

    if (last === undefined || last.image !== image || last.stored !== stored)
      images.push({ step: n + 1, tab: { name: page.tab.name, open: page.open }, image, stored });
  };

  const opening = () =>
    Option.match(from, {
      onNone: () => {
        for (const word of subject.world) apply(word);

        // A run that begins with a hydrate opens its default tab in that step, with the payloads.
        if (!Option.exists(Option.fromUndefinedOr(planned[0]), StepData.$is("hydrate")))
          openOf(DEFAULT_TAB, 1, { uses: new Map(), remade: [] });
      },
      onSome: ({ reload }) => {
        const n = begin(reload, { name: DEFAULT_TAB.name, open: saved.open });

        // The saved open is not kept: the fork's reload boots the next open over the saved world,
        // with the uses and local actors the run held there.
        store.fate({ name: DEFAULT_TAB.name, open: saved.open }, reload.inflight);
        release({ name: DEFAULT_TAB.name, open: saved.open });
        reopen(
          {
            tab: DEFAULT_TAB,
            open: saved.open,
            uses: new Map(saved.uses),
            remade: saved.remade.map((r) => ({ ...r })),
          },
          reload.reattach,
        );
        settled(n);
        imaged(n);
      },
    });

  withTraceContext(opening);

  // The default tab's Runtime is disposed once its life has left Open for good.
  const disposed = () =>
    Option.exists(Option.fromUndefinedOr(pages.get(DEFAULT_TAB.name)), (p) => {
      const { life } = p.opened.built.driver.world();

      return DISPOSED[life._tag];
    });

  // RETURN_TYPE: the exported TabLives contract, keyed by each tab's name.
  const lives = (): TabLives =>
    Object.fromEntries(
      [...pages.values()].map((p) => [p.tab.name, { life: p.life, open: p.open }]),
    );

  // The page's state now: its world at the step cut, with the fake world and store beside it.
  // RETURN_TYPE: the Moment contract a cut reads.
  const momentNow = (page: Page): Moment => ({
    world: Option.isSome(unfinished) ? page.opened.built.driver.world() : page.checks.atCut(),
    now: page.opened.now(),
    inspection: inspect(page.opened.built.runtime),
    unsettled: page.opened.built.runtime.unsettledWrites(),
    shown: page.opened.built.driver.publication.shown(),
    truths: fakes.truths(),
    log: fakes.log(),
    batches: store.batches(),
    stored: store.data(),
  });

  // A settlement frame's state, with the fake world, the store and the unsettled writes as they
  // stood at its commit: its published actors are those its World holds.
  // RETURN_TYPE: the Moment contract a cut reads.
  const momentAt = (page: Page, recorded: Recorded, beside: Beside): Moment => ({
    world: recorded.world,
    now: recorded.frame.now,
    inspection: recorded.frame.inspection,
    unsettled: beside.unsettled,
    shown: [...recorded.world.incarnations.values()].flatMap((live) =>
      Option.toArray(
        Option.map(
          snapshotIn(recorded.world, page.opened.built.driver.machines, live.actor),
          (snapshot) => [live.actor, snapshot] as const,
        ),
      ),
    ),
    truths: beside.truths,
    log: fakes.log().slice(0, beside.calls),
    batches: store.batches().slice(0, beside.batches),
    stored: beside.stored,
  });

  // RETURN_TYPE: the exported Cut contract with its overloaded read.
  const cut = (page: Page, moment: Moment = momentNow(page)): Cut => {
    const { world, truths, log, shown } = moment;
    const machines = page.opened.built.driver.machines;

    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/prefer-inferred-return-types -- the Plan's read: undefined for an absent actor; an overload states its own result
    function read<R extends ActorRef>(ref: R): SnapshotOf<R> | undefined;
    // RETURN_TYPE: an overload states its own result.
    function read<I>(endpoint: EndpointHandle<I>): ReadonlyArray<CallEntry<I>>;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/prefer-inferred-return-types -- a phantom type: it carries the type for reads and holds no value; an overload states its own result
    function read<T>(server: { readonly "~server": AnyServer; readonly "~truth"?: T }): T;
    // FLOW_STATE_ALLOW_UNKNOWN: one read answers for three kinds of target, each typed by its overload.
    // RETURN_TYPE: the implementation's result is erased; each overload states its own.
    function read(target: Target): unknown {
      if ("~endpoint" in target) {
        const { server, name } = target["~endpoint"];

        return log.filter((l) => l.server === server && l.endpoint === name).map((l) => l.entry);
      }

      if ("~server" in target) {
        const server = target["~server"];

        return truths.has(server) ? truths.get(server) : server.initial;
      }

      const actor = actorOf(target);

      return Option.getOrUndefined(snapshotIn(world, machines, actor));
    }

    return {
      now: moment.now,
      inspection: moment.inspection,
      unsettled: moment.unsettled,
      records: {
        stored: moment.stored,
        batches: moment.batches,
        loads: store.loads(),
        foreign: store.foreign(),
        images: [...images],
        clears: store.clears(),
      },
      calls: log.map((l) => ({ ...l.entry, server: l.server.name, endpoint: l.endpoint })),
      tabs: lives(),
      edge: edgeCut(world, page.opened.built.driver.edge(), moment.batches),
      published: new Map(shown.map(([actor, snapshot]) => [actorKey(actor), snapshot] as const)),
      snapshotOf: (key) =>
        Option.getOrUndefined(
          Option.flatMap(
            Option.fromUndefinedOr(shown.find(([actor]) => actorKey(actor) === key)),
            ([actor]) => snapshotIn(world, machines, actor),
          ),
        ),
      alarms: [...world.alarms.keys()],
      entity: (target, key) =>
        // SAFETY: the store's view of the target entity's record, built from the fields its own meta names.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the store keeps records erased; the cut's face restores the entity's types
        recordView(world, machines, target.id, key, Option.none()) as EntityRecordView<
          typeof target.Record.fields,
          typeof target.primaryKey,
          ReadonlyArray<keyof typeof target.Record.fields & string>
        >,
      read,
    };
  };

  // A machine Story's checkpoint also shows its subject's snapshot.
  const focused = (page: Page, at: Cut, world: World = page.opened.built.driver.world()) =>
    Option.match(subject.focus, {
      onNone: () => at,
      onSome: ({ actor, slot }) =>
        Option.match(snapshotIn(world, page.opened.built.driver.machines, actor), {
          onNone: () => at,
          onSome: (shown) =>
            Option.match(slot, {
              onNone: () => shareSnapshotBacking(shown, { ...at, ...shown }),
              onSome: (name) => ({ ...at, memory: shown.memory[name] }),
            }),
        }),
    });

  const live = (page: Page, what: string) => {
    if (DISPOSED[page.opened.built.driver.world().life._tag])
      invalidCommand("RuntimeDisposed", `${what} after disposeRuntime`);
  };

  // RETURN_TYPE: the exported View contract a source reads.
  const view = (): View => ({
    held: fakes.held(),
    calls: fakes.calls,
    writes: store.batches().map((b) => ({ status: b.status, step: b.step })),
    inflight: store.inflight(),
    disposed: disposed(),
    page: pages.get(DEFAULT_TAB.name)?.life ?? "Gone",
    uses: (actor) => main().uses.get(actorKey(actor))?.count ?? 0,
    dependents: (actor) => dependentsOf(main().opened.built.driver.world(), actor),
    lanes: () => inspect(main().opened.built.runtime).lanes,
    work: () => inspect(main().opened.built.runtime).work,
    summary: () => summaryText(stateOf(), now),
  });

  // The whole state between two steps, for the sweep's summary: each live open's life, World and
  // edge phase, the uses the run holds, the fake servers' truths, armed words and held calls, and the
  // store's records, armed words and held batches. The logs of what happened are left out: two
  // paths to one state differ there.
  const stateOf = () => {
    const servers = fakes.save();
    const saved = store.save();

    return {
      pages: livePages().map((p) => ({
        tab: p.tab.name,
        life: p.life,
        world: p.opened.built.driver.world(),
        edge: p.opened.built.driver.edge().phase,
        uses: p.uses,
      })),
      truths: new Map([...servers.truths].map(([server, truth]) => [server.name, truth])),
      pending: new Map(
        [...servers.pending].map(([key, words]) => [
          key,
          words.map((w) => (w.word === "late" ? [w.word, w.after] : [w.word, w.at])),
        ]),
      ),
      cleanups: new Map(
        [...servers.cleanups].map(([key, armed]) => [key, armed.map((a) => a.outcome)]),
      ),
      held: servers.held.map((h) => `${h.server.name}.${h.endpoint}`),
      offline: servers.offline,
      records: saved.scope.records,
      next: saved.next.map((armed) =>
        armed.word === "hold" ? [armed.word] : [armed.word, armed.reason],
      ),
      refusing: saved.refusing.length,
      flying: saved.batches.flatMap((out) =>
        out.batch.status === "held"
          ? [[out.by, out.writes.map((w) => [w.key, Option.getOrNull(w.value)])]]
          : [],
      ),
    };
  };

  // A step names an identity only of a machine the app runs, as the Story's own words check: a
  // step array may come from another app's Story.
  const own = (actor: ActorId) =>
    Object.values(subject.config.app.machines).some((e) => entryIdOf(e) === actor.machine)
      ? actor
      : foreignActorRef([id, actor.machine], actor.machine, "Story");

  // Moves every live, unfrozen open's clock to the world's instant, in tab-opening order.
  const moveClocks = () => {
    for (const page of livePages())
      if (page.life !== "Frozen") {
        const behind = now - page.opened.now();

        if (
          behind > 0 &&
          !Option.exists(page.opened.perform(TestClock.adjust(behind)), Exit.isSuccess)
        )
          scriptFault("advance did not end");
      }
  };

  // A setContext word, as a provider update: built below.
  const setContextOf = (_n: number, _actor: ActorId, _context: Values) =>
    scriptFault("setContext is not built");

  // A time word's duration in milliseconds: finite and nonnegative, else InvalidDuration before
  // time moves.
  const millisOf = (input: Duration.Input) =>
    Option.getOrElse(
      Option.filter(
        Option.map(
          Option.filter(Option.some(input), (i) => !Predicate.isNumber(i) || i >= 0),
          (i) => Option.map(Duration.fromInput(i), Duration.toMillis),
        ).pipe(Option.flatten),
        (ms) => Number.isFinite(ms) && ms >= 0,
      ),
      () =>
        invalidDuration(
          `advance by ${Formatter.format(input)}: not a finite duration of 0 or more`,
        ),
    );

  // Moves the world's time by ms: every running deadline due on the way fires at its instant.
  const moveBy = (ms: number) => {
    now += ms;
    moveClocks();
    clockNow = now;
  };

  // The default tab in the background for ms: nothing of its open fires in the window, and at its
  // end every sleep due in it wakes at that instant, in due order; other tabs move as by moveBy.
  const suspendFor = (ms: number) => {
    now += ms;

    for (const page of livePages())
      if (page.life !== "Frozen" && page.tab === DEFAULT_TAB) {
        if (!Option.exists(page.opened.resumeAt(now), Exit.isSuccess))
          scriptFault("advance did not end");
      }

    moveClocks();
    clockNow = now;
  };

  // The earliest running deadline an address matches: a schedule's due run, paused ones aside.
  const nextDeadline = (match: DeadlineMatch) => {
    const tab = Option.getOrElse(match.tab, () => DEFAULT_TAB);
    const world = pageAt("inTab", tab).opened.built.driver.world();

    const due = [...world.alarms.values()].flatMap(({ alarm, at }) =>
      Alarm.$is("Schedule")(alarm) &&
      unlessNone(match.actor, (a) => actorKey(a) === actorKey(alarm.actor)) &&
      unlessNone(match.schedule, (name) => name === scheduleNameOf(alarm.schedule)) &&
      unlessNone(match.timer, (name) => name === alarm.track.split("\u0000")[0])
        ? [at]
        : [],
    );

    return due.length === 0
      ? invalidCommand("NoDeadline", "advance({ next }) found no running deadline")
      : Math.min(...due);
  };

  // One input of a together arriving while admission is held: a send joins its actor's mailbox,
  // a world word changes truth at once, an advance moves the world's time.
  const arrive = (n: number, input: Step) => {
    const notAnInput = () =>
      scriptFault(`together holds sends, world words and advances, not ${input._tag}`);

    StepData.$match(input, {
      send: () => act(pageAt("inTab", DEFAULT_TAB), n, input),
      world: ({ words }) => {
        for (const word of words) apply(word);
      },
      advance: ({ duration }) => moveBy(millisOf(duration)),
      ensure: notAnInput,
      create: notAnInput,
      props: notAnInput,
      detach: notAnInput,
      dispose: notAnInput,
      disposeRuntime: notAnInput,
      advanceTo: notAnInput,
      advanceNext: notAnInput,
      together: notAnInput,
      setContext: notAnInput,
      reload: notAnInput,
      closeTab: notAnInput,
      openTab: notAnInput,
      inTab: notAnInput,
      hide: notAnInput,
      show: notAnInput,
      freeze: notAnInput,
      resume: notAnInput,
      checkpoint: notAnInput,
      emits: notAnInput,
      render: notAnInput,
      dehydrate: notAnInput,
      hydrate: notAnInput,
    });
  };

  // A together step: admission held in every live tab while the inputs arrive in list order, then
  // given back so the queued inputs run in arrival order and the step settles once.
  const together = (n: number, inputs: ReadonlyArray<Step>) => {
    // An input that would fault alone rejects the step before any input arrives.
    for (const input of inputs) {
      if (StepData.$is("advance")(input)) millisOf(input.duration);

      if (StepData.$is("send")(input)) live(pageAt("inTab", DEFAULT_TAB), "send");
    }

    const held = livePages().filter((p) => p.life !== "Frozen");

    for (const page of held) page.opened.built.driver.hold();

    const arrived = Result.try({
      try: () => {
        for (const input of inputs) arrive(n, input);
      },
      catch: (fault) => fault,
    });

    for (const page of held) page.opened.built.driver.admit();

    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a fault of an input rethrows once admission is given back
    if (Result.isFailure(arrived)) throw arrived.failure;
  };

  // The one frame of the step before whose publication applied a settlement of the operation.
  const settlementOf = (page: Page, step: number, op: SettledOperation) => {
    const tab = tabOf(page);

    const found = frames.flatMap((r) =>
      r.frame.step === step && sameOpen(r.frame.tab, tab)
        ? Option.toArray(r.beside).flatMap((beside) =>
            r.settled
              .filter((s) => s.machine === op.machine && s.operation === op.operation)
              .map(() => ({ recorded: r, beside })),
          )
        : [],
    );

    const [first, ...more] = found;

    if (first === undefined)
      return subjectAbsent(`no settlement of ${op.operation} in step ${String(step)}`);

    if (more.length > 0)
      ambiguousRead(
        `${String(found.length)} settlements of ${op.operation} in step ${String(step)}, at sequences ${found.map((r) => r.recorded.frame.cause).join(", ")}`,
      );

    return first;
  };

  // One actor word or read on a page: the words a scope may hold.
  const act = (page: Page, n: number, next: Step) => {
    mounts.focusOpen(tabOf(page));
    const tab = page.opened;

    StepData.$match(next, {
      ensure: ({ actor, context }) => {
        live(page, "ensure");
        own(actor);

        attach(tab, actor, context);

        const count = page.uses.get(actorKey(actor))?.count ?? 0;
        page.uses.set(actorKey(actor), { actor, context, count: count + 1 });
      },
      create: ({ machine, input, props, remade: again }) => {
        live(page, "create");
        const actor = createIn(page, machine, input, props);

        if (again) page.remade.push({ actor, machine, input, props });
      },
      props: ({ actor, patch }) => {
        live(page, "props");
        own(actor);
        const made = machineNamed(actor.machine);
        const checked = checkedProps(compiledOf(made), patch, "props");

        pageWord(tab, actorKey(actor), () =>
          tab.built.driver.offer(Input.Props({ actor, patch: checked }), "props"),
        );

        for (const r of page.remade)
          if (actorKey(r.actor) === actorKey(actor))
            r.props = Object.fromEntries(
              Object.entries({ ...r.props, ...patch }).filter(([, v]) => v !== undefined),
            );
      },
      detach: ({ actor }) => {
        live(page, "detach");
        own(actor);

        // A local actor the Story made holds the Story's use from its making.
        const used = page.uses.get(actorKey(actor));

        if (used === undefined && !actor.name.startsWith(LOCAL_PREFIX))
          invalidCommand("ActorAbsent", `detach of ${actor.name}, which the Story holds no use of`);

        if (used === undefined || used.count <= 1) page.uses.delete(actorKey(actor));
        else page.uses.set(actorKey(actor), { ...used, count: used.count - 1 });

        if (!queueOf(tab).withdrawLastAttach(actorKey(actor)))
          pageWord(tab, actorKey(actor), () =>
            tab.built.driver.input(Input.Release({ actor, use: "story" })),
          );
      },
      send: ({ actor, event }) => {
        live(page, "send");
        own(actor);

        if (!Predicate.hasProperty(event, "_tag") || !Predicate.isString(event._tag))
          return pageWord(tab, actorKey(actor), () => tab.built.driver.send(actor, "", {}));

        const { _tag, ...payload } = event;
        pageWord(tab, actorKey(actor), () => tab.built.driver.send(actor, _tag, payload));
      },
      dispose: ({ actor, how }) => {
        live(page, "dispose");
        own(actor);

        pageWord(tab, actorKey(actor), () => {
          holdNamed(tab, [actor], Option.none());

          if (how === "forget")
            tab.built.driver.offer(Input.Forget({ actor }), `forget ${actor.name}`);
          else {
            tab.built.admission.dispose(actor);
            tab.built.driver.input(Input.DisposeActor({ actor }));
          }
        });

        page.uses.delete(actorKey(actor));
      },
      checkpoint: ({ name, settled }) => {
        if (checkpoints.has(name)) scriptFault(`checkpoint ${name} twice`);

        if (settled === undefined) return void checkpoints.set(name, focused(page, cut(page)));

        const { recorded, beside } = settlementOf(page, n - 1, settled);

        checkpoints.set(
          name,
          focused(page, cut(page, momentAt(page, recorded, beside)), recorded.world),
        );
      },
      emits: ({ actor, emits }) => {
        own(actor);
        const since = told.get(actorKey(actor)) ?? 0;

        const heard = evidence
          .slice(since)
          .flatMap((e) =>
            Evidence.$is("Emitted")(e) && actorKey(e.actor) === actorKey(actor)
              ? [{ name: e.name, payload: e.payload, address: e.address }]
              : [],
          );

        told.set(actorKey(actor), evidence.length);

        const same = (h: (typeof heard)[number], want: Option.Option<(typeof emits)[number]>) =>
          Option.exists(
            want,
            (w) => h.name === w.name && h.address === w.address && sameValue(h.payload, w.payload),
          );

        if (
          heard.length !== emits.length ||
          heard.some((h, i) => !same(h, Option.fromUndefinedOr(emits.at(i))))
        )
          scriptFault(
            `step ${n}: the emits of ${actor.name} were ${Formatter.formatJson(heard)}, not ${Formatter.formatJson(emits)}`,
          );
      },
      render: () => {
        live(page, "render");
        mounts.render(
          tabOf(page),
          tab.built.driver,
          tab.built.runtime,
          page.ledger,
          renderElementOf(next),
          StepData.$is("render")(next) ? next.transition : false,
        );
      },
      disposeRuntime: () => scriptFault("a scope holds no disposeRuntime"),
      world: () => scriptFault("a scope holds no world word"),
      advance: () => scriptFault("a scope moves no clock"),
      advanceTo: () => scriptFault("a scope moves no clock"),
      advanceNext: () => scriptFault("a scope moves no clock"),
      together: () => scriptFault("a scope holds no together"),
      setContext: () => scriptFault("a scope sets no context"),
      reload: () => scriptFault("a scope holds no page word"),
      closeTab: () => scriptFault("a scope holds no page word"),
      openTab: () => scriptFault("a scope opens no other tab"),
      inTab: () => scriptFault("a scope enters no other tab"),
      hide: () => scriptFault("a scope holds no page word"),
      show: () => scriptFault("a scope holds no page word"),
      freeze: () => scriptFault("a scope holds no page word"),
      resume: () => scriptFault("a scope holds no page word"),
      dehydrate: () => scriptFault("a scope holds no dehydrate"),
      hydrate: () => scriptFault("a scope holds no hydrate"),
    });

    page.checks.afterStep();
  };

  // Captures a page's Runtime once it holds no work capture waits for, moving the run's time
  // deadline by deadline, or at `within`; the Runtime runs on.
  const dehydrateOn = (page: Page, within: Duration.Input, request: string) => {
    const ms = millisOf(within);

    if (ms <= 0) invalidDuration(`dehydrate within ${Formatter.format(within)}: not above zero`);

    const deadline = now + ms;
    const { driver } = page.opened.built;

    for (page.opened.idle(); !isSettled(driver.world()) && now < deadline; page.opened.idle()) {
      const next = Option.getOrElse(page.opened.nextSleep(), () => deadline);

      moveBy(Math.min(deadline, Math.max(next, now + 1)) - now);
    }

    return captureOf(
      driver.world(),
      driver.machines,
      page.opened.config.app,
      page.opened.config.scope ?? "",
      request,
      page.opened.now(),
    );
  };

  // A source Story run once, as one request, in a server tab of this run's world and clock: its
  // payloads by label.
  const runSource = (source: Extract<HydrateFrom, { readonly _tag: "Source" }>) => {
    const old = pages.get(SERVER_TAB.name);

    if (old !== undefined && old.life !== "Gone") die(old, { inflight: "land", hide: false });

    const page = openOf(
      SERVER_TAB,
      (old?.open ?? 0) + 1,
      { uses: new Map(), remade: [] },
      sourceSubjectOf(source),
    );

    const held = new Map<string, Envelope>();
    const request = `${source.id}#${String(page.open)}`;
    const refused = (word: string) => scriptFault(`a source Story holds no ${word} step`);

    for (const inner of source.steps) {
      StepData.$match(inner, {
        dehydrate: ({ label, within }) => void held.set(label, dehydrateOn(page, within, request)),
        hydrate: ({ from }) =>
          internalsOf(page.opened.built.runtime).hydration.hydrate(payloadOf(from)),
        advance: ({ duration }) => moveBy(millisOf(duration)),
        checkpoint: () => undefined,
        ensure: () => act(page, stepAt, inner),
        create: () => act(page, stepAt, inner),
        props: () => act(page, stepAt, inner),
        detach: () => act(page, stepAt, inner),
        send: () => act(page, stepAt, inner),
        dispose: () => act(page, stepAt, inner),
        emits: () => act(page, stepAt, inner),
        render: () => refused("render"),
        world: () => refused("world"),
        disposeRuntime: () => refused("disposeRuntime"),
        advanceTo: () => refused("advanceTo"),
        advanceNext: () => refused("advanceNext"),
        together: () => refused("together"),
        setContext: () => refused("setContext"),
        reload: () => refused("reload"),
        closeTab: () => refused("closeTab"),
        openTab: () => refused("openTab"),
        inTab: () => refused("inTab"),
        hide: () => refused("hide"),
        show: () => refused("show"),
        freeze: () => refused("freeze"),
        resume: () => refused("resume"),
      });
      page.opened.idle();
    }

    sourced.set(source.id, held);

    for (const [label, payload] of held) payloads.set(label, payload);

    return held;
  };

  // A hydrate step's payload: given, held under its label, or its source's, run at its first use.
  // FLOW_STATE_ALLOW_UNKNOWN: a payload is checked by the Runtime's gate before it is trusted.
  const payloadOf = (from: HydrateFrom) =>
    HydrateFrom.$match(from, {
      Given: ({ payload }) => payload,
      Held: ({ label }) =>
        payloads.has(label)
          ? payloads.get(label)
          : scriptFault(`hydrate("${label}"): the run holds no payload of that label`),
      Source: (source) => {
        const held = sourced.get(source.id) ?? runSource(source);

        return held.has(source.label)
          ? held.get(source.label)
          : scriptFault(`source ${source.id} dehydrated no payload ${source.label}`);
      },
    });

  // Holds each actor the payloads inserted in a page, as a hydrate boundary that stays mounted
  // does, until a consumer's first use claims it; a page still booting holds them once its boot is
  // over, in the order of its other words.
  // FLOW_STATE_ALLOW_UNKNOWN: each payload is checked by the Runtime's gate before it is trusted.
  const holdInserted = (page: Page, given: ReadonlyArray<unknown>) => {
    const { hydration } = internalsOf(page.opened.built.runtime);

    for (const payload of given)
      Option.match(
        Option.flatMap(Schema.decodeUnknownOption(Envelope)(payload), (envelope) =>
          Result.getSuccess(payloadIdOf(envelope)),
        ),
        { onNone: () => undefined, onSome: (id) => void hydration.hold(id) },
      );
  };

  // The hydrate steps leading an open from the planned step at `index`: the payloads applied
  // before its boot, those steps marked applied.
  const leadingFrom = (index: number) => {
    const leading: Array<Extract<Step, { readonly _tag: "hydrate" }>> = [];

    for (let at = index; at < planned.length; at += 1) {
      const next = planned[at];

      if (next === undefined || !StepData.$is("hydrate")(next)) break;

      leading.push(next);
    }

    const given = leading.map((h) => payloadOf(h.from));

    for (const h of leading) leadingDone.add(h);

    return given;
  };

  const step = (next: Step) => {
    const n = begin(next, { name: DEFAULT_TAB.name, open: pages.get(DEFAULT_TAB.name)?.open ?? 1 });

    const onDefault = () => act(pageAt("inTab", DEFAULT_TAB), n, next);

    StepData.$match(next, {
      ensure: onDefault,
      create: onDefault,
      props: onDefault,
      detach: onDefault,
      send: onDefault,
      dispose: onDefault,
      emits: onDefault,
      render: onDefault,
      checkpoint: onDefault,
      disposeRuntime: ({ forget }) => {
        const page = pageAt("inTab", DEFAULT_TAB);
        const slot = disposals.push(Option.none()) - 1;

        mounts.teardownOpenSync(tabOf(page));
        disposalSteps[slot] = n;
        disposalOpened[slot] = page.opened;

        page.opened.perform(
          page.opened.built.runtime
            .dispose({ forget })
            .pipe(
              Effect.onExit((exit) =>
                Effect.sync(() => void (disposals[slot] = Option.some(exit))),
              ),
            ),
        );
      },
      world: ({ words }) => {
        for (const word of words) apply(word);
      },
      advance: ({ duration, suspended }) =>
        suspended === true ? suspendFor(millisOf(duration)) : moveBy(millisOf(duration)),
      advanceTo: ({ to }) =>
        moveBy(
          Number.isFinite(to) && to >= now
            ? to - now
            : invalidDuration(`advance to ${String(to)}, before now (${String(now)})`),
        ),
      advanceNext: ({ next: match }) => moveBy(Math.max(0, nextDeadline(match) - now)),
      together: ({ steps: inputs }) => together(n, inputs),
      setContext: ({ actor, context }) => setContextOf(n, actor, context),
      reload: (reload) => {
        const page = pageAt("reload", reload.tab);
        die(page, reload);
        const leading = reload.tab === DEFAULT_TAB ? leadingFrom(n - base + 1) : [];
        holdInserted(reopen(page, reload.reattach, leading), leading);
      },
      dehydrate: ({ label, within }) =>
        void payloads.set(label, dehydrateOn(pageAt("inTab", DEFAULT_TAB), within, id)),
      hydrate: ({ from }) => {
        if (leadingDone.delete(next)) return;

        if (!pages.has(DEFAULT_TAB.name)) {
          const leading = leadingFrom(n - base);
          leadingDone.delete(next);
          const page = openOf(DEFAULT_TAB, 1, { uses: new Map(), remade: [] }, subject, leading);
          holdInserted(page, leading);

          return;
        }

        const page = pageAt("inTab", DEFAULT_TAB);
        const payload = payloadOf(from);
        internalsOf(page.opened.built.runtime).hydration.hydrate(payload);
        holdInserted(page, [payload]);
      },
      closeTab: (death) => {
        die(pageAt("closeTab", death.tab), death);
      },
      // A tab's first open, or its next once it closed: shown, holding only what its steps ensure.
      openTab: ({ tab, steps: inner }) => {
        const old = rowAt("openTab", tab);

        const page = openOf(
          tab,
          Option.match(old, { onNone: () => 1, onSome: (p) => p.open + 1 }),
          { uses: new Map(), remade: [] },
        );

        for (const s of inner) act(page, n, s);
      },
      inTab: ({ tab, steps: inner }) => {
        const page = pageAt("inTab", tab);

        for (const s of inner) act(page, n, s);
      },
      // A hide calls every hidden listener of the open at once, as the page's events do; a
      // persisted one, a bfcache navigation, then calls them with pagehide.
      hide: ({ tab, persisted }) => {
        const page = pageAt("hide", tab);
        setLife(page.tab.name, lifeAfter("hide", page));

        for (const listener of Array.from(page.listeners)) listener("hidden");

        if (persisted) for (const listener of Array.from(page.listeners)) listener("pagehide");
      },
      // A persisted show, a page restored from the bfcache, calls every pageshow listener.
      show: ({ tab, persisted }) => {
        const page = pageAt("show", tab);
        setLife(page.tab.name, lifeAfter("show", page));

        if (persisted) for (const listener of Array.from(page.showListeners)) listener();
      },
      // A frozen page runs no task and its clock stands still; it hears neither word.
      freeze: ({ tab }) => {
        const page = pageAt("freeze", tab);
        setLife(page.tab.name, lifeAfter("freeze", page));
      },
      resume: ({ tab }) => {
        const page = pageAt("resume", tab);
        setLife(page.tab.name, lifeAfter("resume", page));
        moveClocks();
      },
    });

    return n;
  };

  // A step's end: every live open idle and no handler fault, its cut noted and its drift checked.
  const close = (n: number, next: Step) => {
    settled(n);
    imaged(n);

    for (const page of livePages()) {
      if (page.life !== "Frozen") {
        page.checks.afterStep();

        if (!options.lenient && Option.isNone(unfinished)) {
          checkPublicationDrift(
            page.opened,
            tabOf(page),
            n,
            TraceRecord.Step({ index: n, step: next }),
            (drift) => void drifts.push(drift),
          );
        }
      }
    }
  };

  // Runs part of a step: a limit reached leaves the run unfinished; any other fault rethrows with
  // where the run stood.
  // RETURN_TYPE: none when the run is or becomes unfinished.
  const guarded = <A>(part: () => A): Option.Option<A> => {
    if (Option.isSome(unfinished)) return Option.none();

    const ran = Result.try({
      try: () => withTraceContext(part),
      catch: (fault) => fault,
    });

    if (Result.isSuccess(ran)) return Option.some(ran.success);

    if (ran.failure instanceof LimitReached) {
      unfinished = Option.some(ran.failure.reason);

      return Option.none();
    }

    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- rethrows contextualized StoryScriptFault or FlowError synchronously
    throw ran.failure;
  };

  const runStep = (next: Step) =>
    void Option.map(
      guarded(() => step(next)),
      (n) => guarded(() => close(n, next)),
    );

  // Settles every live, unfrozen open once more: how many tasks ran, and whether anything ran or
  // was recorded.
  const settleAll = () => {
    const before = noted.length;
    let tasks = 0;

    for (const page of livePages()) if (page.life !== "Frozen") tasks += page.opened.settle();

    return { tasks, moved: tasks > 0 || noted.length !== before };
  };

  // RETURN_TYPE: recursive across openTab and inTab inner steps.
  const containsRenderStep = (next: Step): boolean =>
    StepData.$match(next, {
      render: () => true,
      openTab: (s) => s.steps.some(containsRenderStep),
      inTab: (s) => s.steps.some(containsRenderStep),
      ensure: () => false,
      create: () => false,
      props: () => false,
      detach: () => false,
      send: () => false,
      dispose: () => false,
      disposeRuntime: () => false,
      world: () => false,
      advance: () => false,
      advanceTo: () => false,
      advanceNext: () => false,
      together: () => false,
      setContext: () => false,
      reload: () => false,
      closeTab: () => false,
      hide: () => false,
      show: () => false,
      freeze: () => false,
      resume: () => false,
      checkpoint: () => false,
      dehydrate: () => false,
      hydrate: () => false,
      emits: () => false,
    });

  const stepTargetTab = (next: Step) => {
    const pageFor = (tab: Tab) => Option.map(Option.fromUndefinedOr(pages.get(tab.name)), tabOf);
    const onDefault = () => pageFor(DEFAULT_TAB);
    const onOwnTab = (s: { readonly tab: Tab }) => pageFor(s.tab);
    const none = () => Option.none<TabOpen>();

    return StepData.$match(next, {
      ensure: onDefault,
      create: onDefault,
      props: onDefault,
      detach: onDefault,
      send: onDefault,
      dispose: onDefault,
      emits: onDefault,
      render: onDefault,
      checkpoint: onDefault,
      disposeRuntime: onDefault,
      dehydrate: onDefault,
      hydrate: onDefault,
      reload: onOwnTab,
      closeTab: onOwnTab,
      hide: onOwnTab,
      show: onOwnTab,
      freeze: onOwnTab,
      resume: onOwnTab,
      world: none,
      advance: none,
      advanceTo: none,
      advanceNext: none,
      together: none,
      setContext: none,
      openTab: none,
      inTab: none,
    });
  };

  const adjustPageClock = (page: Page) => {
    const behind = now - page.opened.now();

    if (behind > 0 && !Option.exists(page.opened.perform(TestClock.adjust(behind)), Exit.isSuccess))
      scriptFault("advance did not end");
  };

  const moveClocksForReact = async () => {
    for (const page of livePages()) {
      if (page.life === "Frozen" || Option.isSome(unfinished)) continue;

      const open = tabOf(page);

      if (mounts.hasMount(open)) {
        await mounts.runOpenInAct(Option.some(open), async () =>
          guarded(() => adjustPageClock(page)),
        );
      } else {
        guarded(() => adjustPageClock(page));
      }
    }
  };

  const runResumeAtMainInReact = async () => {
    const target = livePages().find((p) => p.life !== "Frozen" && p.tab === DEFAULT_TAB);

    if (target === undefined) return;

    const resumeMain = () => {
      if (!Option.exists(target.opened.resumeAt(now), Exit.isSuccess))
        scriptFault("advance did not end");
    };

    const open = tabOf(target);

    if (mounts.hasMount(open))
      await mounts.runOpenInAct(Option.some(open), async () => guarded(resumeMain));
    else guarded(resumeMain);
  };

  const finishReactTimeStep = async (n: number, next: Step) => {
    await moveClocksForReact();
    clockNow = now;
    await settleDrainingInAct();
    await mounts.closeDisposedWindows();
    guarded(() => close(n, next));
  };

  const runAdvanceDraining = async (next: Extract<Step, { readonly _tag: "advance" }>) => {
    const n = guarded(() => {
      const index = begin(next, {
        name: DEFAULT_TAB.name,
        open: pages.get(DEFAULT_TAB.name)?.open ?? 1,
      });

      now += millisOf(next.duration);

      return index;
    });

    if (Option.isNone(n)) return;

    if (next.suspended === true) await runResumeAtMainInReact();

    await finishReactTimeStep(n.value, next);
  };

  const runAdvanceToDraining = async (next: Extract<Step, { readonly _tag: "advanceTo" }>) => {
    const n = guarded(() => {
      const index = begin(next, {
        name: DEFAULT_TAB.name,
        open: pages.get(DEFAULT_TAB.name)?.open ?? 1,
      });

      const ms =
        Number.isFinite(next.to) && next.to >= now
          ? next.to - now
          : invalidDuration(`advance to ${String(next.to)}, before now (${String(now)})`);

      now += ms;

      return index;
    });

    if (Option.isNone(n)) return;

    await finishReactTimeStep(n.value, next);
  };

  const runAdvanceNextDraining = async (next: Extract<Step, { readonly _tag: "advanceNext" }>) => {
    const n = guarded(() => {
      const index = begin(next, {
        name: DEFAULT_TAB.name,
        open: pages.get(DEFAULT_TAB.name)?.open ?? 1,
      });

      now += Math.max(0, nextDeadline(next.next) - now);

      return index;
    });

    if (Option.isNone(n)) return;

    await finishReactTimeStep(n.value, next);
  };

  const runResumeDraining = async (next: Extract<Step, { readonly _tag: "resume" }>) => {
    const n = guarded(() => {
      const index = begin(next, {
        name: DEFAULT_TAB.name,
        open: pages.get(DEFAULT_TAB.name)?.open ?? 1,
      });

      const page = pageAt("resume", next.tab);
      setLife(page.tab.name, lifeAfter("resume", page));

      return index;
    });

    if (Option.isNone(n)) return;

    await finishReactTimeStep(n.value, next);
  };

  const arriveInReact = (n: number, input: Step) => {
    const syncArrive = async () => {
      guarded(() => arrive(n, input));
    };

    return StepData.$match(input, {
      advance: async ({ duration }) => {
        guarded(() => {
          now += millisOf(duration);
        });
        await moveClocksForReact();
        clockNow = now;
      },
      send: async () => {
        const mainPage = pageAt("inTab", DEFAULT_TAB);
        const open = tabOf(mainPage);

        if (mounts.hasMount(open)) {
          await mounts.runOpenInAct(Option.some(open), async () =>
            guarded(() => act(mainPage, n, input)),
          );
        } else {
          guarded(() => act(mainPage, n, input));
        }
      },
      world: syncArrive,
      ensure: syncArrive,
      create: syncArrive,
      props: syncArrive,
      detach: syncArrive,
      dispose: syncArrive,
      disposeRuntime: syncArrive,
      advanceTo: syncArrive,
      advanceNext: syncArrive,
      together: syncArrive,
      setContext: syncArrive,
      reload: syncArrive,
      closeTab: syncArrive,
      openTab: syncArrive,
      inTab: syncArrive,
      hide: syncArrive,
      show: syncArrive,
      freeze: syncArrive,
      resume: syncArrive,
      checkpoint: syncArrive,
      emits: syncArrive,
      render: syncArrive,
      dehydrate: syncArrive,
      hydrate: syncArrive,
    });
  };

  const runTogetherDraining = async (next: Extract<Step, { readonly _tag: "together" }>) => {
    const prepared = guarded(() => {
      const n = begin(next, {
        name: DEFAULT_TAB.name,
        open: pages.get(DEFAULT_TAB.name)?.open ?? 1,
      });

      for (const input of next.steps) {
        if (StepData.$is("advance")(input)) millisOf(input.duration);

        if (StepData.$is("send")(input)) live(pageAt("inTab", DEFAULT_TAB), "send");
      }

      const held = livePages().filter((p) => p.life !== "Frozen");

      for (const page of held) page.opened.built.driver.hold();

      return { n, held };
    });

    if (Option.isNone(prepared)) return;

    const { n, held } = prepared.value;

    for (const input of next.steps) {
      if (Option.isSome(unfinished)) break;

      await arriveInReact(n, input);
    }

    for (const page of held) {
      const open = tabOf(page);

      if (mounts.hasMount(open)) {
        await mounts.runOpenInAct(Option.some(open), async () => {
          page.opened.built.driver.admit();
        });
      } else {
        page.opened.built.driver.admit();
      }
    }

    await settleDrainingInAct();
    await mounts.closeDisposedWindows();
    guarded(() => close(n, next));
  };

  const reactScopeRunner = (next: Step) =>
    StepData.$match(next, {
      openTab: (s) => Option.some(() => runScopeDraining(s)),
      inTab: (s) => Option.some(() => runScopeDraining(s)),
      advance: (s) => Option.some(() => runAdvanceDraining(s)),
      advanceTo: (s) => Option.some(() => runAdvanceToDraining(s)),
      advanceNext: (s) => Option.some(() => runAdvanceNextDraining(s)),
      resume: (s) => Option.some(() => runResumeDraining(s)),
      together: (s) => Option.some(() => runTogetherDraining(s)),
      render: () => Option.none(),
      ensure: () => Option.none(),
      create: () => Option.none(),
      props: () => Option.none(),
      detach: () => Option.none(),
      send: () => Option.none(),
      dispose: () => Option.none(),
      disposeRuntime: () => Option.none(),
      world: () => Option.none(),
      setContext: () => Option.none(),
      reload: () => Option.none(),
      closeTab: () => Option.none(),
      hide: () => Option.none(),
      show: () => Option.none(),
      freeze: () => Option.none(),
      checkpoint: () => Option.none(),
      dehydrate: () => Option.none(),
      hydrate: () => Option.none(),
      emits: () => Option.none(),
    });

  // Gives the microtask queue its turns, settling after each, until QUIET_HOPS hops in a row move
  // nothing. Its tasks and hops share the settle cap: past it the run ends unfinished with reason
  // Settle. No macrotask is awaited.
  const drained = async () => {
    let spent = 0;
    let anyMoved = false;

    for (let quiet = 0; quiet < QUIET_HOPS && Option.isNone(unfinished);) {
      await microtaskTurn();

      const settled = guarded(() => {
        const ran = settleAll();
        spent += 1 + ran.tasks;

        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- caught at the step boundary as an unfinished run
        if (spent > SETTLE_CAP) throw new LimitReached("Settle");

        return ran.moved;
      });

      const moved = Option.exists(settled, (value) => value);

      if (moved) anyMoved = true;

      quiet = moved ? 0 : quiet + 1;
    }

    return anyMoved;
  };

  // Whether a live, unfrozen open has a task queued: read without settling, once per hop.
  const queued = () => {
    for (const page of pages.values())
      if (page.life !== "Gone" && page.life !== "Frozen" && page.opened.mark() > 0) return true;

    return false;
  };

  const drainOnePage = async (page: Page, spentBefore: number) => {
    let anyMoved = false;
    let spent = spentBefore;

    for (let quiet = 0; quiet < QUIET_HOPS && Option.isNone(unfinished);) {
      await microtaskTurn();

      const settled = guarded(() => {
        const before = noted.length;
        const tasks = page.life === "Frozen" || page.life === "Gone" ? 0 : page.opened.settle();
        const moved = tasks > 0 || noted.length !== before;
        spent += 1 + tasks;

        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- caught at the step boundary as an unfinished run
        if (spent > SETTLE_CAP) throw new LimitReached("Settle");

        return moved;
      });

      const moved = Option.exists(settled, (value) => value);

      if (moved) anyMoved = true;

      quiet = moved ? 0 : quiet + 1;
    }

    return { moved: anyMoved, spent };
  };

  const runOverLivePagesInReact = async (stepPage: (page: Page) => Promise<boolean>) => {
    const targets = livePages().filter((p) => p.life !== "Frozen");
    let movedAny = false;

    for (const page of targets) {
      if (Option.isSome(unfinished)) break;

      const open = tabOf(page);

      const moved = mounts.hasMount(open)
        ? await mounts.runOpenInAct(Option.some(open), () => stepPage(page))
        : await stepPage(page);

      if (moved) movedAny = true;
    }

    return { hadTargets: targets.length > 0, movedAny };
  };

  const settleCycleInReact = async (spent: number) => {
    let nextSpent = spent;

    const { hadTargets, movedAny } = await runOverLivePagesInReact(async (page) => {
      const res = await drainOnePage(page, nextSpent);
      nextSpent = res.spent;

      return res.moved;
    });

    const fallbackMoved = hadTargets ? false : await drained();

    return { spent: nextSpent, moved: movedAny || fallbackMoved };
  };

  const settleDrainingInAct = async () => {
    if (!mounts.hasActiveMounts()) return void (await drained());

    let spent = 0;

    for (let cycle = 0; cycle < SETTLE_CAP && Option.isNone(unfinished); cycle += 1) {
      const beforeNoted = noted.length;
      const cycleResult = await settleCycleInReact(spent);
      spent = cycleResult.spent;

      if (!cycleResult.moved && noted.length === beforeNoted && !queued()) break;
    }
  };

  const openScopeForDraining = (next: Extract<Step, { readonly _tag: "openTab" | "inTab" }>) =>
    guarded(() => {
      const n = begin(next, {
        name: DEFAULT_TAB.name,
        open: pages.get(DEFAULT_TAB.name)?.open ?? 1,
      });

      if (StepData.$is("openTab")(next)) {
        const old = rowAt("openTab", next.tab);

        return {
          n,
          page: openOf(
            next.tab,
            Option.match(old, { onNone: () => 1, onSome: (p) => p.open + 1 }),
            { uses: new Map(), remade: [] },
          ),
          steps: next.steps,
        };
      }

      return { n, page: pageAt("inTab", next.tab), steps: next.steps };
    });

  const runScopeDraining = async (next: Extract<Step, { readonly _tag: "openTab" | "inTab" }>) => {
    const opened = openScopeForDraining(next);

    if (Option.isNone(opened)) return;

    const { n, page, steps: innerSteps } = opened.value;

    for (const inner of innerSteps) {
      if (Option.isSome(unfinished)) break;

      const open = tabOf(page);

      if (mounts.hasMount(open) || containsRenderStep(inner)) {
        await mounts.runOpenInAct(Option.some(open), async () =>
          guarded(() => act(page, n, inner)),
        );
      } else {
        guarded(() => act(page, n, inner));
      }

      await settleDrainingInAct();
    }

    await mounts.closeDisposedWindows();
    guarded(() => close(n, next));
  };

  // A step that drains microtasks too: a fiber a Promise resumes within the drain ends inside the
  // step that made the Promise; a later one ends in the next step's drain.
  const runStepDraining = async (next: Step) => {
    if (containsRenderStep(next)) await mounts.prepare();

    const reactActive = mounts.hasActiveMounts() || containsRenderStep(next);

    if (reactActive) {
      const scope = reactScopeRunner(next);

      if (Option.isSome(scope)) return await scope.value();

      const targetTab = stepTargetTab(next);
      const shouldRunInAct = containsRenderStep(next) || Option.exists(targetTab, mounts.hasMount);

      const n = shouldRunInAct
        ? await mounts.runOpenInAct(targetTab, async () => guarded(() => step(next)))
        : guarded(() => step(next));

      await settleDrainingInAct();
      await mounts.closeDisposedWindows();

      if (Option.isSome(n)) guarded(() => close(n.value, next));

      return;
    }

    const n = guarded(() => step(next));

    if (Option.isNone(n)) return;

    await drained();
    guarded(() => close(n.value, next));
  };

  const drainEndWith = async (hasWork: () => boolean, flush: () => void) => {
    const at = noted.length;
    let moved = false;

    for (let hop = 0; hop < SETTLE_CAP && Option.isNone(unfinished); hop += 1) {
      await microtaskTurn();

      if (noted.length !== at || hasWork()) {
        moved = true;
        guarded(flush);
      }
    }

    if (moved) lateAtEnd = Option.some(at);

    return moved;
  };

  const drainEndOnce = () => drainEndWith(queued, settleAll);

  const drainEndForPage = (page: Page) =>
    drainEndWith(
      () => page.life !== "Frozen" && page.life !== "Gone" && page.opened.mark() > 0,
      () => {
        if (page.life !== "Frozen" && page.life !== "Gone") page.opened.settle();
      },
    );

  // After the last step, a Promise still pending gets the settle cap's hops to end; the first
  // record it leaves is kept, and the run reports it, never drops it.
  const drainedAtEnd = async () => {
    if (Option.isSome(unfinished)) return;

    if (!mounts.hasActiveMounts()) return void (await drainEndOnce());

    for (let cycle = 0; cycle < SETTLE_CAP && Option.isNone(unfinished); cycle += 1) {
      const { hadTargets, movedAny } = await runOverLivePagesInReact(drainEndForPage);
      const moved = hadTargets ? movedAny : await drainEndOnce();

      if (!moved && !queued()) break;
    }
  };

  // RETURN_TYPE: the exported Saved contract a fork starts from.
  const save = (): Saved => {
    const page = main();

    if (pages.size > 1 || page.life === "Gone")
      scriptFault("a fork keeps one live tab: this run opened another or closed its own");

    return {
      servers: fakes.save(),
      store: store.save(),
      uses: new Map(page.uses),
      evidence: [...evidence],
      noted: [...noted],
      checkpoints: new Map(checkpoints),
      steps: [...steps],
      open: page.open,
      now,
      told: new Map(told),
      remade: page.remade.map((r) => ({ ...r })),
      locks: { absent: locks.absent, holder: locks.holder },
      disposals: [...disposals],
      images: [...images],
      frames: [...frames],
      reports: [...reports],
    };
  };

  const disposalLeftIssueAt = (
    idx: number,
    exitOpt: Option.Option<Exit.Exit<unknown, unknown>>,
    dStep: number,
    evList: ReadonlyArray<TraceRecord>,
    fallbackTab: TabOpen,
  ) => {
    if (Option.isNone(exitOpt)) {
      return disposalOpened[idx]?.built.driver.world().life._tag === "Disposed"
        ? Option.some({
            step: dStep,
            tab: fallbackTab,
            evidence: evList,
            summary: "left running task on disposal past disposal bound",
          } satisfies LeftIssue)
        : Option.none<LeftIssue>();
    }

    const exit = exitOpt.value;

    if (!Exit.isFailure(exit)) return Option.none<LeftIssue>();

    const err = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

    const hasLeftDiag =
      err instanceof FlowError &&
      err.diagnostics.some((d) => d.code === "CleanupFailed" || d.code === "ReleaseOverdue");

    return hasLeftDiag
      ? Option.some({
          step: dStep,
          tab: fallbackTab,
          evidence: evList,
          summary: `left cleanup/task on disposal (${Cause.pretty(exit.cause)})`,
        } satisfies LeftIssue)
      : Option.none<LeftIssue>();
  };

  const collectCleanupLeft = (builtTrace: Trace, fallbackTab: TabOpen) => {
    const leftIssues: Array<LeftIssue> = [];
    const lastStep = Math.max(0, steps.length - 1);
    const traceTail = builtTrace.events.slice(-3).map((e) => e.record);

    for (const [idx, exitOpt] of disposals.entries()) {
      const dStep = disposalSteps[idx] ?? lastStep;

      const stepRecords = builtTrace.events
        .filter((e) => e.step === dStep || e.step === dStep + 1)
        .map((e) => e.record);

      const evList = stepRecords.length > 0 ? stepRecords : traceTail;
      const issue = disposalLeftIssueAt(idx, exitOpt, dStep, evList, fallbackTab);

      if (Option.isSome(issue)) leftIssues.push(issue.value);
    }

    for (const cause of late) {
      leftIssues.push({
        step: lastStep,
        tab: fallbackTab,
        evidence: traceTail,
        summary: `cleanups failed after dispose stopped waiting for them: ${Cause.pretty(cause)}`,
      });
    }

    return leftIssues;
  };

  const disposeLiveTabForCleanup = (
    page: Page,
    lastStep: number,
    traceTail: ReadonlyArray<TraceRecord>,
    boundMs: number,
    into: Array<LeftIssue>,
  ) => {
    if (DISPOSED[page.opened.built.driver.world().life._tag]) return;

    let exit = page.opened.perform(page.opened.built.runtime.dispose({ forget: false }));

    if (Option.isNone(exit) && page.life !== "Frozen") {
      page.opened.perform(TestClock.adjust(boundMs));
      exit = page.opened.perform(page.opened.built.runtime.dispose({ forget: false }));
    }

    if (Option.isNone(exit)) {
      into.push({
        step: lastStep,
        tab: tabOf(page),
        evidence: traceTail,
        summary: `left running task past disposal bound on tab ${page.tab.name}`,
      });

      return;
    }

    if (!Exit.isFailure(exit.value)) return;

    const err = Option.getOrUndefined(Cause.findErrorOption(exit.value.cause));

    if (
      err instanceof FlowError &&
      err.diagnostics.some((d) => d.code === "CleanupFailed" || d.code === "ReleaseOverdue")
    ) {
      into.push({
        step: lastStep,
        tab: tabOf(page),
        evidence: traceTail,
        summary: `cleanup left on end of tab ${page.tab.name}: ${Cause.pretty(exit.value.cause)}`,
      });
    }
  };

  const closeRemainingTabsForCleanupCheck = (
    builtTrace: Trace,
    fallbackTab: TabOpen,
    into: Array<LeftIssue>,
  ) => {
    if (Option.isSome(unfinished)) return;

    closingAfterFinish = true;
    const lateBefore = late.length;
    const lastStep = Math.max(0, steps.length - 1);
    const traceTail = builtTrace.events.slice(-2).map((e) => e.record);
    const boundMs = Duration.toMillis(RuntimeDefaults.disposalBound);

    for (const page of livePages()) {
      mounts.teardownOpenSync(tabOf(page));
      disposeLiveTabForCleanup(page, lastStep, traceTail, boundMs, into);
    }

    for (const cause of late.slice(lateBefore)) {
      into.push({
        step: lastStep,
        tab: fallbackTab,
        evidence: traceTail,
        summary: `cleanups failed after dispose stopped waiting for them: ${Cause.pretty(cause)}`,
      });
    }
  };

  // RETURN_TYPE: the Drawn contract keeps the checkpoints' names.
  const finish = (): Drawn<Names> => {
    const unusedMsgs = [...fakes.unused(), ...store.unused()];
    const unusedSteps = [...fakes.unusedAt(), ...store.unusedAt()];

    // SAFETY: a Story's own steps hold one checkpoint word per name its type collected as Names, each taken once (checked above); a run of other steps is typed with string Names.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion, lint-bomb/no-object-iteration-result-cast -- the checkpoints the steps named, keyed by name
    const checked = Object.fromEntries(checkpoints) as StoryRun<Names>["checkpoints"];

    // The end's cut reads the default tab, or the last tab opened once it is gone.
    const last = Option.getOrElse(
      Option.fromUndefinedOr(livePages().at(0)),
      () => [...pages.values()].at(-1) ?? main(),
    );

    const builtTrace = buildTrace({
      end: Option.some({ step: stepAt, now: clockNow }),
      failure: Option.none(),
    });

    const disposeExits = disposals.flatMap((exit) => Option.toArray(exit));
    const endCut = cut(last);

    const runRecord: StoryRun<Names> = {
      steps,
      evidence,
      checkpoints: checked,
      end: endCut,
      frames: frames.map((r) => r.frame),
      tabs: lives(),
      trace: builtTrace,
      disposals: disposeExits,
      reports,
      payloads: Object.fromEntries(payloads),
    };

    const leftIssues = collectCleanupLeft(builtTrace, tabOf(last));

    const pendingIssues = Option.toArray(
      Option.map(lateAtEnd, (at) => ({
        summary: `a Promise was still pending at the run's end: its ending landed after the last step, from trace sequence ${String(at)}`,
        step: Math.max(0, steps.length - 1),
        tab: tabOf(last),
        evidence: noted.slice(at).flatMap((n) => (n.kind === "record" ? [n.record] : [])),
      })),
    );

    closeRemainingTabsForCleanupCheck(builtTrace, tabOf(last), leftIssues);

    const unusedEntries = unusedMsgs.map((summary, idx) => ({
      step: Math.max(0, unusedSteps[idx] ?? 0),
      tab: tabOf(last),
      summary,
      at: summary.startsWith("storage") ? "storage" : "world",
    }));

    attachRunToolingMeta(runRecord, {
      compiled: compiledStory,
      unused: unusedEntries,
      left: leftIssues,
      pending: pendingIssues,
      drifts,
      unfinished,
      horizon: Option.none(),
    });

    return {
      run: runRecord,
      unused: unusedSteps,
    };
  };

  return {
    step: runStep,
    stepDraining: runStepDraining,
    drainedAtEnd,
    stopped: () => Option.isSome(unfinished),
    view,
    save: () => withTraceContext(save),
    finish: () => withTraceContext(finish),
    unmount: () => mounts.unmountAll(),
    teardown: () => mounts.teardownAll(),
  };
};

/**
 * Runs a subject over the steps a source gives, one at a time, each after the source has read the
 * run's view; skipped draws leave no step.
 */
// RETURN_TYPE: the Drawn contract keeps the checkpoints' names.
export const runFrom = <Names extends string>(
  subject: Subject,
  id: string,
  source: Source,
  options: Options,
): Drawn<Names> => {
  const started = startRun<Names>(subject, id, options, Option.none());

  for (
    let pulled = source(started.view());
    pulled !== "done" && !started.stopped();
    pulled = source(started.view())
  ) {
    if (pulled !== "skip") started.step(pulled);
  }

  return started.finish();
};

/**
 * Runs a reload from a saved world, then the steps after it, each draining as `run()`'s do,
 * evaluating its verdict (inheriting `off` and `runRules`, dropping `expectBroken` per Host/Rules
 * spec).
 */
// RETURN_TYPE: the exported StoryRun contract, its checkpoint names erased as any run of other steps.
export const runForked = async (
  subject: Subject,
  id: string,
  saved: Saved,
  reload: Reload,
  rest: ReadonlyArray<Step>,
): Promise<StoryRun> => {
  const started = startRun(
    subject,
    id,
    { seed: Option.none(), lenient: false, images: false, frames: true, digestKey: processKey },
    Option.some({ saved, reload }),
    rest,
  );

  const ran = await drainedSteps(started, rest);

  const verdict = judgeAndRecord(
    ran,
    subject.runRules,
    { expectBroken: [], off: subject.off.ids },
    subject.off.all,
  );

  if (!passedVerdict(verdict)) {
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a fork rejects StoryFailed when its verdict does not pass
    throw new StoryFailed({ verdict, run: ran });
  }

  return ran;
};

/**
 * Why a run may fail: a broken verdict (`StoryFailed`), a script fault (`StoryScriptFault`), or an
 * ensure/dispose refused with `FlowError`.
 */
export type RunFault = StoryFailed | StoryFault | FlowError;

const flowFaultMeta = new WeakMap<
  FlowError,
  { readonly step: number; readonly now: number; readonly trace: Trace }
>();

export type RunFaultDetails = {
  readonly kind: "StoryFailed" | StoryFault["_tag"] | "FlowError";
  readonly code: string;
  readonly summary: string;
  readonly step: Option.Option<number>;
  readonly now: Option.Option<number>;
  readonly trace: Option.Option<Trace>;
};

/**
 * Structured failure metadata extracted from any {@link RunFault}: its tag/code, summary,
 * optional failing step index, virtual clock milliseconds and partial trace.
 */
// RETURN_TYPE: explicit RunFaultDetails contract keeps uniform Option shapes across all fault kinds.
export const runFaultDetails = (fault: RunFault): RunFaultDetails => {
  if (fault instanceof StoryFailed) {
    const first = fault.verdict.broken[0];

    return {
      kind: "StoryFailed",
      code: "StoryFailed",
      summary: fault.message,
      step: first === undefined ? Option.none() : Option.some(first.step),
      now: Option.none(),
      trace: Option.some(fault.run.trace),
    };
  }

  if (isStoryFault(fault))
    return {
      kind: fault._tag,
      code: "reason" in fault ? `${fault._tag} ${fault.reason}` : fault._tag,
      summary: fault.problem,
      step: fault.step,
      now: fault.now,
      trace: fault.trace,
    };

  const meta = flowFaultMeta.get(fault);

  return {
    kind: "FlowError",
    code: fault.code,
    summary: fault.diagnostics[0].summary,
    step: meta === undefined ? Option.none() : Option.some(meta.step),
    now: meta === undefined ? Option.none() : Option.some(meta.now),
    trace: meta === undefined ? Option.none() : Option.some(meta.trace),
  };
};

/**
 * Runs part of a run as an Effect: a failed verdict or script fault fails it, an ensure or dispose
 * the Runtime refuses fails it with that FlowError; anything else thrown fails it as
 * StoryScriptFault.
 */
export const attempt = <A>(part: () => A) => Effect.try({ try: part, catch: runFaultOf });

/**
 * A run part that drains, as an Effect failing with the run's fault.
 */
export const attemptDraining = <A>(part: () => Promise<A>) =>
  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: a run's drain yields to the microtask queue, so a run part is a Promise
  Effect.tryPromise({ try: part, catch: runFaultOf });

// A run's fault as it rejects: a verdict, a Story error or a refusal as thrown; anything else as
// StoryScriptFault.
// FLOW_STATE_ALLOW_UNKNOWN: whatever a run threw.
// RETURN_TYPE: the RunFault union a run rejects with.
const runFaultOf = (fault: unknown): RunFault =>
  fault instanceof StoryFailed || isStoryFault(fault) || fault instanceof FlowError
    ? fault
    : new StoryScriptFault({
        problem: `the run threw: ${String(fault)}`,
        step: Option.none(),
        now: Option.none(),
        trace: Option.none(),
      });

// Refuses a script whose hydrate names a source before any step: a source that sets world, one
// that never dehydrates the label, or a source cycle.
const checkSources = (steps: ReadonlyArray<Step>, path: ReadonlyArray<string>) => {
  for (const next of steps)
    if (StepData.$is("hydrate")(next) && HydrateFrom.$is("Source")(next.from)) {
      const { id, label, steps: inner } = next.from;

      if (path.includes(id)) scriptFault(`source ${id} hydrates from itself`);

      if (inner.some(StepData.$is("world"))) scriptFault(`source ${id} sets world`);

      if (!inner.some((s) => StepData.$is("dehydrate")(s) && s.label === label))
        scriptFault(`source ${id} never dehydrates ${label}`);

      checkSources(inner, [...path, id]);
    }
};

/**
 * Steps a started run through `steps`, each draining microtasks, then gives a Promise still
 * pending its end drain: the one way every Story run, fork and replay drains.
 */
export const drainedSteps = async <Names extends string>(
  started: ReturnType<typeof startRun<Names>>,
  steps: ReadonlyArray<Step>,
) => {
  try {
    for (const next of steps) {
      if (started.stopped()) break;
      await started.stepDraining(next);
    }

    await started.drainedAtEnd();
    await started.unmount();

    return started.finish().run;
  } finally {
    await started.teardown();
  }
};

/**
 * Runs a subject over a step array, each step draining microtasks, and judges the verdict:
 * rejects with `StoryFailed` on a broken rule, or with the run's fault.
 */
// RETURN_TYPE: the exported StoryRun contract keeps the checkpoints' names.
export const runDrainingOver = async <Names extends string>(
  subject: Subject,
  id: string,
  steps: ReadonlyArray<Step>,
  seed: Option.Option<number>,
  sw: RuleSwitch,
  digestKey: Uint8Array,
): Promise<StoryRun<Names>> => {
  checkSources(steps, []);

  const started = startRun<Names>(
    subject,
    id,
    { seed, lenient: false, images: false, frames: true, digestKey },
    Option.none(),
    steps,
  );

  const ran = await drainedSteps(started, steps);
  const verdict = judgeAndRecord(ran, subject.runRules, sw, sw.allOff || subject.off.all);

  if (!passedVerdict(verdict)) {
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- run() rejects StoryFailed when the verdict does not pass
    throw new StoryFailed({ verdict, run: ran });
  }

  return ran;
};

/**
 * Runs a subject over a step array as an Effect: judges rules and fails with `StoryFailed` when
 * the verdict does not pass cleanly.
 */
export const runEffect = Effect.fn("runEffect")(function* <Names extends string>(
  subject: Subject,
  id: string,
  steps: ReadonlyArray<Step>,
  seed: Option.Option<number> = Option.none(),
  sw: RuleSwitch = { expectBroken: [], off: subject.off.ids, allOff: subject.off.all },
) {
  const digestKey = yield* StoryDigestKey;

  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: each step drains microtasks, so a run is a Promise
  return yield* Effect.tryPromise({
    try: () => runDrainingOver<Names>(subject, id, steps, seed, sw, digestKey),
    catch: runFaultOf,
  });
});

/**
 * The key a Story run digests sensitive values with: the project's `digestKey`, which the CLI
 * provides from `flow.config.ts`, else the key drawn once per process.
 */
export const StoryDigestKey = Context.Reference<Uint8Array>("flow-state/StoryDigestKey", {
  defaultValue: () => processKey,
});

/**
 * Runs a subject over a step array as a Promise: rejects with `StoryFailed` on broken verdict,
 * `StoryScriptFault` on script faults, or `FlowError` on Runtime boundary refusals.
 */
export const run = <Names extends string>(
  subject: Subject,
  id: string,
  steps: ReadonlyArray<Step>,
  seed: Option.Option<number> = Option.none(),
  sw: RuleSwitch = { expectBroken: [], off: subject.off.ids, allOff: subject.off.all },
) => {
  const ran = runsDone.then(() => runDrainingOver<Names>(subject, id, steps, seed, sw, processKey));
  // oxlint-disable-next-line lint-bomb/no-module-level-mutable-state -- one queue per process: every Story run shares the one microtask queue it drains
  runsDone = ran.then(
    () => undefined,
    () => undefined,
  );

  return ran.catch((fault: unknown) => Promise.reject(runFaultOf(fault)));
};

// The runs started so far, done: a run starts once the one before it has ended, so runs started
// together never interleave their drains and hold one run's memory at a time, as a synchronous
// run did.
let runsDone: Promise<void> = Promise.resolve();

import { type Cause, Context, Effect, Exit, Formatter, Layer, Option, Predicate } from "effect";
import { TestClock } from "effect/testing";
import type { Evidence } from "../../core/evidence.ts";
import { sameValue } from "../../core/same.ts";
import type { EvidenceIn } from "./select.ts";
import { dependentsOf, Input } from "../../core/step.ts";
import { LOCAL_PREFIX } from "../../core/identity.ts";
import type { Values } from "../../core/compiled.ts";
import { checkedProps } from "../actor-handle.ts";
import type { Life } from "../../core/life.ts";
import { retain, Touched } from "../../core/tx.ts";
import {
  type ActorId,
  actorKey,
  type Incarnation,
  type Wiring,
  type World,
} from "../../core/world.ts";
import { scopeDrift } from "../../core/scope-drift.ts";
import { Scopes } from "../../core/scopes.ts";
import { placementDrift } from "../../core/placings.ts";
import { checkedOf, positionDrift } from "../../core/live-record.ts";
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
import { FlowError, foreignActorRef } from "../../error.ts";
import { Host } from "../host.ts";
import { Store } from "../store.ts";
import { attachInspector, inspect, type RuntimeCut } from "../inspect.ts";
import {
  actorIdOf,
  type ActorRef,
  buildRuntime,
  type RuntimeConfig,
  type Snapshot,
  snapshotIn,
  machineOf,
  type Unsettled,
} from "../runtime.ts";
import type { OwnerRecord } from "../owners/owners.ts";
import { type Trace, TraceRecord, traceOfOwner } from "../trace.ts";
import { tabClock } from "./clock.ts";
import {
  type AnyServer,
  type Batch,
  type CallEntry,
  type CallName,
  type EndpointHandle,
  FakeWorld,
  makeStore,
  makeWorld,
  noServers,
  noStore,
  type ServersSaved,
  type StoreSaved,
} from "./fake.ts";
import { testing } from "./seam.ts";
import {
  mainTab,
  scriptFault,
  Step,
  StepData,
  type StepOf,
  StoryFailed,
  StoryTurnLimit,
  type Tab,
  WorldWord,
} from "./steps.ts";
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
  };
  readonly calls: ReadonlyArray<CallEntry & CallName>;
  readonly read: {
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's read: undefined for an absent actor
    <R extends ActorRef<Ds>>(ref: R): SnapshotOf<R> | undefined;
    <I>(endpoint: EndpointHandle<I>): ReadonlyArray<CallEntry<I>>;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom type: it carries the type for reads and holds no value
    <T>(server: { readonly "~server": AnyServer; readonly "~truth"?: T }): T;
  };
};

/**
 * A finished run: its steps, every evidence record in order, each checkpoint by name, `end`, a cut
 * after the last step, and `trace`, every step, evidence record, call and write in order.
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
  readonly trace: Trace;
};

type Noted =
  | { readonly kind: "record"; readonly open: number; readonly record: TraceRecord }
  | { readonly kind: "call" | "batch"; readonly index: number };

/**
 * What a run boots each open of its tab from: the setup's configuration with its services replaced by the
 * fixtures, which may require only the run's fake servers.
 */
export type Subject = {
  readonly config: RuntimeConfig;
  readonly fixtures: ReadonlyArray<Layer.Layer<never, unknown, FakeWorld>>;
  readonly world: ReadonlyArray<WorldWord>;
  // A machine Story's one local actor, whose snapshot each checkpoint shows, or a fragment
  // Story's stand-in host with the slot whose memory it shows; none for an app's.
  readonly focus: Option.Option<{ readonly actor: ActorId; readonly slot: Option.Option<string> }>;
};

type Target = ActorRef | EndpointHandle | { readonly "~server": AnyServer };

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

// The tab's session seed: its name, open count and the run's seed as hex, so ids never repeat
// across reloads and differ between seeds.
const seedOf = (tab: Tab, seed: Option.Option<number>) => {
  const text = `${tab.name}:${tab.open}${Option.match(seed, { onNone: () => "", onSome: (s) => `#${s}` })}`;

  return Array.from({ length: text.length }, (_, n) => text.charCodeAt(n).toString(16))
    .join("")
    .padStart(32, "0");
};

// RETURN_TYPE: the core's ActorId, which the driver's inputs take.
const actorOf = <D extends AnyDefinition>(ref: ActorRef<D>): ActorId => actorIdOf(ref);

type Limits = {
  readonly fail: (reason: "Turns" | "Settle") => never;
  readonly admit: (evidence: ReadonlyArray<Evidence>, at: number) => void;
};

// One open of the tab: its clock and event loop, and one Runtime whose every step is admitted by
// the turn limit before it applies.
const openTab = (
  config: RuntimeConfig,
  host: Host["Service"],
  store: Store["Service"],
  now: number,
  limits: Limits,
  traced: (record: OwnerRecord) => void,
) => {
  const tab = tabClock(host, now, () => limits.fail("Settle"));

  // The open's store is the run's, given in the platform: a Story never builds its setup's services.
  const built = buildRuntime(
    config,
    Context.add(tab.platform, Store, store),
    (evidence) => limits.admit(evidence, tab.now()),
    Option.some(traced),
  );

  return {
    built,
    perform: tab.perform,
    idle: () => {
      tab.settle();

      return !tab.queued() && !built.driver.pending();
    },
    now: tab.now,
  };
};

// One open of the tab, live until a reload abandons it.
type Opened = ReturnType<typeof openTab>;

/**
 * What a step source reads before it gives the next step: the calls held at the fake servers, each
 * endpoint's call count, every write batch's status, the held store writes (oldest first, each as
 * the Attempts it acknowledges), whether the tab's
 * Runtime is disposed, an actor's uses, the live consumers that read it as context, and the write
 * lanes.
 */
export type View = {
  readonly held: ReadonlyArray<{
    readonly server: AnyServer;
    readonly endpoint: string;
    readonly input: CallEntry["input"];
  }>;
  readonly calls: (server: AnyServer, endpoint: string) => number;
  readonly writes: ReadonlyArray<Batch["status"]>;
  readonly heldWrites: ReadonlyArray<ReadonlyArray<string>>;
  readonly disposed: boolean;
  readonly uses: (actor: ActorId) => number;
  readonly dependents: (actor: ActorId) => ReadonlyArray<ActorId>;
  readonly lanes: () => RuntimeCut["lanes"];
};

/**
 * Where a run's steps come from: given the view before a step, the step to run, `skip` to draw
 * again, or `done` to end the run.
 */
export type Source = (view: View) => Step | "skip" | "done";

/**
 * How a run treats its world: `seed` shuffles the store's load order and changes the session
 * seeds; `lenient` lets hold, drop and refuse words go unused and reports their steps instead of
 * failing the run.
 */
export type Options = { readonly seed: Option.Option<number>; readonly lenient: boolean };

/**
 * A run of a source: what it recorded, and the indices of the steps whose words went unused.
 */
export type Drawn<Names extends string = string> = {
  readonly run: StoryRun<Names>;
  readonly unused: ReadonlyArray<number>;
};

type Use = { readonly actor: ActorId; readonly context: Wiring; readonly count: number };

/**
 * A run's world between two steps, kept so a reload there can be forked from it: the fake servers,
 * the store, the actors the Story holds with their context and counts, what the run recorded so
 * far, the tab's open count and the time. The tab itself is not kept: a reload abandons it, and a
 * dead tab is never drained or adjusted again.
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
};

// A local actor a reload makes again: its machine, its input and its props as last set.
type Remade = {
  readonly actor: ActorId;
  readonly machine: string;
  readonly input: Values;
  props: Values;
};

/**
 * A reload step, the step a fork starts with.
 */
export type Reload = Extract<Step, { readonly _tag: "reload" }>;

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
) => {
  if (id === "") scriptFault("a Story's id is empty");
  const saved = Option.match(from, { onNone: () => before, onSome: (fork) => fork.saved });

  const evidence = [...saved.evidence];
  // Each cleanup that failed after a dispose stopped waiting for it, which breaks the run.
  // FLOW_STATE_ALLOW_UNKNOWN: a late cleanup fails with whatever it threw.
  const late: Array<Cause.Cause<unknown>> = [];
  const checkpoints = new Map(saved.checkpoints);
  const uses = new Map(saved.uses);
  const told = new Map(saved.told);
  const remade = saved.remade.map((r) => ({ ...r }));

  let current = saved.open;
  let stepAt = saved.steps.length - 1;
  const turns = { instant: -1, count: 0 };
  const alive = (open: number) => open === current;
  const noted = [...saved.noted];
  const note = (event: Noted) => void noted.push(event);

  const fakes = makeWorld(
    alive,
    () => stepAt,
    (index) => note({ kind: "call", index }),
    saved.servers,
  );

  // The open page's visibility and the hidden listeners its Runtime registered; each open starts
  // shown with none. The run's own state, written in place.
  const page = { hidden: false, listeners: new Set<() => void>(), locals: 0 };

  const store = makeStore(
    alive,
    (index) => note({ kind: "batch", index }),
    () => stepAt,
    options.seed,
    saved.store,
  );

  const limits: Limits = {
    fail: (reason) => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a limit ends the run at once and rejects run(); it is never an app outcome
      throw new StoryTurnLimit({
        reason,
        step: stepAt,
        instant: turns.instant,
        evidence: [...evidence],
      });
    },
    admit: (given, at) => {
      if (at !== turns.instant) Object.assign(turns, { instant: at, count: 0 });

      if (turns.count + given.filter((e) => e._tag === "Turn").length > TURN_LIMIT)
        limits.fail("Turns");
    },
  };

  const boot = (open: number, now: number) => {
    const world = Layer.succeed(FakeWorld, fakes.service(open));
    page.hidden = false;
    page.locals = 0;
    page.listeners.clear();

    const services = Layer.provide(Layer.mergeAll(Layer.empty, ...subject.fixtures), world);

    const host = Host.of({
      hidden: () => page.hidden,
      onHidden: (listener) => {
        page.listeners.add(listener);

        return () => void page.listeners.delete(listener);
      },
      sessionSeed: seedOf(mainTab(open), options.seed),
      freezeValues: true,
      workClock: Option.none(),
      report: (cause) => void late.push(cause),
    });

    // Each Owner's tasks and reports go into the trace, as this open's records.
    const opened = openTab(
      { ...subject.config, services },
      host,
      store.at(open),
      now,
      limits,
      (record) => note({ kind: "record", open, record: traceOfOwner(record) }),
    );

    attachInspector(opened.built.runtime, (e) => {
      evidence.push(e);
      note({ kind: "record", open, record: TraceRecord.Runtime({ evidence: e }) });

      if (e._tag !== "Turn") return;
      const at = opened.now();

      if (at !== turns.instant) Object.assign(turns, { instant: at, count: 0 });
      turns.count += 1;
    });

    const ready = opened.perform(opened.built.runtime.ready());

    // A boot that failed names its failure, so a Story of a refused setup reads why.
    if (!Option.exists(ready, Exit.isSuccess))
      scriptFault(
        `open ${open} of the tab did not boot${Option.match(
          Option.flatMap(ready, (exit) => Exit.findErrorOption(exit)),
          { onNone: () => "", onSome: (error) => `: ${String(error)}` },
        )}`,
      );

    return opened;
  };

  const apply = (word: WorldWord) =>
    WorldWord.$match(word, {
      storage: (w) => store.word(w.word),
      stored: (w) => store.put(w.key, w.text),
      control: (w) => fakes.word(w),
      wire: (w) => fakes.word(w),
      cleanup: (w) => fakes.word(w),
      network: (w) => fakes.word(w),
    });

  // An ensure passes the Runtime's admission, as the public ensureActor does, with the ref's
  // context overrides; an ensure again after a reload passes it with the ones it was first given.
  const attach = (on: Opened, actor: ActorId, context: Wiring) =>
    testing.attach(
      on.built,
      actor,
      "story",
      false,
      Option.some(on.built.admission.ensure(actor, context)),
    );

  const machineNamed = (machine: string) =>
    Option.getOrElse(
      Option.fromUndefinedOr(
        Object.values(subject.config.app.machines)
          .map(machineOf)
          .find((m) => compiledOf(m).id === machine),
      ),
      () => scriptFault(`create of ${machine}, which the app does not run`),
    );

  // A local actor made in an open, from its input and props: the open's first is `~1`, its next
  // `~2`, as its Runtime numbers them.
  const createIn = (on: Opened, machine: string, input: Values, props: Values) => {
    const made = machineNamed(machine);
    on.built.runtime.createActor(made, { input, props });
    page.locals += 1;

    return { machine, name: `${LOCAL_PREFIX}${String(page.locals)}` };
  };

  // A reload at `now`: the store ends the old open's held writes, the tab's next open boots over
  // the same store and fake servers, and every actor the Story still uses is ensured again.
  const reopen = (now: number, { reattach, heldWrites }: Reload) => {
    if (heldWrites === "land") store.landHeld(current);
    else store.abortHeld(current);
    current += 1;
    const opened = boot(current, now);

    if (!reattach) uses.clear();

    for (const { actor, context, count } of uses.values())
      for (let k = 0; k < count; k++) attach(opened, actor, context);

    for (const made of remade) createIn(opened, made.machine, made.input, made.props);

    return opened;
  };

  const steps = [...saved.steps];

  // Records a step before it runs: its index, its trace record, and a fresh count of the turns of
  // its instant.
  const begin = (step: Step, now: number) => {
    const n = steps.push(step) - 1;
    stepAt = n;
    note({ kind: "record", open: current, record: TraceRecord.Step({ index: n, step }) });
    Object.assign(turns, { instant: now, count: 0 });

    return n;
  };

  // A step ends with its tab idle and no handler fault.
  const settled = (on: Opened, n: number) => {
    if (!on.idle()) scriptFault(`step ${n} left open ${current} of the tab busy`);
    const faults = fakes.faults();

    if (faults.length > 0) scriptFault(faults.join("; "));
  };

  const opening = () =>
    Option.match(from, {
      onNone: () => {
        for (const word of subject.world) apply(word);

        return boot(current, 0);
      },
      onSome: ({ reload }) => {
        const n = begin(reload, saved.now);
        const opened = reopen(saved.now, reload);
        settled(opened, n);

        return opened;
      },
    });

  let tab = opening();

  // The tab's Runtime is disposed once its life has left Open for good: disposing or disposed.
  const disposed = () => {
    const { life } = tab.built.driver.world();

    return DISPOSED[life._tag];
  };

  // Each work entry and kept lane entry a drift check has seen: each is written once, by its object.
  const seen = new WeakSet<WorkEntry>();
  // The record texts the record check writes, apart from what a capture keeps, for this run only.
  const checked = checkedOf();
  const seenLanes = new WeakSet<SavedEntry>();

  // The world of the last cut, and the actors every step touched since it; none for every actor.
  let lastCut = Option.none<World>();
  let sinceCut = Option.none<Set<string>>();

  // The actors the driver's steps touched since the last take, joined into those since the cut.
  const took = () => {
    const touched = tab.built.driver.takeTouched();

    Touched.$match(touched, {
      All: () => {
        sinceCut = Option.none();
      },
      Some: ({ actors }) => {
        for (const since of Option.toArray(sinceCut)) for (const key of actors) since.add(key);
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

  // Each actor's derivations that follow its scopes: the record text of every actor at a cut and
  // of the actors a step touched after it, and the placements of every scope at a cut and of the
  // scopes a step named after it.
  const scopedDrifted = (world: World, touched: Touched) => {
    const machines = tab.built.driver.machines;

    // Each record as a capture writes it from its kept texts, as one written afresh.
    const positions = positionDrift(
      world,
      machines,
      Touched.$match(touched, {
        All: () => world.incarnations.keys(),
        Some: ({ actors }) => actors,
      }),
      checked,
    );

    if (positions.length > 0)
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a kept record text out of step with its value is a defect in Flow, never the app's
      throw new Error(`Defect: the record texts of ${positions.join(", ")} are out of step`);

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
    const machines = tab.built.driver.machines;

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

    scopedDrifted(world, touched);
  };

  // RETURN_TYPE: the exported Cut contract with its overloaded read.
  const cut = (): Cut => {
    const world = tab.built.driver.world();
    // The cut reads this world after later steps run: they must not take its maps.
    retain(world);
    scopesDrifted(world, took());

    // Every actor whose facts changed since the last cut was touched by a step, so the per-step
    // checks looked at it.
    const untouched = Option.match(Option.all({ before: lastCut, touched: sinceCut }), {
      onNone: () => [],
      onSome: ({ before, touched }) => touchedDrift(before, world, touched),
    });

    if (untouched.length > 0)
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a step that hides what it changed is a defect in Flow, never the app's
      throw new Error(`Defect: steps changed ${untouched.join(", ")} and did not say so`);

    lastCut = Option.some(world);
    sinceCut = Option.some(new Set());
    drifted(world, Touched.All());
    const machines = tab.built.driver.machines;
    const truths = fakes.truths();
    const log = fakes.log();

    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/prefer-inferred-return-types -- the Plan's read: undefined for an absent actor; an overload states its own result
    function read<D extends AnyDefinition>(ref: ActorRef<D>): Snapshot<D> | undefined;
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
      now: tab.now(),
      inspection: inspect(tab.built.runtime),
      unsettled: tab.built.runtime.unsettledWrites(),
      records: { stored: store.data(), batches: store.batches() },
      calls: log.map((l) => ({ ...l.entry, server: l.server.name, endpoint: l.endpoint })),
      read,
    };
  };

  // A machine Story's checkpoint also shows its subject's snapshot.
  const focused = (at: Cut) =>
    Option.match(subject.focus, {
      onNone: () => at,
      onSome: ({ actor, slot }) =>
        Option.match(snapshotIn(tab.built.driver.world(), tab.built.driver.machines, actor), {
          onNone: () => at,
          onSome: (shown) =>
            Option.match(slot, {
              onNone: () => ({ ...at, ...shown }),
              onSome: (name) => ({ ...at, memory: shown.memory[name] }),
            }),
        }),
    });

  const live = (what: string) => {
    if (disposed()) scriptFault(`${what} after disposeRuntime`);
  };

  // RETURN_TYPE: the exported View contract a source reads.
  const view = (): View => ({
    held: fakes.held(),
    calls: (server, endpoint) => fakes.calls(server, endpoint).length,
    writes: store.batches().map((b) => b.status),
    heldWrites: store.heldWrites(),
    disposed: disposed(),
    uses: (actor) => uses.get(actorKey(actor))?.count ?? 0,
    dependents: (actor) => dependentsOf(tab.built.driver.world(), actor),
    lanes: () => inspect(tab.built.runtime).lanes,
  });

  // A step names an identity only of a machine the app runs, as the Story's own words check: a
  // step array may come from another app's Story.
  const own = (actor: ActorId) =>
    Object.values(subject.config.app.machines).some(
      (e) => compiledOf(machineOf(e)).id === actor.machine,
    )
      ? actor
      : foreignActorRef([id, actor.machine], actor.machine, "Story");

  const step = (next: Step) => {
    const n = begin(next, tab.now());

    StepData.$match(next, {
      ensure: ({ actor, context }) => {
        live("ensure");
        own(actor);
        attach(tab, actor, context);
        const count = uses.get(actorKey(actor))?.count ?? 0;
        uses.set(actorKey(actor), { actor, context, count: count + 1 });
      },
      create: ({ machine, input, props, remade: again }) => {
        live("create");
        const actor = createIn(tab, machine, input, props);

        if (again) remade.push({ actor, machine, input, props });
      },
      props: ({ actor, patch }) => {
        live("props");
        own(actor);
        const made = machineNamed(actor.machine);
        tab.built.driver.offer(
          Input.Props({ actor, patch: checkedProps(compiledOf(made), patch, "props") }),
          "props",
        );

        for (const r of remade)
          if (actorKey(r.actor) === actorKey(actor))
            r.props = Object.fromEntries(
              Object.entries({ ...r.props, ...patch }).filter(([, v]) => v !== undefined),
            );
      },
      detach: ({ actor }) => {
        live("detach");
        own(actor);
        const used = uses.get(actorKey(actor));

        if (used === undefined || used.count <= 1) uses.delete(actorKey(actor));
        else uses.set(actorKey(actor), { ...used, count: used.count - 1 });
        testing.detach(tab.built, actor, "story");
      },
      send: ({ actor, event }) => {
        live("send");
        own(actor);

        if (!Predicate.hasProperty(event, "_tag") || !Predicate.isString(event._tag))
          return testing.send(tab.built, actor, "", {});

        const { _tag, ...payload } = event;
        testing.send(tab.built, actor, _tag, payload);
      },
      dispose: ({ actor, how }) => {
        live("dispose");
        own(actor);

        if (how === "forget") testing.forget(tab.built, actor);
        else {
          tab.built.admission.dispose(actor);
          tab.built.driver.input(Input.DisposeActor({ actor }));
        }

        uses.delete(actorKey(actor));
      },
      disposeRuntime: ({ forget }) => {
        tab.perform(tab.built.runtime.dispose({ forget }));
      },
      world: ({ words }) => {
        for (const word of words) apply(word);
      },
      advance: ({ duration }) => {
        // adjust ends once every woken fiber has suspended, so on an idle tab it always ends.
        if (!Option.exists(tab.perform(TestClock.adjust(duration)), Exit.isSuccess))
          scriptFault("advance did not end");
      },
      reload: (reload) => {
        tab = reopen(tab.now(), reload);
      },
      // A hide calls every hidden listener of the open at once, as the page's events do; a page
      // already hidden fires no second event.
      hide: () => {
        if (page.hidden) return;
        page.hidden = true;

        for (const listener of page.listeners) listener();
      },
      show: () => {
        page.hidden = false;
      },
      checkpoint: ({ name }) => {
        if (checkpoints.has(name)) scriptFault(`checkpoint ${name} twice`);
        checkpoints.set(name, focused(cut()));
      },
      emits: ({ actor, emits }) => {
        own(actor);
        const since = told.get(actorKey(actor)) ?? 0;

        const heard = evidence
          .slice(since)
          .flatMap((e) =>
            e._tag === "Emitted" && actorKey(e.actor) === actorKey(actor)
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
    });

    settled(tab, n);

    const touched = took();
    const world = tab.built.driver.world();

    // After a step that touched every actor, the next cut compares with this world.
    if (Touched.$is("All")(touched)) {
      retain(world);
      lastCut = Option.some(world);
      sinceCut = Option.some(new Set());
    }

    drifted(world, touched);
  };

  // RETURN_TYPE: the exported Saved contract a fork starts from.
  const save = (): Saved => ({
    servers: fakes.save(),
    store: store.save(),
    uses: new Map(uses),
    evidence: [...evidence],
    noted: [...noted],
    checkpoints: new Map(checkpoints),
    steps: [...steps],
    open: current,
    now: tab.now(),
    told: new Map(told),
    remade: remade.map((r) => ({ ...r })),
  });

  // RETURN_TYPE: the Drawn contract keeps the checkpoints' names.
  const finish = (): Drawn<Names> => {
    const unused = [...fakes.unused(), ...store.unused()];

    if (unused.length > 0 && !options.lenient) scriptFault(unused.join("; "));

    if (late.length > 0)
      scriptFault(`${late.length} cleanups failed after dispose stopped waiting for them`);

    // SAFETY: a Story's own steps hold one checkpoint word per name its type collected as Names, each taken once (checked above); a run of other steps is typed with string Names.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion, lint-bomb/no-object-iteration-result-cast -- the checkpoints the steps named, keyed by name
    const named = Object.fromEntries(checkpoints) as StoryRun<Names>["checkpoints"];

    const log = fakes.log();
    const batches = store.batches();

    const resolve = (event: Noted, sequence: number) => {
      const at = (tab: Tab, record: TraceRecord) => ({ sequence, tab, record });

      if (event.kind === "record") return Option.some(at(mainTab(event.open), event.record));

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
            acknowledges: batch.acknowledges,
            status: batch.status,
          }),
        ),
      );
    };

    const events = noted.flatMap((event, n) => Option.toArray(resolve(event, n + 1)));

    return {
      run: { steps, evidence, checkpoints: named, end: cut(), trace: { storyId: id, events } },
      unused: [...fakes.unusedAt(), ...store.unusedAt()],
    };
  };

  return { step, view, save, finish };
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

  for (let pulled = source(started.view()); pulled !== "done"; pulled = source(started.view()))
    if (pulled !== "skip") started.step(pulled);

  return started.finish();
};

/**
 * Runs a subject over a step array and returns what it recorded; a Story's `run()` calls it.
 */
// RETURN_TYPE: the exported StoryRun contract keeps the checkpoints' names.
const runSteps = <Names extends string>(
  subject: Subject,
  id: string,
  steps: ReadonlyArray<Step>,
  seed: Option.Option<number> = Option.none(),
): StoryRun<Names> => {
  let next = 0;

  return runFrom<Names>(subject, id, () => steps[next++] ?? "done", { seed, lenient: false }).run;
};

/**
 * Runs a reload from a saved world, then the steps after it, and returns what the whole run
 * recorded, the saved part included.
 */
// RETURN_TYPE: the exported StoryRun contract, its checkpoint names erased as any run of other steps.
export const runForked = (
  subject: Subject,
  id: string,
  saved: Saved,
  reload: Reload,
  rest: ReadonlyArray<Step>,
): StoryRun => {
  const started = startRun(
    subject,
    id,
    { seed: Option.none(), lenient: false },
    Option.some({ saved, reload }),
  );

  for (const next of rest) started.step(next);

  return started.finish().run;
};

/**
 * Why a run may fail: a script fault, a turn or settle limit, or an ensure or dispose the Runtime
 * refuses.
 */
export type RunFault = StoryFailed | StoryTurnLimit | FlowError;

/**
 * Runs part of a run as an Effect: a script fault or limit fails it, an ensure or dispose the
 * Runtime refuses fails it with that FlowError; anything else thrown fails it as StoryFailed.
 */
export const attempt = <A>(part: () => A) =>
  Effect.try({
    try: part,
    catch: (fault) =>
      fault instanceof StoryFailed || fault instanceof StoryTurnLimit || fault instanceof FlowError
        ? fault
        : new StoryFailed({ problem: `the run threw: ${String(fault)}` }),
  });

/**
 * Runs a subject over a step array as an Effect: a script fault or limit fails it, an ensure or
 * dispose the Runtime refuses fails it with that FlowError; anything else thrown fails it as
 * StoryFailed.
 */
export const runEffect = Effect.fn("runEffect")(function* <Names extends string>(
  subject: Subject,
  id: string,
  steps: ReadonlyArray<Step>,
  seed: Option.Option<number> = Option.none(),
) {
  return yield* attempt(() => runSteps<Names>(subject, id, steps, seed));
});

/**
 * Runs a subject over a step array as a Promise: a script fault or limit rejects it, an ensure or
 * dispose the Runtime refuses rejects it with that FlowError; anything else thrown rejects it as
 * StoryFailed.
 */
export const run = <Names extends string>(
  subject: Subject,
  id: string,
  steps: ReadonlyArray<Step>,
  seed: Option.Option<number> = Option.none(),
) => Effect.runPromise(runEffect<Names>(subject, id, steps, seed));

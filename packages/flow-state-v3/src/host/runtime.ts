import { Cause, Context, Deferred, Duration, Effect, Layer, Option, Result, Scope } from "effect";
import { RuntimeDefaults } from "../core/defaults.ts";
import type { Evidence } from "../core/evidence.ts";
import { type EvidenceLog, makeEvidenceLog } from "./evidence-log.ts";
import { Input, Stored } from "../core/step.ts";
import { endedBy, isStopped, Verdict } from "../core/life.ts";
import type { ActorId, Use, Wiring } from "../core/world.ts";
import { forgetFacts, heldUntilReleased, makeClose, type Unsettled, unsettledOf } from "./close.ts";
import type { AnyDefinition, Machine } from "../definition.ts";
import type { Parts } from "../derive.ts";
import {
  type FlowError,
  flowError,
  flowErrorOf,
  lifeRejection,
  refuseWithCause,
} from "../error.ts";
import { door, entry, entryEffect } from "../entry.ts";
import { setupIntake } from "../config.ts";
import { makeDriver, type Driver } from "./driver.ts";
import { type ActorRef, refInternalsOf } from "./refs.ts";
import { defect } from "../core/defect.ts";
import { browserPlatform } from "./platform/browser.ts";
import { Ending, makeOwner, makeRuntimeReport, type Traced, awaitTask } from "./owners/owners.ts";
import { sequenceEffects, stoppedRuntimeFailure } from "./owners/failure.ts";
import { makeRunPromise } from "./run-promise.ts";
import { makeAdmission } from "./wiring.ts";
import { catalogOf, type EntryTable, makeEntryTable } from "./entries.ts";
import { makeBootQueue, type BootQueue } from "./boot-queue.ts";
import { Host, type Platform, storedAtBoot } from "./host.ts";
import { type Hydrating, makeHydration } from "./hydration-gate.ts";
import { makeEmits } from "./emits.ts";
import { makePublication, publishing } from "./publication.ts";
import { type Actor, type LocalActor, makeHandles, type PropsPatchOf } from "./actor-handle.ts";
import { Store, StoreScope } from "./store.ts";

export {
  check,
  GuardOutcome,
  shareSnapshotBacking,
  type Snapshot,
  snapshotIn,
  snapshotOf,
  type TimerView,
  type Timers,
  type TimersOf,
} from "./snapshot.ts";

export type { Unsettled } from "./close.ts";

export {
  type App,
  type AppEntry,
  type LazyEntry,
  type DefsOf,
  eagerMachines,
  entryIdOf,
  isLazy,
  lazyEntriesOf,
  type MachineOf,
  machineOf,
  type RuntimeConfig,
  type ServicesLayer,
  type ServicesOf,
  noStore,
  servicesFailed,
  type SetupConfig,
} from "./setup.ts";

import {
  admitDisposeForget,
  type App,
  callFailure,
  type DefsOf,
  missingServices,
  noStore,
  type RuntimeConfig,
  runtimeConfigOf,
  servicesFailed,
  type RuntimeSetupCall,
} from "./setup.ts";

export { actorIdOf, actorRef, type ActorRef, type RefName } from "./refs.ts";

export { app } from "./app.ts";

import { admitApp } from "./app.ts";
import type { Values } from "../core/compiled.ts";

export type { Actor, LocalActor, PropsPatchOf } from "./actor-handle.ts";

/**
 * What a Runtime keeps beside it for Flow's own tools: its driver, which `inspect(runtime)` reads,
 * and its one hook for `attachInspector`, which attaches a sink and nothing else.
 */
type Internals = {
  readonly driver: Driver;
  // Flow's own hook: hears each evidence record as it is accepted, with its sequence.
  readonly attach: (sink: (evidence: Evidence, sequence: number) => void) => () => void;
  readonly evidence: EvidenceLog;
  readonly digestKey: Uint8Array;
  // FLOW_STATE_ALLOW_UNKNOWN: host reports wrap any listener or cleanup failure Cause.
  readonly onReport: (listener: (cause: Cause.Cause<unknown>) => void) => () => void;
  readonly onBooted: (listener: () => void) => () => void;
  readonly bootQueue: BootQueue;
  readonly joinClose: (includeEnded: () => boolean) => Effect.Effect<void, FlowError>;
  // FLOW_STATE_ALLOW_UNKNOWN: host reports wrap any listener or cleanup failure Cause.
  readonly report: (cause: Cause.Cause<unknown>) => void;
  readonly dispose: () => Effect.Effect<void, FlowError>;
  readonly handles: ReturnType<typeof makeHandles>;
  readonly entries: EntryTable;
  readonly hydration: Hydrating;
  readonly admission: {
    readonly ensure: (actor: ActorId, overrides: Wiring) => Wiring;
    readonly ensureRef: (ref: ActorRef, use: Option.Option<Use>) => ActorId;
    readonly namedRef: (ref: ActorRef) => ActorId;
    readonly ownsMachine: (machine: Machine) => boolean;
    readonly createLocal: <D extends AnyDefinition>(
      machine: Machine<D>,
      options: { readonly input: Parts<D>["Input"]; readonly props: Values },
      use: Use,
      minted: (handle: LocalActor<D>) => void,
    ) => LocalActor<D>;
  };
};

const internals = new WeakMap<WeakKey, Internals>();

/**
 * A Runtime's driver and inspector hook. Only Flow's inspection reads them.
 */
export const internalsOf = <R, A extends App>(runtime: Runtime<R, A>) =>
  internals.get(runtime) ?? defect("a Runtime this Flow did not construct");

/**
 * Whether a value is a Runtime this Flow constructed.
 */
// RETURN_TYPE: a type guard narrows inspect's subject to a Runtime.
export const isRuntime = (value: Runtime | App): value is Runtime => internals.has(value);

const setups = new WeakMap<WeakKey, RuntimeConfig>();

/**
 * A setup's configuration, which a Story reads to boot the same setup in its own tab.
 */
export const configOf = <R, A extends App>(setup: RuntimeSetup<R, A>) =>
  setups.get(setup) ?? defect("a setup runtimeSetup did not make");

/**
 * A constructed Runtime.
 *
 * **Details**
 *
 * `ready()` runs the one bootstrap: it reads storage before any actor starts. `ensureActor`
 * returns the one shared actor of a ref, creating it from the ref's input or restoring it.
 * `createActor` creates a new local actor from its input: it never persists, no ref names it, and
 * it lives until disposed. `disposeActor` takes a ref, a handle, or a `useActor` handle, whose
 * local it ends (nothing before its component attached); the view then reads the disposed snapshot
 * with its last props. `dispose()` keeps the scope's saved data; `dispose({ forget: true })`
 * deletes every record of the scope and succeeds only once the deletion landed, failing
 * `StorageFailure` when the store refused it. Disposal ends the core's work, interrupts every
 * call and waits for it, then runs a wanted forget, then releases the services, the Store among
 * them; a forget asked after that stage fails `StorageFailure`. A cleanup that fails rejects every
 * `dispose()` with `CleanupFailed`, keeping each Cause. `unsettledWrites()` lists every identity
 * with a write still out, for a host's `beforeunload`. `runPromise(effect, { signal })` runs a host
 * Effect with the app's services `R` in the Runtime's Scope, so a disposal interrupts it: it rejects
 * `RuntimeNotReady` before ready and `RuntimeDisposed` once disposal starts, running nothing; a
 * failed, defective or interrupted Effect rejects with a FlowError coded `RunFailed` keeping the
 * whole Cause; aborting the signal interrupts the Effect.
 */
export type Runtime<R = never, A extends App = App> = {
  // A phantom type: the app, whose definitions are the only ones its words take.
  readonly "~app"?: A;
  readonly ready: () => Effect.Effect<void, FlowError>;
  readonly ensureActor: <D extends DefsOf<A>>(ref: ActorRef<D>) => Actor<D>;
  readonly createActor: <D extends DefsOf<A>>(
    machine: Machine<D>,
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public option: an omitted prop takes its default
    options: { readonly input: Parts<D>["Input"]; readonly props?: PropsPatchOf<D> },
  ) => LocalActor<D>;
  readonly disposeActor: <D extends DefsOf<A>>(actor: Actor<D> | ActorRef<D>) => void;
  readonly dispose: (
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public option: an omitted option keeps saved data
    options?: { readonly forget?: boolean },
  ) => Effect.Effect<void, FlowError>;
  // Generic, so a Runtime of one app is still a Runtime where its app is not read; a method, so its
  // guard is too. The rows are the app's own definitions': naming a narrower app needs an
  // argument no caller has.
  unsettledWrites<Ds extends DefsOf<A> = DefsOf<A>>(
    ...exact: [DefsOf<A>] extends [Ds] ? [] : [never]
  ): ReadonlyArray<Unsettled<Ds>>;
  // A method, so a Runtime of any services is still a Runtime where its services are not read.
  runPromise<A, E>(
    effect: Effect.Effect<A, E, R>,
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public option, as Effect.runPromise takes it: an omitted signal never aborts
    options?: { readonly signal?: AbortSignal },
  ): Promise<A>;
};

/**
 * What a Runtime is set up with; `R` is the services its app's contracts require, `P` whether it
 * saves.
 */
export type RuntimeSetup<R = never, A extends App = App, P extends boolean = boolean> = {
  readonly construct: () => Runtime<R, A>;
  readonly "~services"?: R;
  readonly "~app"?: A;
  readonly "~persists"?: P;
};

const LOAD_SILENT = "load silent";

// The store's load, a task of the Runtime's work, so a disposal during the boot interrupts it.
const LOAD = "load";

/**
 * Builds a Runtime over a platform, with its driver beside it for Flow's own suite (the public
 * Runtime does not carry it); `traced` hears each Owner's tasks and reports for a dev trace.
 */
export const buildRuntime = <R = never, A extends App = App>(
  config: RuntimeConfig,
  platform: Platform,
  admit: (evidence: ReadonlyArray<Evidence>) => void,
  traced: Traced,
) => {
  // Only built machines run; every finding of the app's construction fails the boot, at once.
  const { app: declared } = config;
  const { refusals, machines, defaults, compile } = catalogOf(declared);

  const entries = makeEntryTable({
    app: declared,
    running: machines,
    services: () => services,
    catalog: () => driver.machines,
    runs: () => Verdict.$is("Run")(driver.verdict(hydration.adopting([]))),
    offer: (adopted) => driver.offer(hydration.adopting(adopted), "adopt"),
    compile,
  });

  // Eager wiring that names a lazy machine holds it: bound before the boot admits any record.
  if (refusals.length === 0) entries.bindHeld();

  // The boot is over once the Runtime's life admits a run.
  const log = makeEvidenceLog(() => Verdict.$is("Run")(driver.verdict(Input.Run())));
  const host = Context.get(platform, Host);
  const report = makeRuntimeReport(host.report);
  const emits = makeEmits(report.deliver);
  // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- the Runtime owns one Scope for its whole life: its services and its work; dispose() closes it
  const root = Scope.makeUnsafe();
  // The services' Scope comes first and the work's second, so the root releases work first.
  // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- a child of the Runtime's root, released when the root closes
  const servicesScope = Scope.forkUnsafe(root);
  let services = Context.empty();
  const context = () => Context.merge(services, platform);

  // Each failed cleanup is an Issue as it is judged; on pagehide it also reports to the host.
  const work = makeOwner(
    root,
    context,
    (heard) => {
      driver.input(Input.CleanupFailed({ ending: driver.workAt(heard.at) }));

      if (
        driver.isPagehideCancel(heard.at) &&
        Verdict.$is("Run")(driver.verdict(Input.DisposeRuntime()))
      )
        report.hearImmediate(heard);
    },
    "work",
    traced,
  );

  const bootListeners = new Set<() => void>();
  const bootQueue = makeBootQueue();
  const booted = Deferred.makeUnsafe<void, FlowError>();

  const persistence = config.persistence !== undefined && config.scope !== undefined;

  // The scope's store, found in the services once they are built, else in the platform, where
  // Flow's test host gives one; a setup's own services win.
  let store = Option.none<Store["Service"]>();

  const compiledMachines = new Map([...machines].map(([id, m]) => [id, compile(m)]));

  const driver = makeDriver({
    machines: compiledMachines,
    lazy: entries,
    platform,
    work,
    persistence,
    store: () => Option.getOrElse(store, () => defect("a capture before the store was found")),
    captureMs: config.persistence?.captureMs ?? Duration.toMillis(RuntimeDefaults.captureInterval),
    repairSlots: config.repairSlots ?? RuntimeDefaults.repairSlots,
    admit,
    publication: publishing(
      makePublication({ machines: () => driver.machines, emits, report: report.deliver }),
      log.publish,
    ),
    onPagehide: () => {
      driver.interruptCalls();
    },
    onPageshow: () => {
      driver.resumeAfterPagehide();
    },
    sink: log.accept,
  });

  const hydration = makeHydration({ config, driver, entries, work, bootQueue, report, platform });

  const rejected = (code: "RuntimeNotReady" | "RuntimeDisposed") =>
    flowError([lifeRejection(code, "ready", "ready()", endedBy(driver.world().life))]);

  // What the core's life says of a boot that read nothing: the verdict a failed boot reports.
  const unreadBoot = () =>
    driver.verdict(Input.Boot({ stored: Stored.Refused(), inactive: new Set(), hydrations: [] }));

  const tryInput = (name: string, next: Input) =>
    Result.match(
      Result.try({ try: () => driver.input(next), catch: (cause) => callFailure(name, cause) }),
      { onSuccess: () => Effect.void, onFailure: (error) => Effect.fail(error) },
    );

  // A boot a disposal cut short: ready fails as the life says, with the cut task's whole Cause.
  const cutShort = (cause: Cause.Cause<never>) =>
    Effect.gen(function* () {
      yield* tryInput("ready", Input.BootFailed());
      const verdict = unreadBoot();
      const code = Verdict.$is("Reject")(verdict) ? verdict.code : "RuntimeDisposed";

      const error = flowErrorOf(
        [lifeRejection(code, "ready", "ready()", endedBy(driver.world().life))],
        cause,
      );

      return yield* Effect.failCause(Cause.combine(Cause.fail(error), cause));
    });

  // The services, the Store among them, are acquired whole, since one Layer cannot be split; then
  // storage is read and validated before any actor starts. The core's life decides whether the boot
  // it reads still opens the Runtime.
  const boot = Effect.fn("Runtime.boot")(function* () {
    const failed = (error: FlowError) =>
      tryInput("ready", Input.BootFailed()).pipe(
        // A bootstrap the disposal cancelled fails as the life says, keeping what failed it.
        Effect.andThen(
          Option.match(Option.liftPredicate(unreadBoot(), Verdict.$is("Reject")), {
            onSome: ({ code }) =>
              Effect.fail(
                flowErrorOf(
                  [lifeRejection(code, "ready", "ready()", endedBy(driver.world().life))],
                  Cause.fail(error),
                ),
              ),
            onNone: () => Effect.fail(error),
          }),
        ),
      );

    const [refusal, ...more] = refusals;

    if (refusal !== undefined) return yield* failed(flowError([refusal, ...more]));

    if (config.services !== undefined)
      services = yield* Layer.buildWithScope(config.services, servicesScope).pipe(
        Effect.provideService(StoreScope, { app: config.app.id, scope: config.scope ?? "" }),
        Effect.catch((cause) => failed(servicesFailed(cause))),
      );

    const error = missingServices([...machines.values()], services);

    if (Option.isSome(error)) return yield* failed(error.value);

    store = persistence
      ? yield* Effect.transposeOption(
          Option.map(
            Option.orElse(Context.getOption(services, Store), () =>
              Context.getOption(platform, Store),
            ),
            (found) => heldUntilReleased(found, servicesScope),
          ),
        )
      : Option.none();

    if (persistence && Option.isNone(store)) return yield* failed(noStore);

    // A load the store refused boots with nothing and no persistence; the core reports it. A load
    // still unanswered at the storage silence default is reported, and waited for. A disposal
    // during the boot interrupts the load: ready fails as the life says, keeping the load's whole
    // Cause, its cleanup's failure included.
    const stored = yield* storedAtBoot(
      platform,
      `${config.app.id}/${config.scope ?? ""}`,
      store,
      servicesScope,
      (given) => {
        work.fork(LOAD_SILENT, Effect.sleep(RuntimeDefaults.storageSilent), (ending) => {
          if (Ending.$is("Done")(ending)) driver.input(Input.LoadSilent());
        });

        return awaitTask(work, LOAD, given.load, cutShort).pipe(
          Effect.ensuring(Effect.sync(() => work.cancel(LOAD_SILENT))),
        );
      },
    );

    const hydrations = hydration.take();
    const opened = Input.Boot({ stored, inactive: entries.inactive(), hydrations });

    const verdict = driver.verdict(opened);
    yield* tryInput("ready", opened);

    // A boot step that failed with a defect stopped the Runtime: ready fails with both its
    // typed FlowError in E and that defect cause.
    if (isStopped(driver.world().life))
      return yield* stoppedRuntimeFailure(driver.ended, (cause) => callFailure("ready", cause));

    if (Verdict.$is("Reject")(verdict)) return yield* Effect.fail(rejected(verdict.code));

    bootQueue.drain((thrown) => report.deliver(Cause.die(thrown)));

    for (const listener of Array.from(bootListeners)) listener();

    hydration.ready();
  });

  // The first call runs the bootstrap once; every caller shares its Exit. The bootstrap is
  // uninterruptible, so interrupting the first caller delays its own interrupt until the
  // bootstrap ends (a stated limit: only that wait should be interrupted).
  const ready = Effect.fn("ready")(function* () {
    const start = Input.Start();

    return yield* Verdict.$match(driver.verdict(start), {
      Reject: ({ code }) => Effect.fail(rejected(code)),
      Drop: () => Deferred.await(booted),
      Run: () =>
        Effect.gen(function* () {
          const started = Result.try({
            try: () => driver.input(start),
            catch: (cause) => callFailure("ready", cause),
          });

          if (Result.isFailure(started)) {
            hydration.drop();
            yield* Deferred.fail(booted, started.failure);

            return yield* Effect.fail(started.failure);
          }

          driver.listen();

          return yield* Effect.uninterruptible(boot()).pipe(
            Effect.ensuring(Effect.sync(hydration.drop)),
            Effect.exit,
            Effect.flatMap((exit) => Deferred.done(booted, exit)),
            Effect.andThen(Deferred.await(booted)),
          );
        }),
    });
  });

  const facts = forgetFacts(driver, persistence, () => store, booted);

  const close = makeClose(driver, root, report, facts, context, traced);

  const handles = makeHandles(driver, emits, (machine) =>
    entries.hold({ machines: [machine], refs: [] }, () => undefined),
  );

  const resolved = makeAdmission(machines, defaults, driver, entries);

  const admission = {
    createLocal: <D extends AnyDefinition>(
      machine: Machine<D>,
      options: { readonly input: Parts<D>["Input"]; readonly props: Values },
      use: Use,
      minted: (handle: LocalActor<D>) => void,
    ) => handles.createLocal(machine, options, use, minted),
    ensure: resolved.ensure,
    ensureRef: resolved.ensureRef,
    namedRef: resolved.namedRef,
    ownsMachine: resolved.ownsMachine,
    dispose: resolved.dispose,
    holdNamed: resolved.holdNamed,
  };

  const runtime: Runtime<R, A> = {
    ready: entryEffect("ready", ready),
    // Before ready succeeds, no handle exists: the core's life rejects the ensure.
    ensureActor: entry("ensureActor", <D extends AnyDefinition>(ref: ActorRef<D>) => {
      const checked = refInternalsOf(ref);

      return handles.shared(checked.machine, resolved.ensureRef(ref, Option.none()));
    }),
    createActor: entry(
      "createActor",
      <D extends AnyDefinition>(
        machine: Machine<D>,
        options: { readonly input: Parts<D>["Input"]; readonly props?: PropsPatchOf<D> },
      ) => handles.createFromUnknown(machine, options, "host"),
    ),
    disposeActor: entry(
      "disposeActor",
      <D extends AnyDefinition>(target: Actor<D> | ActorRef<D>) => {
        Option.match(resolved.identityOf(target), {
          onNone: () => undefined,
          onSome: (actor) => {
            resolved.dispose(actor);
            driver.offer(Input.DisposeActor({ actor }), `disposeActor ${actor.name}`);
          },
        });
      },
    ),
    // The core's disposal ends first (calls settling within its bound are parked), then the
    // Runtime's work closes, a wanted forget deletes the scope's records whatever the work's close
    // reported, and the services release, all on the close's own fiber, so a caller that leaves
    // skips nothing; a failed close and a failed forget are both kept.
    dispose: entryEffect(
      "dispose",
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public option: an omitted option keeps saved data
      (options?: { readonly forget?: boolean }) =>
        Effect.gen(function* () {
          const forgetting = yield* admitDisposeForget(options);

          if (forgetting) close.wantForget();
          emits.clear();
          hydration.drop();

          return yield* sequenceEffects(
            tryInput("dispose", Input.DisposeRuntime()),
            close.join(forgetting),
          );
        }),
    ),
    unsettledWrites: entry("unsettledWrites", <Ds extends DefsOf<A>>() => unsettledOf<Ds>(driver)),
    runPromise: entry("runPromise", makeRunPromise<R>(driver)),
  };

  internals.set(runtime, {
    driver,
    attach: log.attach,
    evidence: log.view,
    digestKey: host.digestKey,
    onReport: report.subscribe,
    onBooted: (listener) => {
      bootListeners.add(listener);

      return () => void bootListeners.delete(listener);
    },
    bootQueue,
    joinClose: close.joinUnattended,
    report: report.deliver,
    dispose: () => runtime.dispose(),
    handles,
    entries,
    hydration,
    admission,
  });

  return { runtime, driver, admission };
};

/**
 * Sets up a Runtime over an app: `construct()` is synchronous and inert.
 *
 * **When to use**
 *
 * Once per host. `construct()` builds the Runtime; `ready()` starts it.
 *
 * **Gotchas**
 *
 * - A setup with an unknown or wrong-kind field, or an app `app` refuses, throws one
 *   {@link FlowError} naming each field.
 */
// RETURN_TYPE: the exported RuntimeSetup contract keeps the services the app requires and whether it saves.
export const runtimeSetup = door<RuntimeSetupCall>(
  "runtimeSetup",
  // FLOW_STATE_ALLOW_UNKNOWN: configuration validated once through setupIntake.
  (config: unknown) => {
    const parsed = setupIntake(config);

    if (Result.isFailure(parsed))
      return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

    const safe = parsed.success.value;
    const safeConfig = runtimeConfigOf(admitApp(safe.app), safe);

    const setup = {
      construct: entry(
        "construct",
        () => buildRuntime(safeConfig, browserPlatform(), () => undefined, Option.none()).runtime,
      ),
    };

    setups.set(setup, safeConfig);

    return setup;
  },
);

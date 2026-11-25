import { Cause, Context, Deferred, Duration, Effect, Layer, Option, Result, Scope } from "effect";
import { RuntimeDefaults } from "../core/defaults.ts";
import type { Evidence } from "../core/evidence.ts";
import { dependentsOf, Input, Stored } from "../core/step.ts";
import { endedBy, isStopped, Verdict } from "../core/life.ts";
import { type ActorId, actorKey, sameActor, type Wiring } from "../core/world.ts";
import { forgetFacts, heldUntilReleased, makeClose, type Unsettled, unsettledOf } from "./close.ts";
import { inputFieldsOf, LOCAL_PREFIX } from "../core/identity.ts";
import type { AnyDefinition, Machine } from "../definition.ts";
import type { Parts } from "../derive.ts";
import {
  type FlowError,
  flowError,
  flowErrorOf,
  foreignActorRef,
  lifeRejection,
  raise,
  refuse,
} from "../error.ts";
import { entry, entryEffect } from "../entry.ts";
import { setupFindings } from "../config.ts";
import { makeDriver, type Driver } from "./driver.ts";
import { actorIdOf, type ActorRef, refOf } from "./refs.ts";
import { defect } from "../core/defect.ts";
import { browserPlatform } from "./platform/browser.ts";
import { Ending, makeOwner, makeRuntimeReport, type Traced, awaitTask } from "./owners/owners.ts";
import { makeRunPromise } from "./run-promise.ts";
import { makeWiring } from "./wiring.ts";
import { Host, type Platform, storedAtBoot } from "./host.ts";
import { makeEmits } from "./emits.ts";
import {
  type Actor,
  checkedProps,
  isHandle,
  type LocalActor,
  linkOf,
  makeHandles,
  type PropsPatchOf,
} from "./actor-handle.ts";
import { Store, StoreScope } from "./store.ts";

export {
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
  type DefsOf,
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
  type App,
  type DefsOf,
  machineOf,
  constructionFindings,
  missingServices,
  noStore,
  type RuntimeConfig,
  type ServicesOf,
  servicesFailed,
  type SetupConfig,
} from "./setup.ts";

export { actorIdOf, actorRef, type ActorRef, type RefName } from "./refs.ts";

export { app } from "./app.ts";

import { app } from "./app.ts";
import { compiledOf, compiledOption } from "../compiled-of.ts";

export type { Actor, LocalActor, PropsPatchOf } from "./actor-handle.ts";

/**
 * What a Runtime keeps beside it for Flow's own tools: its driver, which `inspect(runtime)` reads,
 * and its one hook for `attachInspector`, which attaches a sink and nothing else.
 */
type Internals = {
  readonly driver: Driver;
  readonly attach: (sink: (evidence: Evidence) => void) => () => void;
};

const internals = new WeakMap<WeakKey, Internals>();

/**
 * A Runtime's driver and inspector hook. Only Flow's inspection reads them.
 */
export const internalsOf = (runtime: Runtime) =>
  internals.get(runtime) ?? defect("a Runtime this Flow did not construct");

const setups = new WeakMap<WeakKey, RuntimeConfig>();

/**
 * A setup's configuration, which a Story reads to boot the same setup in its own tab.
 */
export const configOf = <R>(setup: RuntimeSetup<R>) =>
  setups.get(setup) ?? defect("a setup runtimeSetup did not make");

/**
 * A constructed Runtime.
 *
 * **Details**
 *
 * `ready()` runs the one bootstrap: it reads storage before any actor starts. `ensureActor`
 * returns the one shared actor of a ref, creating it from the ref's input or restoring it.
 * `createActor` creates a new local actor from its input: it never persists, no ref names it, and
 * it lives until disposed. `dispose()` keeps the scope's saved data; `dispose({ forget: true })`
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
 * What a Runtime is set up with; `R` is the services its app's contracts require.
 */
export type RuntimeSetup<R = never, A extends App = App> = {
  readonly construct: () => Runtime<R, A>;
  readonly "~services"?: R;
  readonly "~app"?: A;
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
  const entries = Object.values(config.app.machines).filter((e) =>
    Option.isSome(compiledOption(machineOf(e))),
  );

  const refusals = constructionFindings(Object.values(config.app.machines).map(machineOf));

  const machines = new Map(entries.map((e) => [compiledOf(machineOf(e)).id, machineOf(e)]));

  // Each machine entry's default wiring: the ref of each context slot's provider.
  const defaults = new Map(
    entries.map((e) => [
      compiledOf(machineOf(e)).id,
      ("machine" in e ? e.context : undefined) ?? {},
    ]),
  );

  const { wiringOf, overridesOf, refused: contextRefused } = makeWiring(machines, defaults);

  const sinks = new Set<(evidence: Evidence) => void>();
  const host = Context.get(platform, Host);
  const emits = makeEmits(host.report);
  // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- the Runtime owns one Scope for its whole life: its services and its work; dispose() closes it
  const root = Scope.makeUnsafe();
  // The services' Scope comes first and the work's second, so the root releases work first.
  // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- a child of the Runtime's root, released when the root closes
  const servicesScope = Scope.forkUnsafe(root);
  let services = Context.empty();
  const context = () => Context.merge(services, platform);

  // Each failed cleanup is an Issue as it is judged.
  const work = makeOwner(
    root,
    context,
    (heard) => driver.input(Input.CleanupFailed({ ending: driver.workAt(heard.at) })),
    "work",
    traced,
  );

  const report = makeRuntimeReport(host.report);
  const booted = Deferred.makeUnsafe<void, FlowError>();

  const persistence = config.persistence !== undefined && config.scope !== undefined;

  // The scope's store, found in the services once they are built, else in the platform, where
  // Flow's test host gives one; a setup's own services win.
  let store = Option.none<Store["Service"]>();

  const driver = makeDriver({
    machines: new Map(
      [...machines].map(([id, m]) => [
        id,
        {
          ...compiledOf(m),
          wiring: new Map(
            Object.entries(defaults.get(id) ?? {}).map(([slot, ref]) => [slot, actorIdOf(ref)]),
          ),
        },
      ]),
    ),
    platform,
    work,
    report,
    persistence,
    store: () => Option.getOrElse(store, () => defect("a capture before the store was found")),
    captureMs: config.persistence?.captureMs ?? Duration.toMillis(RuntimeDefaults.captureInterval),
    admit,
    deliver: (emitted, finished) => emits.deliver(emitted, finished),
    // A callback that throws detaches only itself; sinks never change a step.
    sink: (batch) => {
      for (const e of batch)
        for (const sink of sinks)
          if (Result.isFailure(Result.try({ try: () => sink(e), catch: () => sink })))
            sinks.delete(sink);
    },
  });

  const rejected = (code: "RuntimeNotReady" | "RuntimeDisposed") =>
    flowError([lifeRejection(code, "ready", "ready()", endedBy(driver.world().life))]);

  // What the core's life says of a boot that read nothing: the verdict a failed boot reports.
  const unreadBoot = () => driver.verdict(Input.Boot({ stored: Stored.Refused() }));

  // A boot a disposal cut short: ready fails as the life says, with the cut task's whole Cause.
  const cutShort = (cause: Cause.Cause<never>) =>
    Effect.suspend(() => {
      driver.input(Input.BootFailed());
      const verdict = unreadBoot();
      const code = Verdict.$is("Reject")(verdict) ? verdict.code : "RuntimeDisposed";

      const error = flowErrorOf(
        [lifeRejection(code, "ready", "ready()", endedBy(driver.world().life))],
        cause,
      );

      return Effect.failCause(Cause.combine(Cause.fail(error), cause));
    });

  // The services, the Store among them, are acquired whole, since one Layer cannot be split; then
  // storage is read and validated before any actor starts. The core's life decides whether the boot
  // it reads still opens the Runtime.
  const boot = Effect.fn("Runtime.boot")(function* () {
    const failed = (error: FlowError) =>
      Effect.sync(() => driver.input(Input.BootFailed())).pipe(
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

    for (const error of Option.toArray(missingServices([...machines.values()], services)))
      return yield* failed(error);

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

    const opened = Input.Boot({ stored });
    const verdict = driver.verdict(opened);
    driver.input(opened);

    // A boot step that failed with a defect stopped the Runtime: ready fails with that defect.
    if (isStopped(driver.world().life)) return yield* driver.ended;

    if (Verdict.$is("Reject")(verdict)) return yield* Effect.fail(rejected(verdict.code));
  });

  // The first call runs the bootstrap once; every caller shares its Exit. The bootstrap is
  // uninterruptible, so interrupting the first caller delays its own interrupt until the
  // bootstrap ends (a stated limit: only that wait should be interrupted).
  const ready = Effect.fn("ready")(function* () {
    const start = Input.Start();

    return yield* Verdict.$match(driver.verdict(start), {
      Reject: ({ code }) => Effect.fail(rejected(code)),
      Drop: () => Deferred.await(booted),
      Run: () => {
        driver.input(start);

        return Effect.uninterruptible(boot()).pipe(
          Effect.exit,
          Effect.flatMap((exit) => Deferred.done(booted, exit)),
          Effect.andThen(Deferred.await(booted)),
        );
      },
    });
  });

  const facts = forgetFacts(driver, persistence, () => store, booted);

  const close = makeClose(driver, root, report, facts, context, traced);

  // Local actors are numbered by the Runtime that creates them; they never persist or outlive it.
  let locals = 0;

  const handles = makeHandles(driver, emits);

  // A ref names an identity only of a machine this Runtime's app runs.
  const ownRef = (ref: ActorRef) => {
    if (machines.get(compiledOf(ref.machine).id) === ref.machine) return actorIdOf(ref);

    return foreignActorRef([compiledOf(ref.machine).id], compiledOf(ref.machine).id, "Runtime");
  };

  // A handle names its own Runtime's identity; another Runtime's handle is refused.
  const identityOf = (target: Actor | ActorRef) => {
    if (!isHandle(target)) return ownRef(target);

    const link = linkOf(target);

    if (link.runtime === driver) return link.actor;

    return raise(
      flowError([
        {
          code: "ForeignActorRef",
          path: [link.actor.machine, link.actor.name],
          details: { reason: "OtherRuntime" },
        },
      ]),
    );
  };

  // What admission checks before an ensure or a dispose does any work; a Story's words pass it too.
  const admission = {
    // The providers an ensure's graph binds: each entry's wiring with the refs' overrides; an
    // identity anywhere in the graph that is live and bound otherwise is refused.
    ensure: (actor: ActorId, overrides: Wiring) => {
      const graph = wiringOf(actor, overrides, [actorKey(actor)]);

      const conflicting = [...graph].find(([key, wiring]) =>
        Option.exists(
          Option.fromUndefinedOr(driver.world().incarnations.get(key)),
          ({ bound }) =>
            bound.size !== wiring.size ||
            [...wiring].some(([slot, p]) => !sameActor(p, bound.get(slot) ?? actor)),
        ),
      );

      if (conflicting !== undefined) {
        const live = driver.world().incarnations.get(conflicting[0])?.actor ?? actor;

        return raise(
          contextRefused({
            code: "ConflictingActorRef",
            path: [live.machine, live.name],
            details: { name: live.name },
          }),
        );
      }

      return graph;
    },
    // A provider with bound consumers is not disposed: its consumers would lose their context.
    dispose: (actor: ActorId) => {
      const dependents = dependentsOf(driver.world(), actor);

      if (
        dependents.length > 0 &&
        Verdict.$is("Run")(driver.verdict(Input.DisposeActor({ actor })))
      )
        return raise(
          contextRefused({
            code: "BlockedByDependents",
            path: [actor.machine, actor.name, ...dependents.map(actorKey)],
            details: { name: actor.name, other: dependents.map(actorKey).join(", ") },
          }),
        );
    },
  };

  const runtime: Runtime<R, A> = {
    ready: entryEffect("ready", ready),
    // Before ready succeeds, no handle exists: the core's life rejects the ensure.
    ensureActor: entry("ensureActor", <D extends AnyDefinition>(ref: ActorRef<D>) => {
      const actor = ownRef(ref);
      const what = `ensureActor ${actor.name}`;

      const probe = Input.Ensure({
        actor,
        use: Option.none(),
        start: "create",
        wiring: Option.none(),
      });

      // The life decides first; then the context graph is checked, before any work.
      if (!Verdict.$is("Run")(driver.verdict(probe))) driver.offer(probe, what);

      // A ref whose ended actor's cleanup failed reports that failure until it is disposed.
      const failed = driver.quarantine(actor);

      if (Option.isSome(failed)) raise(failed.value);

      const graph = admission.ensure(actor, overridesOf(ref));
      driver.offer(Input.Ensure({ ...probe, wiring: Option.some(graph) }), what);

      return handles.shared(ref.machine, actor);
    }),
    createActor: entry(
      "createActor",
      <D extends AnyDefinition>(
        machine: Machine<D>,
        options: { readonly input: Parts<D>["Input"]; readonly props?: PropsPatchOf<D> },
      ) => {
        const compiled = compiledOf(machine);
        const what = `createActor ${compiled.id}`;

        // The input is checked by its Schemas before any work, as a value ref's is.
        if (inputFieldsOf(compiled).length > 0) actorIdOf(refOf(machine, options.input, {}));

        const props = Object.fromEntries(
          Object.entries(checkedProps(compiled, options.props ?? {}, what)).filter(
            ([, value]) => value !== undefined,
          ),
        );

        const actor = { machine: compiled.id, name: `${LOCAL_PREFIX}${locals + 1}` };
        driver.offer(Input.Create({ actor, input: options.input, props }), what);
        locals += 1;

        return handles.local(machine, actor);
      },
    ),
    disposeActor: entry(
      "disposeActor",
      <D extends AnyDefinition>(target: Actor<D> | ActorRef<D>) => {
        const actor = identityOf(target);
        admission.dispose(actor);

        // Lifted first, by a disposal that runs: this disposal's own reads may quarantine the ref
        // again as they end.
        if (Verdict.$is("Run")(driver.verdict(Input.DisposeActor({ actor })))) driver.lift(actor);
        driver.offer(Input.DisposeActor({ actor }), `disposeActor ${actor.name}`);
      },
    ),
    // The core's disposal ends first (calls settling within its bound are parked), then the
    // Runtime's work closes, a wanted forget deletes the scope's records whatever the work's close
    // reported, and the services release, all on the close's own fiber, so a caller that leaves
    // skips nothing; a failed close and a failed forget are both kept.
    dispose: entryEffect(
      "dispose",
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public option: an omitted option keeps saved data
      (options?: { readonly forget?: boolean }) => {
        const forgetting = options?.forget === true;

        return Effect.suspend(() => {
          if (forgetting) close.wantForget();
          driver.input(Input.DisposeRuntime());
          emits.clear();

          return close.join(forgetting);
        });
      },
    ),
    unsettledWrites: entry("unsettledWrites", <Ds extends DefsOf<A>>() => unsettledOf<Ds>(driver)),
    runPromise: entry("runPromise", makeRunPromise<R>(driver)),
  };

  internals.set(runtime, {
    driver,
    attach: (sink) => {
      sinks.add(sink);

      return () => void sinks.delete(sink);
    },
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
export const runtimeSetup = entry(
  "runtimeSetup",
  // RETURN_TYPE: the exported RuntimeSetup contract keeps the services the app requires.
  <A extends App>(config: SetupConfig<A>): RuntimeSetup<ServicesOf<A>, A> => {
    refuse(setupFindings(config));
    app(config.app);

    const setup: RuntimeSetup<ServicesOf<A>, A> = {
      construct: entry(
        "construct",
        () =>
          buildRuntime<ServicesOf<A>, A>(config, browserPlatform(), () => undefined, Option.none())
            .runtime,
      ),
    };

    setups.set(setup, config);

    return setup;
  },
);

import {
  Array as Arr,
  Cause,
  Clock,
  type Context,
  Data,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Scope,
} from "effect";
import { RuntimeDefaults } from "../core/defaults.ts";
import { isStopped } from "../core/life.ts";
import { laneKeyText } from "../core/lane-moves.ts";
import { Input } from "../core/step.ts";
import { isInFlight } from "../core/tx.ts";
import { actorKey, type AttemptId, byCodeUnits } from "../core/world.ts";
import { type Finding, type FlowError, flowError } from "../error.ts";
import type { StorageFailureReason, StorageReason } from "../core/catalog.ts";
import { failureOf } from "./owners/failure.ts";
import type { Driver } from "./driver.ts";
import {
  cleanupRun,
  detach,
  OwnerRecord,
  releaseTraced,
  type RuntimeReport,
  type Traced,
  waitAtMost,
} from "./owners/owners.ts";
import { Store, StorageFailure } from "./store.ts";
import type { AnyDefinition } from "../definition.ts";
import type { Parts } from "../derive.ts";

/**
 * One identity with writes still out, as `runtime.unsettledWrites()` lists it.
 *
 * **Details**
 *
 * `bound` is whether a live actor or its saved record holds the lanes; an unbound lane waits for an
 * adopting ensure or its owner's cancel. Each lane names its operation, its key text (none for an
 * unkeyed operation), its head's Attempt and its state: `Held` when its outcome is unsure,
 * `InFlight` for any other head (queued for its write, on the wire, or waiting to re-send).
 *
 * `Ds` is the Runtime's app's definitions: each identity's machine and its lanes' operations are
 * one definition's.
 */
export type Unsettled<Ds extends AnyDefinition = AnyDefinition> = Ds extends AnyDefinition
  ? UnsettledOf<Ds["id"], keyof Parts<Ds>["Operations"] & string>
  : never;

type UnsettledOf<Machine extends string, Operation extends string> = {
  readonly actor: { readonly machine: Machine; readonly name: string };
  readonly bound: boolean;
  readonly lanes: ReadonlyArray<{
    readonly operation: Operation;
    readonly key: Option.Option<string>;
    readonly attempt: AttemptId;
    readonly state: "InFlight" | "Held";
  }>;
};

/**
 * Every identity with a non-Idle lane, by key, each lane in lane order, named by the Runtime's
 * app's definitions `Ds`.
 */
// RETURN_TYPE: the exported Unsettled contract, by the app's definitions.
export function unsettledOf<Ds extends AnyDefinition>(driver: Driver): ReadonlyArray<Unsettled<Ds>>;
// The core's world mixes every machine's lanes, so the rows it builds are named by text; each
// machine and operation comes from a lane the app's own definition opened.
// RETURN_TYPE: the wide rows the overload above names by the app.
export function unsettledOf(driver: Driver): ReadonlyArray<Unsettled> {
  const world = driver.world();

  const byActor = Arr.groupBy(
    [...world.lanes].toSorted(([a], [b]) => byCodeUnits(a, b)).map(([, lane]) => lane),
    (lane) => actorKey(lane.actor),
  );

  return Object.entries(byActor)
    .toSorted(([a], [b]) => byCodeUnits(a, b))
    .map(([key, lanes]) => ({
      actor: { machine: lanes[0].actor.machine, name: lanes[0].actor.name },
      bound: world.incarnations.has(key) || world.records.has(key),
      lanes: lanes.map((lane) => ({
        operation: lane.operation,
        key: laneKeyText(driver.machines, lane),
        attempt: lane.head.id,
        state: isInFlight(lane) ? ("InFlight" as const) : ("Held" as const),
      })),
    }));
}

// The finding of the Runtime's own close still running at its bound: one fact, one name.
const releaseOverdue: Finding = {
  code: "ReleaseOverdue",
  path: ["dispose", "runtime"],
  details: {},
};

// A forget whose store refused, by the store's reason, or one that called no store, by why not.
const unforgotten = (reason: StorageFailureReason) =>
  flowError([{ code: "StorageFailure", path: ["dispose", "forget"], details: { reason } }]);

/**
 * The Runtime's facts a forget is decided from: whether it saves at all, whether it booted with a
 * Store and loaded the scope, whether the disposal's own writes are confirmed, whether its work
 * closed within the disposal bound, whether the forget was asked before the close reached it, and
 * whether a defect stopped the Runtime.
 */
export type ForgetFacts = {
  readonly persistence: boolean;
  readonly store: Option.Option<Store["Service"]>;
  readonly loaded: boolean;
  readonly stored: boolean;
  readonly workClosed: boolean;
  readonly asked: boolean;
  readonly stopped: boolean;
};

/**
 * What a forget does: nothing, when the Runtime saves nothing; delete the scope's records in its
 * Store; or refuse with no store call, by why.
 */
export type ForgetOutcome = Data.TaggedEnum<{
  Nothing: {};
  Delete: { store: Store["Service"] };
  Refuse: { reason: Exclude<StorageFailureReason, StorageReason> };
}>;

const ForgetOutcome = Data.taggedEnum<ForgetOutcome>();

/**
 * The one decision of a forget, from the Runtime's facts alone, read by every path that answers
 * one.
 *
 * **Details**
 *
 * A Runtime that saves nothing has nothing to delete, before anything else. A forget asked once the
 * close passed its own is refused `late`, or `stopped` when that close began on a defect. One that
 * cannot know it would delete everything is refused: `unbooted` (no boot, or no Store), `unloaded`
 * (the boot's load failed), `overdue` (work outlived the disposal bound and may yet write),
 * `unsaved` (a disposal write is unconfirmed and may land later). Otherwise it deletes; a refusal
 * of that deletion is the store's own reason, so `failed` always means the store was called.
 */
export const forgetOutcome = (facts: ForgetFacts) => {
  const refuse = (reason: Exclude<StorageFailureReason, StorageReason>) =>
    ForgetOutcome.Refuse({ reason });

  if (!facts.persistence) return ForgetOutcome.Nothing();

  if (!facts.asked) return refuse(facts.stopped ? "stopped" : "late");

  if (Option.isNone(facts.store)) return refuse("unbooted");

  if (!facts.loaded) return refuse("unloaded");

  if (!facts.workClosed) return refuse("overdue");

  return facts.stored ? ForgetOutcome.Delete({ store: facts.store.value }) : refuse("unsaved");
};

/**
 * The Runtime's own facts for {@link forgetOutcome}, read as its close reaches the forget: whether
 * it saves, its Store when it booted with one, whether the boot loaded the scope, whether the
 * disposal's writes are confirmed, and whether a defect stopped it.
 */
export const forgetFacts = (
  driver: Driver,
  persistence: boolean,
  storeOf: () => Option.Option<Store["Service"]>,
  booted: Deferred.Deferred<void, FlowError>,
) =>
  Effect.gen(function* () {
    const opened = (yield* Deferred.isDone(booted))
      ? Exit.isSuccess(yield* Effect.exit(Deferred.await(booted)))
      : false;

    return {
      persistence,
      store: opened ? storeOf() : Option.none(),
      loaded: driver.world().persistence,
      stored: driver.stored(),
      stopped: isStopped(driver.world().life),
    };
  });

// What a decided forget did: nothing, the deletion's own refusal by the store's reason, or a
// refusal with no store call.
const forgetRun = (outcome: ForgetOutcome) =>
  ForgetOutcome.$match(outcome, {
    Nothing: () => Effect.void,
    Delete: ({ store }) =>
      store.clear.pipe(Effect.mapError((refused) => unforgotten(refused.reason))),
    Refuse: ({ reason }) => Effect.fail(unforgotten(reason)),
  });

/**
 * The scope's Store as the Runtime holds it, whichever host gave it: once the services' Scope
 * starts its release every load, write and clear refuses `closed` without reaching the store, as a closed
 * connection's would, so no stage of a close uses it late.
 */
export const heldUntilReleased = (given: Store["Service"], services: Scope.Scope) =>
  Effect.gen(function* () {
    const open = { services: true };

    // Added after the services were built, so it runs first as they release.
    yield* Scope.addFinalizer(
      services,
      Effect.sync(() => {
        open.services = false;
      }),
    );

    const guarded = <A>(use: Effect.Effect<A, StorageFailure>) =>
      Effect.suspend(() =>
        open.services ? use : Effect.fail(new StorageFailure({ reason: "closed" })),
      );

    return Store.of({
      load: guarded(given.load),
      write: (batch) => guarded(given.write(batch)),
      clear: guarded(given.clear),
    });
  });

/**
 * The Runtime's one close and the result every caller shares: once the core's life ends
 * (Disposed, or Stopped by a defect), the Runtime's work closes (every task interrupted and
 * awaited, each incarnation's and each runPromise's Owner first), then a wanted forget deletes the
 * scope's records, then the root Scope releases the services, the Store among them.
 *
 * **Details**
 *
 * The close runs on its own fiber from construction, and every caller joins it, so it runs exactly
 * once whoever asks and however a caller leaves. Every use of the Store, the forget's included,
 * comes before the services' release. Whether a forget deletes, has nothing to delete or is
 * refused is {@link forgetOutcome}'s alone, both at the close's forget and for a forget asked once
 * the close passed it. Once the core's life ends (within its own disposal bound), the Owner tree's
 * close is waited for at most one more bound, the forget's storage wait not counted; past it the
 * close keeps running, dispose rejects with a `ReleaseOverdue` diagnostic, and each later failure
 * goes to the host's report. Each failed cleanup the close hears (a task's or a services
 * finalizer's) fails it with one CleanupFailed keeping every Cause; a defect that stopped the
 * Runtime is its failure instead, with every cleanup's Cause beside it. Each failure was an Issue
 * when it was found.
 */
export const makeClose = (
  driver: Driver,
  root: Scope.Closeable,
  report: RuntimeReport,
  facts: Effect.Effect<Omit<ForgetFacts, "workClosed" | "asked">>,
  context: () => Context.Context<never>,
  traced: Traced,
) => {
  // Whether a dispose asked to forget before the close reached its forget.
  const wanted = { forget: false };

  const services = Effect.gen(function* () {
    const released = yield* releaseTraced(root, traced, "root", 0);

    for (const _ of released) driver.input(Input.CleanupFailed({ ending: Option.none() }));

    if (Option.isSome(traced))
      traced.value(
        OwnerRecord.Report({
          owner: "root",
          parent: Option.none(),
          heardBy: "closer",
          causes: released.length,
        }),
      );

    report.hear(released.map((cause) => ({ cause, at: ["services"] })));
  });

  const close = Effect.gen(function* () {
    const ended = yield* Effect.exit(driver.ended);
    const bound = Duration.toMillis(RuntimeDefaults.disposalBound);
    const started = yield* Clock.currentTimeMillis;

    // The services release after the work however long it takes, and after the forget.
    const work = detach(driver.work.end(report.hear), context);
    const workClosed = Option.isSome(yield* waitAtMost(work, Duration.millis(bound)));
    const spent = (yield* Clock.currentTimeMillis) - started;

    const forgot = wanted.forget;
    const known = { ...(yield* facts), workClosed };

    // The forget's own failure, when it failed: a refusal's diagnostics join the close's one
    // FlowError, and a forget that died is a failed cleanup of its phase.
    const forgotten = forgot
      ? yield* cleanupRun(forgetRun(forgetOutcome({ ...known, asked: true })), ["forget"])
      : { failed: Option.none<FlowError>(), died: [] };

    const released = detach(Effect.andThen(Fiber.await(work), services), context);

    const servicesClosed =
      workClosed &&
      Option.isSome(yield* waitAtMost(released, Duration.millis(Math.max(0, bound - spent))));

    const overdue = servicesClosed ? [] : [releaseOverdue];

    if (overdue.length > 0) {
      // The wait that passed its bound, told as a task that failed.
      if (Option.isSome(traced))
        for (const record of [
          OwnerRecord.Task({
            owner: "overdue",
            task: 0,
            key: "close",
            phase: "started",
            failed: false,
          }),
          OwnerRecord.Task({
            owner: "overdue",
            task: 0,
            key: "close",
            phase: "Failed",
            failed: true,
          }),
          OwnerRecord.Report({
            owner: "overdue",
            parent: Option.none(),
            heardBy: "closer",
            causes: 1,
          }),
        ])
          traced.value(record);
    }

    // Every cleanup that failed, in the phase it ran in.
    const cleanups = [...report.late(), ...forgotten.died];

    const refused = Option.match(forgotten.failed, {
      onNone: () => [],
      onSome: (error) => error.diagnostics,
    });

    // What a forget asked once the close passed its own is answered: decided as unasked, since
    // the Store is gone.
    const unasked = ForgetOutcome.$match(forgetOutcome({ ...known, asked: false }), {
      Refuse: ({ reason }) => unforgotten(reason).diagnostics,
      Nothing: () => [],
      Delete: () => [],
    });

    return { ended, cleanups, overdue, forgotten: forgot ? refused : unasked };
  });

  const shared = detach(close, context);

  const closeJoin = {
    with: (forgetting: boolean, unattended: Option.Option<() => boolean>) =>
      Effect.flatMap(Fiber.join(shared), ({ ended, cleanups: raw, overdue, forgotten }) => {
        const cleanups = Option.isSome(unattended)
          ? raw.filter((heard) => !report.wasDeliveredImmediate(heard))
          : raw;

        const forget = forgetting ? forgotten : [];
        const includeEnded = Option.match(unattended, { onNone: () => true, onSome: (fn) => fn() });

        return Option.match(
          failureOf({
            where: ["dispose"],
            reason: "Closing",
            primary: [],
            cleanups,
            forget,
            overdue,
          }),
          {
            onNone: () => (includeEnded ? ended : Exit.void),
            onSome: (error) =>
              includeEnded
                ? // oxlint-disable-next-line flow-state/owners-only -- the core's own end, not a task's: a defect that stopped the Runtime leads its rejection
                  Exit.match(ended, {
                    onFailure: (defect) => Exit.failCause(Cause.combine(defect, Cause.die(error))),
                    onSuccess: () => Exit.fail(error),
                  })
                : Exit.fail(error),
          },
        );
      }),
  };

  return {
    // Asks the close to forget the scope's records before it releases the services.
    wantForget: () => {
      wanted.forget = true;
    },
    // What the close ended with: one FlowError for the whole crossing, the forget's failure in its
    // phase when one was wanted; a defect that stopped the Runtime leads it.
    join: (forgetting: boolean) => closeJoin.with(forgetting, Option.none()),
    // Unattended host close result: excludes cleanups already sent directly on pagehide and drops
    // the core's Stopped defect when a boot failure already handed it to its caller.
    joinUnattended: (includeEnded: () => boolean) =>
      closeJoin.with(false, Option.some(includeEnded)),
  };
};

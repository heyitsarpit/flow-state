import { type Cause, Context, Effect, Option, Scope } from "effect";
import { Stored } from "../core/input.ts";
import type { Store } from "./store.ts";

/**
 * Why the runtime writes a batch: to acknowledge an Attempt before its send, to capture a lane
 * record before a re-send, or a plain flush.
 */
export type Purpose = "acknowledge" | "capture" | "flush";

/**
 * What a batch the edge is writing is for: its purpose and the Attempts it acknowledges, provided
 * around each Store write. A `Store` never needs it; Flow's own test store records it.
 */
export const BatchFacts = Context.Reference<{
  readonly purpose: Purpose;
  readonly acknowledges: ReadonlyArray<string>;
}>("flow-state/BatchFacts", { defaultValue: () => ({ purpose: "flush", acknowledges: [] }) });

/**
 * Why a page's hidden listener is called: it was hidden (a visibilitychange to hidden), or it is
 * going away (a pagehide, which may follow a hide).
 */
export type Hiding = "hidden" | "pagehide";

/**
 * The platform facts Effect has no service for: page visibility and the boot's entropy.
 *
 * **Details**
 *
 * Time and fiber scheduling are Effect's own `Clock` and `Scheduler`, in the same Context: absent,
 * Effect's defaults apply; a test host provides its own. Every operation is the host's synchronous
 * primitive, as a page's visibility is. `sessionSeed` is fresh per boot, at least 128
 * random bits as hex, never restored; Attempt ids are minted from it. `freezeValues` deep-freezes
 * every admitted value (memory, selections, payloads, commit inputs), so a mutation throws where it
 * happens: on in dev and test hosts, off in production, which pays nothing. `workClock` is a
 * monotonic millisecond reader (`performance.now` in dev): a host that gives one has each step
 * timed, and a step slower than `RuntimeDefaults.slowWorkBudget` reported SlowWork; production
 * gives none and times nothing. A test host gives none unless its test controls the readings, so
 * evidence stays deterministic. `report` takes each failure no caller can be handed, as a page
 * reports an unhandled error: a cleanup failure found after `dispose()` stopped waiting for its
 * bound, with its whole Cause, and an emit listener's throw, as a FlowError keeping what it threw.
 */
export class Host extends Context.Service<
  Host,
  {
    readonly hidden: () => boolean;
    readonly onHidden: (listener: (why: Hiding) => void) => () => void;
    readonly sessionSeed: string;
    // The key the Runtime's inspector digests sensitive values with: never exported or saved.
    readonly digestKey: Uint8Array;
    readonly freezeValues: boolean;
    readonly workClock: Option.Option<() => number>;
    // FLOW_STATE_ALLOW_UNKNOWN: a late cleanup or a listener fails with whatever it threw.
    readonly report: (cause: Cause.Cause<unknown>) => void;
  }
>()("flow-state/Host") {}

/**
 * Whether a booting open owns its app's scope or runs `Second` beside the open that owns it.
 */
export type Ownership = "Owner" | "Second";

/**
 * What {@link ScopeLock} gives: a claim on a named scope, held while its Scope is open.
 */
export type ScopeClaims = {
  readonly claim: (name: string) => Effect.Effect<Ownership, never, Scope.Scope>;
};

/**
 * The platform's lock on an app's scope, which a persisted Runtime claims at boot, before it reads
 * its store, and holds until its services are released.
 *
 * **Details**
 *
 * `claim(name)` answers at once: `Owner` when this open took the lock, `Second` when another live
 * open of the same name holds it. The lock is released when the claim's Scope closes. Absent, every
 * open owns, as on a platform with no lock; then the store's fence decides whose batches land: the
 * last opener's load fences the others.
 */
export const ScopeLock = Context.Reference<ScopeClaims>("flow-state/ScopeLock", {
  defaultValue: () => ({ claim: () => Effect.succeed("Owner" as const) }),
});

/**
 * Subscription hook for a host page returning from back-forward cache (`pageshow`).
 */
export const PageResume = Context.Reference<(listener: () => void) => () => void>(
  "flow-state/PageResume",
  { defaultValue: () => () => () => undefined },
);

/**
 * Whether a Runtime loads the lazy entries a payload names once it is ready: a browser does, to
 * warm their code; a Story never does, since its commands adopt them.
 */
export const LazyLoads = Context.Reference<boolean>("flow-state/LazyLoads", {
  defaultValue: () => true,
});

/**
 * Subscription hook for a host connection coming back online (`online`).
 */
export const ConnectionRestored = Context.Reference<(listener: () => void) => () => void>(
  "flow-state/ConnectionRestored",
  { defaultValue: () => () => () => undefined },
);

/**
 * What a Runtime runs over: the Host, with `Clock` and `Scheduler` where they are not Effect's
 * defaults.
 */
export type Platform = Context.Context<Host>;

/**
 * What a persisted boot finds in its store: the scope's lock is claimed first, held until the
 * services' Scope closes; an open another holds it against boots `Second` and never calls its
 * store. Otherwise the store's records, or `Refused` when its load was refused. A Runtime with no
 * store claims nothing and finds no records.
 */
export const storedAtBoot = <E>(
  platform: Platform,
  name: string,
  store: Option.Option<Store["Service"]>,
  services: Scope.Scope,
  // The store's load as the boot waits for it: its records, or none when it was refused.
  load: (store: Store["Service"]) => Effect.Effect<Option.Option<ReadonlyMap<string, string>>, E>,
) =>
  Option.match(store, {
    // RETURN_TYPE: what the boot found, the same tagged value on every branch.
    onNone: (): Effect.Effect<Stored, E> => Effect.succeed(Stored.Loaded({ records: new Map() })),
    onSome: (given) => {
      // RETURN_TYPE: what the boot found, the same tagged value on every branch.
      const found = (ownership: Ownership): Effect.Effect<Stored, E> =>
        ownership === "Second"
          ? Effect.succeed(Stored.Second())
          : Effect.map(
              load(given),
              Option.match({
                onNone: () => Stored.Refused(),
                onSome: (records) => Stored.Loaded({ records }),
              }),
            );

      return Context.get(platform, ScopeLock)
        .claim(name)
        .pipe(Scope.provide(services), Effect.flatMap(found));
    },
  });

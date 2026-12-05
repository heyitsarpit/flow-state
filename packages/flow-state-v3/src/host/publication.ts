import { entityReaderOf } from "../core/entity-snapshot.ts";
import { Cause, Data, Option, pipe, Result } from "effect";
import type { EvidenceOf } from "../core/evidence.ts";
import { actorLifecycleOf, type Life } from "../core/life.ts";
import { sameValue } from "../core/same.ts";
import type { Machines } from "../core/tx.ts";
import type { Compiled } from "../core/compiled.ts";
import { decodeName } from "../core/identity.ts";
import { parseKey, RecordKey } from "../core/record-key.ts";
import type { Staged } from "../core/hydrate-merge.ts";
import { type ActorId, actorKey, type World } from "../core/world.ts";
import { flowErrorOf } from "../error.ts";
import type { Emits } from "./emits.ts";
import {
  outsideOf,
  type Snapshot,
  snapshotIn,
  stagedPosition,
  stagedSnapshot,
  withLifecycle,
} from "./snapshot.ts";

/**
 * What the turns since the last publication left for the next one: the actors they touched, or
 * every actor when a turn moved the Runtime's life, and their emits and finished actors in turn
 * order.
 */
export type Unpublished = {
  all: boolean;
  readonly touched: Set<string>;
  readonly emitted: Array<EvidenceOf<"Emitted">>;
  readonly finished: Array<ActorId>;
};

/**
 * An empty {@link Unpublished}, as a Runtime starts: its first publication compares every actor.
 */
// RETURN_TYPE: the driver's mutable record, which `all` and the arrays are written into.
export const unpublished = (): Unpublished => ({
  all: true,
  touched: new Set(),
  emitted: [],
  finished: [],
});

// One actor's published snapshot: the inside view the tooling reads and the outside view a
// handle reads, each kept as the Option its reader returns, so a read allocates nothing.
type Shown = {
  readonly actor: ActorId;
  readonly inside: Option.Option<Snapshot>;
  readonly outside: Option.Option<Snapshot>;
};

type PublicationLife = Data.TaggedEnum<{ Open: {}; Final: {} }>;

const PublicationLife = Data.taggedEnum<PublicationLife>();

const NONE: Option.Option<Snapshot> = Option.none();

type Listeners = { readonly actor: ActorId; readonly told: Set<() => void> };

// A watcher of one identity's presence by some test of the published world: told once per change.
type Watcher = {
  held: boolean;
  readonly holds: (world: Option.Option<World>) => boolean;
  readonly listener: () => void;
};

// A transferred view of an identity whose lazy machine is not adopted: the staged piece it was
// decoded from, kept while the published world stages that same piece.
type Transferred = { readonly piece: Staged; readonly outside: Option.Option<Snapshot> };

// The identity of each record the boot kept unread whose name its machine reads, by its key: a
// quarantined identity reads as one; a name that does not decode names no identity.
const quarantinedOf = (world: World, machines: Machines) =>
  new Map(
    world.kept.size === 0
      ? []
      : [...world.kept.keys()].flatMap((text) =>
          pipe(
            parseKey(text),
            Option.filter(RecordKey.$is("Actor")),
            Option.map(({ owner }) => ({ machine: owner.machine, name: owner.name })),
            Option.filter((actor) =>
              Option.exists(Option.fromUndefinedOr(machines.get(actor.machine)), (compiled) =>
                Result.isSuccess(decodeName(compiled, actor.name)),
              ),
            ),
            Option.map((actor) => [actorKey(actor), actor] as const),
            Option.toArray,
          ),
        ),
  );

// RETURN_TYPE: the snapshot an actor is shown with, its fields as the previous one's where equal.
const sameStore = (a: Snapshot, b: Snapshot) =>
  Option.getOrUndefined(Option.map(entityReaderOf(a), (r) => r.rev)) ===
  Option.getOrUndefined(Option.map(entityReaderOf(b), (r) => r.rev));

const reuse = (was: Option.Option<Shown>, next: Snapshot) =>
  Option.match(was, {
    onNone: () => next,
    onSome: (shown) =>
      Option.match(shown.inside, {
        onNone: () => next,
        // A snapshot shows the store too: one read at another store revision is not reused.
        onSome: (old) => (sameValue(old, next) && sameStore(old, next) ? old : next),
      }),
  });

/**
 * A Runtime's publication: the one owner of what its readers see. Each slice that leaves no mail
 * owed publishes the turns since the last: it compares each touched actor's snapshot with the one
 * last shown, writes the changed ones, tells each changed actor's listeners once and then delivers
 * the turns' emits.
 *
 * **Details**
 *
 * - `read` returns the same object until a publication changes the actor's snapshot, and none for
 *   an identity no publication showed.
 * - `final` compares every shown actor once more (with `world`), or marks each shown snapshot
 *   stopped (without one), tells its listeners and ends the publication: no listener runs again.
 * - A listener that throws is one report on the host's page; the others are still told.
 */
export const makePublication = (options: {
  readonly machines: () => Machines;
  readonly emits: Emits;
  // FLOW_STATE_ALLOW_UNKNOWN: a listener throws whatever it throws, kept whole as the report's cause.
  readonly report: (cause: Cause.Cause<unknown>) => void;
}) => {
  const { emits } = options;
  const memo = new Map<string, Shown>();
  const listeners = new Map<string, Listeners>();
  // Each identity's presence watchers, by its key: a publication tests only the keys it compared.
  const watchers = new Map<string, Set<Watcher>>();
  const transferred = new Map<string, Transferred>();
  let published = Option.none<World>();
  let version = 0;
  // How many publications changed each identity's snapshot.
  const revisions = new Map<string, number>();
  let life: PublicationLife = PublicationLife.Open();

  // The identity a key names, from whoever knows it: the memo, a listener, the world.
  const actorAt = (world: World, quarantined: ReadonlyMap<string, ActorId>, key: string) =>
    Option.firstSomeOf([
      Option.map(Option.fromUndefinedOr(memo.get(key)), (s) => s.actor),
      Option.map(Option.fromUndefinedOr(listeners.get(key)), (l) => l.actor),
      Option.map(Option.fromUndefinedOr(world.incarnations.get(key)), (i) => i.actor),
      Option.map(Option.fromUndefinedOr(world.records.get(key)), (r) => r.actor),
      Option.fromUndefinedOr(quarantined.get(key)),
    ]);

  const candidates = (
    world: World,
    quarantined: ReadonlyMap<string, ActorId>,
    pending: Unpublished,
  ) =>
    pending.all
      ? new Set([
          ...memo.keys(),
          ...listeners.keys(),
          ...world.incarnations.keys(),
          ...world.records.keys(),
          ...quarantined.keys(),
          ...pending.touched,
        ])
      : pending.touched;

  // The memo entries a world gives the keys: a changed one, or none for a key it shows no more.
  const compare = (
    world: World,
    quarantined: ReadonlyMap<string, ActorId>,
    keys: ReadonlySet<string>,
  ) =>
    [...keys].flatMap((key) =>
      Option.toArray(actorAt(world, quarantined, key)).flatMap((actor) => {
        const was = Option.fromUndefinedOr(memo.get(key));
        const next = snapshotIn(world, options.machines(), actor);

        if (Option.isNone(next)) return Option.isSome(was) ? [{ key, shown: Option.none() }] : [];

        const inside = reuse(was, next.value);

        if (Option.exists(was, (s) => Option.exists(s.inside, (old) => old === inside))) return [];

        const compiled = options.machines().get(actor.machine);

        const shown: Shown = {
          actor,
          inside: Option.some(inside),
          outside: Option.some(compiled === undefined ? inside : outsideOf(compiled, inside)),
        };

        return [{ key, shown: Option.some(shown) }];
      }),
    );

  const tell = (key: string) => {
    const told = listeners.get(key);

    if (told !== undefined) {
      for (const listener of Array.from(told.told)) {
        const ran = Result.try(listener);

        if (Result.isFailure(ran))
          options.report(
            Cause.die(
              flowErrorOf(
                [
                  {
                    code: "Defect",
                    path: [told.actor.machine, told.actor.name, "subscribe"],
                    details: { reason: "ListenerThrew", name: "subscribe" },
                  },
                ],
                ran.failure,
              ),
            ),
          );
      }
    }
  };

  // Writes the compared entries, then tells each changed actor's listeners once.
  const write = (changed: ReadonlyArray<{ key: string; shown: Option.Option<Shown> }>) => {
    if (changed.length > 0) version += 1;

    for (const { key } of changed) revisions.set(key, (revisions.get(key) ?? 0) + 1);

    for (const { key, shown } of changed)
      Option.match(shown, {
        onNone: () => memo.delete(key),
        onSome: (s) => memo.set(key, s),
      });

    for (const { key, shown } of changed) {
      tell(key);

      if (Option.isNone(shown)) listeners.delete(key);
    }
  };

  const tellWatchers = (world: Option.Option<World>, held: Iterable<Set<Watcher>>) => {
    for (const set of Array.from(held))
      for (const watcher of Array.from(set)) {
        const now = watcher.holds(world);

        if (now !== watcher.held) {
          watcher.held = now;
          const ran = Result.try(watcher.listener);

          if (Result.isFailure(ran))
            options.report(
              Cause.die(
                flowErrorOf(
                  [
                    {
                      code: "Defect",
                      path: ["watch"],
                      details: { reason: "ListenerThrew", name: "watch" },
                    },
                  ],
                  ran.failure,
                ),
              ),
            );
        }
      }
  };

  // A publication tells the watchers of the keys it compared, or every watcher when the staged
  // pieces changed, since staging touches no identity.
  const notifyPresence = (world: World, keys: ReadonlySet<string>, staged: boolean) =>
    tellWatchers(
      Option.some(world),
      staged
        ? watchers.values()
        : [...keys].flatMap((key) => Option.toArray(Option.fromUndefinedOr(watchers.get(key)))),
    );

  const watch = (
    actor: ActorId,
    holds: (world: Option.Option<World>) => boolean,
    listener: () => void,
  ) => {
    if (PublicationLife.$is("Final")(life)) return () => undefined;

    const key = actorKey(actor);
    const watcher: Watcher = { held: holds(published), holds, listener };
    const set = watchers.get(key) ?? new Set<Watcher>();

    set.add(watcher);
    watchers.set(key, set);

    return () => {
      set.delete(watcher);

      if (set.size === 0 && watchers.get(key) === set) watchers.delete(key);
    };
  };

  // Whether the published world shows an identity: a memo entry, or a staged piece of a lazy
  // machine not adopted, which only a reader holding that machine can decode.
  const shows = (world: Option.Option<World>, actor: ActorId) =>
    memo.has(actorKey(actor)) ||
    Option.exists(world, (w) => Option.exists(stagedPosition(w, actor), () => true));

  // The outside view of an identity's staged piece, decoded with the reader's machine, the same
  // object while the published world stages the same piece.
  const transferredView = (actor: ActorId, compiled: Compiled) =>
    Option.match(
      Option.flatMap(published, (w) => stagedPosition(w, actor)),
      {
        onNone: () => {
          transferred.delete(actorKey(actor));

          return NONE;
        },
        onSome: (piece) => {
          const key = actorKey(actor);
          const kept = transferred.get(key);

          if (kept !== undefined && kept.piece === piece) return kept.outside;

          const outside = Option.flatMap(published, (w) =>
            Option.map(stagedSnapshot(w, options.machines(), compiled, actor, piece), (inside) =>
              outsideOf(compiled, inside),
            ),
          );

          transferred.set(key, { piece, outside });

          return outside;
        },
      },
    );

  const end = () => {
    life = PublicationLife.Final();
    listeners.clear();
    watchers.clear();
    transferred.clear();
    emits.clear();
  };

  return {
    /**
     * Publishes the turns since the last publication, from a world that owes no mail; the caller
     * empties them after.
     */
    publish: (world: World, pending: Readonly<Unpublished>, deliver: boolean) => {
      if (PublicationLife.$is("Final")(life)) return;

      const staged = !Option.exists(published, (was) => was.staged === world.staged);
      const quarantined = quarantinedOf(world, options.machines());
      const keys = candidates(world, quarantined, pending);

      published = Option.some(world);
      write(compare(world, quarantined, keys));
      notifyPresence(world, keys, staged);

      if (deliver) emits.deliver(pending.emitted, pending.finished);
    },
    /**
     * The last publication: from the world the Runtime ended with, or, when it stopped with mail
     * owed, from each shown snapshot marked with the stopped life. Runs once.
     */
    final: (ended: Option.Option<World>, stoppedAs: Life) => {
      if (PublicationLife.$is("Final")(life)) return;

      write(
        Option.match(ended, {
          onSome: (world) =>
            compare(
              world,
              quarantinedOf(world, options.machines()),
              new Set([...memo.keys(), ...listeners.keys(), ...world.incarnations.keys()]),
            ),
          onNone: () =>
            [...memo].map(([key, shown]) => {
              const lifecycle = actorLifecycleOf(stoppedAs);
              const inside = Option.map(shown.inside, (s) => withLifecycle(s, lifecycle));

              return {
                key,
                shown: Option.some({
                  actor: shown.actor,
                  inside,
                  outside: Option.map(shown.outside, (s) => withLifecycle(s, lifecycle)),
                }),
              };
            }),
        }),
      );
      tellWatchers(Option.none(), watchers.values());
      end();
    },
    /**
     * The actor's last published snapshot as a handle shows it: none for an identity no
     * publication showed.
     */
    read: (actor: ActorId) => memo.get(actorKey(actor))?.outside ?? NONE,
    /**
     * The actor's snapshot as a handle of `compiled`'s machine shows it: its last published one,
     * or, before its lazy machine is adopted, the transferred view the published world stages for
     * it, decoded with that machine; none when the publication shows neither.
     */
    view: (actor: ActorId, compiled: Compiled) =>
      memo.get(actorKey(actor))?.outside ?? transferredView(actor, compiled),
    /**
     * Whether the last publication shows an identity: a published snapshot or a transferred view.
     */
    shows: (actor: ActorId) => shows(published, actor),
    /**
     * The actor's last published snapshot with its private fields, as the tooling reads it.
     */
    inside: (actor: ActorId) => memo.get(actorKey(actor))?.inside ?? NONE,
    /**
     * Adds a listener of the actor's published snapshot; returns its stop. After the last
     * publication it is never called.
     */
    subscribe: (actor: ActorId, listener: () => void) => {
      if (PublicationLife.$is("Final")(life)) return () => undefined;

      const key = actorKey(actor);
      const held = listeners.get(key) ?? { actor, told: new Set<() => void>() };
      listeners.set(key, held);
      // A listener added twice is told twice, as two subscriptions.
      const own = () => listener();
      held.told.add(own);

      return () => {
        held.told.delete(own);

        if (held.told.size === 0 && listeners.get(key) === held) listeners.delete(key);
      };
    },
    /**
     * Watches whether an identity has a live incarnation in the published world: told once per
     * change at a publication, and once at the final publication, after which none is live.
     */
    watchLive: (actor: ActorId, listener: () => void) =>
      watch(
        actor,
        (world) => Option.exists(world, (w) => w.incarnations.has(actorKey(actor))),
        listener,
      ),
    /**
     * Watches whether the publication shows an identity: told once per change at a
     * publication, and once at the final publication, after which none is shown.
     */
    watchShown: (actor: ActorId, listener: () => void) =>
      watch(actor, (world) => Option.isSome(world) && shows(world, actor), listener),
    version: () => version,
    revisionOf: (key: string) => revisions.get(key) ?? 0,
    /**
     * Every published inside snapshot by its identity, for the test tooling's cut.
     */
    shown: () =>
      [...memo.values()].flatMap((s) =>
        Option.toArray(Option.map(s.inside, (inside) => [s.actor, inside] as const)),
      ),
    /**
     * Visits every published inside snapshot with its memo key without intermediate array
     * allocations, for per-step test checks.
     */
    visitShown: (visit: (key: string, actor: ActorId, inside: Snapshot) => void) => {
      for (const [key, s] of memo) {
        if (Option.isSome(s.inside)) visit(key, s.actor, s.inside.value);
      }
    },
  };
};

/**
 * A Runtime's publication.
 */
export type Publication = ReturnType<typeof makePublication>;

/**
 * A publication that also tells `published` each time it publishes: how the evidence log learns
 * that what it holds was published.
 */
// RETURN_TYPE: the Publication contract the driver takes.
export const publishing = (publication: Publication, published: () => void): Publication => ({
  ...publication,
  publish: (world, pending, deliver) => {
    publication.publish(world, pending, deliver);
    published();
  },
  final: (ended, stoppedAs) => {
    publication.final(ended, stoppedAs);
    published();
  },
});

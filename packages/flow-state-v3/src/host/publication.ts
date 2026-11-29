import { entityReaderOf } from "../core/entity-snapshot.ts";
import { Cause, Data, Option, Result } from "effect";
import type { EvidenceOf } from "../core/evidence.ts";
import { actorLifecycleOf, type Life } from "../core/life.ts";
import { sameValue } from "../core/same.ts";
import type { Machines } from "../core/tx.ts";
import { type ActorId, actorKey, type World } from "../core/world.ts";
import { flowErrorOf } from "../error.ts";
import type { Emits } from "./emits.ts";
import { outsideOf, type Snapshot, snapshotIn, withLifecycle } from "./snapshot.ts";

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

type Presence = { wasLive: boolean; readonly told: Set<() => void> };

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
  const presence = new Map<string, Presence>();
  let version = 0;
  // How many publications changed each identity's snapshot.
  const revisions = new Map<string, number>();
  let life: PublicationLife = PublicationLife.Open();

  // The identity a key names, from whoever knows it: the memo, a listener, the world.
  const actorAt = (world: World, key: string) =>
    Option.firstSomeOf([
      Option.map(Option.fromUndefinedOr(memo.get(key)), (s) => s.actor),
      Option.map(Option.fromUndefinedOr(listeners.get(key)), (l) => l.actor),
      Option.map(Option.fromUndefinedOr(world.incarnations.get(key)), (i) => i.actor),
      Option.map(Option.fromUndefinedOr(world.records.get(key)), (r) => r.actor),
    ]);

  const candidates = (world: World, pending: Unpublished) =>
    pending.all
      ? new Set([
          ...memo.keys(),
          ...listeners.keys(),
          ...world.incarnations.keys(),
          ...world.records.keys(),
          ...pending.touched,
        ])
      : pending.touched;

  // The memo entries a world gives the keys: a changed one, or none for a key it shows no more.
  const compare = (world: World, keys: ReadonlySet<string>) =>
    [...keys].flatMap((key) =>
      Option.toArray(actorAt(world, key)).flatMap((actor) => {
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

  const notifyPresence = (world: Option.Option<World>) => {
    for (const [key, entry] of Array.from(presence)) {
      const nowLive = Option.exists(world, (w) => w.incarnations.has(key));

      if (nowLive !== entry.wasLive) {
        entry.wasLive = nowLive;

        for (const listener of Array.from(entry.told)) Result.try(listener);
      }
    }
  };

  const end = () => {
    life = PublicationLife.Final();
    listeners.clear();
    presence.clear();
    emits.clear();
  };

  return {
    /**
     * Publishes the turns since the last publication, from a world that owes no mail; the caller
     * empties them after.
     */
    publish: (world: World, pending: Readonly<Unpublished>, deliver: boolean) => {
      if (PublicationLife.$is("Final")(life)) return;

      write(compare(world, candidates(world, pending)));
      notifyPresence(Option.some(world));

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
      notifyPresence(Option.none());
      end();
    },
    /**
     * The actor's last published snapshot as a handle shows it: none for an identity no
     * publication showed.
     */
    read: (actor: ActorId) => memo.get(actorKey(actor))?.outside ?? NONE,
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
     * Watches whether an identity currently has a live incarnation in the World, notifying once per
     * presence transition at quiescent slice publication and once at the final publication.
     */
    watchLive: (actor: ActorId, listener: () => void, liveNow: boolean) => {
      if (PublicationLife.$is("Final")(life)) return () => undefined;

      const key = actorKey(actor);
      const held = presence.get(key) ?? { wasLive: liveNow, told: new Set<() => void>() };
      held.wasLive = liveNow;
      presence.set(key, held);
      const own = () => listener();
      held.told.add(own);

      return () => {
        held.told.delete(own);

        if (held.told.size === 0 && presence.get(key) === held) presence.delete(key);
      };
    },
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

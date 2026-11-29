import { isEntityRecordKey } from "./entity-record.ts";
import type { EntityStore } from "./entity-store.ts";
import { Duration, Equal, Option, Schema } from "effect";
import type { Values } from "./compiled.ts";
import { inputOfName, LOCAL_PREFIX } from "./identity.ts";
import type { Start } from "./input.ts";
import { makeContext } from "./context.ts";
import { Alarm } from "./alarms.ts";
import { makeApply } from "./apply.ts";
import { Change, How, Origin } from "./change.ts";
import { makeSchedules } from "./schedules.ts";
import { makeScheduleRestore } from "./schedule-restore.ts";
import { Act } from "./evidence-of.ts";
import type { LaneSteps } from "./lanes.ts";
import type { EntrySteps } from "./entries.ts";
import type { StreamSteps } from "./streams.ts";
import { isEntryKey } from "./entry-store.ts";
import type { LedgerSteps } from "./ledger.ts";
import { admit, admitHydrated } from "./admit.ts";
import { makeHolds } from "./hydrate-merge.ts";
import { dropOf, keepsBytes } from "./fate.ts";
import { positionKey, workKey } from "./persist.ts";
import { ownerText, parseKey, RecordKey } from "./record-key.ts";
import { RuntimeDefaults } from "./defaults.ts";
import { isInFlight, type Tx } from "./tx.ts";
import {
  type ActorId,
  actorKey,
  type ActorRecord,
  type CarriedPart,
  type LaneId,
  Mail,
  Phase,
  Place,
  byStart,
  type Use,
  type Wiring,
} from "./world.ts";
import type { Persistence } from "./persist.ts";

/**
 * Incarnations: creation, restore, uses, the grace and the end; each a change the one applier
 * applies.
 */
export const makeIncarnations = (
  tx: Tx,
  persistence: Persistence,
  ledger: LedgerSteps,
  lanes: LaneSteps,
  entries: EntrySteps,
  streams: StreamSteps,
  store: EntityStore,
) => {
  const { setAlarm, clearAlarm, incarnationOf, used, lanesOf, enqueue } = tx;
  const { removeActor } = persistence;

  const schedules = makeSchedules(tx);
  const { restore } = makeScheduleRestore(tx, schedules);

  // A consumer's providers are ensured with a use and released when it ends; ensure and release
  // are defined below and only called once a step runs.
  const context = makeContext(tx, {
    ensure: (provider, use, wiring) => ensure(provider, use, "create", wiring),
    release: (provider, use) => release(provider, use),
  });

  const apply = makeApply(tx, {
    persistence,
    ledger,
    lanes,
    entries,
    streams,
    schedules,
    restore,
    context,
    deliver: (actor, event, sender) => deliver(actor, event, sender),
  });

  const live = (actor: ActorId) => Option.fromUndefinedOr(incarnationOf(actor));

  // A restored record binds the providers it was saved with, unless the ensure names its own, and
  // starts the providers up its graph with the bindings it saved.
  const start = (
    actor: ActorId,
    from: Option.Option<ActorRecord>,
    input: Values,
    given: Option.Option<Wiring>,
    props: Values = {},
  ) => {
    const compiled = tx.machines.get(actor.machine);

    if (compiled === undefined) return;

    const wiring = Option.getOrElse(
      Option.orElse(
        Option.map(
          Option.flatMap(given, (g) => Option.fromUndefinedOr(g.get(actorKey(actor)))),
          (own) => new Map([...compiled.wiring, ...own]),
        ),
        () =>
          Option.filter(
            Option.map(from, (r) => r.context),
            (saved) => saved.size > 0,
          ),
      ),
      () => compiled.wiring,
    );

    apply(
      Option.none(),
      Change.Begin({
        actor,
        origin: Option.match(from, {
          onNone: () => Origin.Fresh({ input, props }),
          onSome: (record) => Origin.Restored({ record }),
        }),
        wiring,
        graph: Option.orElse(given, () => Option.map(from, (r) => r.graph)),
      }),
    );
  };

  // A use added to a live actor: its first wakes the actor's schedules, as a `Use` change; a
  // consumer's use claims what a payload inserted.
  const addUse = (actor: ActorId, use: Use) => {
    const returned = !used(actor);
    tx.putUses(actor, [...(tx.world().uses.get(actorKey(actor)) ?? []), use]);

    if (returned) apply(live(actor), Change.Use({ returned }));

    if (use !== "context" && use !== "hydrate") holds.claim(actor);
  };

  // A mount's holds on what a payload inserted, through this use table.
  const holds = makeHolds(tx, (actor, holding) =>
    holding ? addUse(actor, "hydrate") : release(actor, "hydrate"),
  );

  const ensure = (
    actor: ActorId,
    use: Option.Option<Use>,
    mode: Start,
    wiring: Option.Option<Wiring>,
  ) => {
    const key = actorKey(actor);

    if (incarnationOf(actor) === undefined) {
      const record = Option.fromUndefinedOr(tx.world().records.get(key));

      if (Option.isSome(record) || mode === "create") {
        const compiled = tx.machines.get(actor.machine);

        start(
          actor,
          record,
          compiled === undefined ? {} : inputOfName(compiled, actor.name),
          wiring,
        );
      }
    }

    if (incarnationOf(actor) === undefined) return;

    Option.match(use, {
      onNone: () => undefined,
      onSome: (u) => addUse(actor, u),
    });
  };

  const adoptOneLane = (
    candidates: ReadonlyArray<
      ReturnType<typeof tx.world>["incarnations"] extends ReadonlyMap<string, infer V> ? V : never
    >,
    oldKey: string,
    oldId: LaneId,
    machine: string,
  ) => {
    const moved = lanes.retargetLane(oldId, candidates, machine);

    if (Option.isSome(moved) && (tx.world().lanesOfActor.get(oldKey)?.size ?? 0) === 0)
      tx.drop("localInputs", oldKey);

    return moved;
  };

  // Moves unbound local Held lanes whose (machine, input) match to the oldest eligible live
  // local incarnation (by start order), skipping any incarnation that already owns (op, key).
  const adoptMatching = (machine: string, input: Values) => {
    const candidates = [...tx.world().incarnations.values()]
      .filter(
        (i) =>
          i.actor.name.startsWith(LOCAL_PREFIX) &&
          i.actor.machine === machine &&
          Equal.equals(i.input, input),
      )
      .toSorted(byStart);

    if (candidates.length === 0) return;

    const matchingKeys = [...tx.world().localInputs]
      .filter(([, savedInput]) => Equal.equals(savedInput, input))
      .map(([oldKey]) => oldKey);

    const adopted = new Set(
      matchingKeys.flatMap((oldKey) =>
        [...(tx.world().lanesOfActor.get(oldKey) ?? [])].flatMap((oldId) =>
          Option.toArray(adoptOneLane(candidates, oldKey, oldId, machine)),
        ),
      ),
    );

    for (const key of adopted) {
      const target = tx.world().incarnations.get(key);

      if (target !== undefined) apply(Option.some(target), Change.Lanes());
    }
  };

  // A local actor is always new and holds its caller's use ("host", "story", or "component").
  const createLocal = (actor: ActorId, input: Values, props: Values, use: Use) => {
    start(actor, Option.none(), input, Option.none(), props);

    const created = incarnationOf(actor);

    if (created === undefined) return;

    addUse(actor, use);
    adoptMatching(actor.machine, created.input);
  };

  const release = (actor: ActorId, use: Use) => {
    const key = actorKey(actor);
    const uses = tx.world().uses.get(key) ?? [];
    const at = uses.indexOf(use);

    if (at < 0) return;
    tx.putUses(actor, uses.toSpliced(at, 1));

    // The last use released: the actor's schedules sleep, holding no alarm.
    if (!used(actor) && Option.isSome(live(actor)))
      apply(live(actor), Change.Use({ returned: false }));
  };

  // A free actor's grace passed: it ends with its record kept, and any unbound local Held lanes
  // move oldest-first to live local actors with equal (machine, input).
  const end = (actor: ActorId) => {
    const existing = incarnationOf(actor);

    if (existing === undefined || !persistence.encodes(actor)) return;

    const isLocalHeld =
      actor.name.startsWith(LOCAL_PREFIX) &&
      lanesOf(actor).some(([, lane]) => Phase.$is("Held")(lane.head.phase));

    if (isLocalHeld) tx.put("localInputs", actorKey(actor), existing.input);

    apply(Option.some(existing), Change.End({ how: How.Grace() }));

    if (isLocalHeld) adoptMatching(actor.machine, existing.input);
  };

  /**
   * Disposes an identity or forgets it: its live incarnation ends without a record, its record is
   * removed, and its lanes stay, unbound until an adopting ensure. A reset position's bytes go with
   * the record; a plain dispose keeps every other fate the boot gave its keys; forget also lets go of its parked endings, its carried parts and
   * every key the boot kept unread, as evidence.
   */
  const dispose = (actor: ActorId, forgetting: boolean) => {
    const key = actorKey(actor);

    if (Option.isSome(live(actor)))
      apply(live(actor), Change.End({ how: forgetting ? How.Forgotten() : How.Disposed() }));
    else ledger.suspend(actor, forgetting);

    tx.drop("records", key);
    tx.drop("localInputs", key);
    tx.drop("storms", key);
    tx.dropUses(actor);

    if (
      Option.exists(
        Option.fromUndefinedOr(tx.world().kept.get(positionKey(actor))),
        (unread) => !keepsBytes(unread.fate),
      )
    )
      tx.drop("kept", positionKey(actor));

    if (forgetting) {
      forgetUnread(actor);

      // A forgotten identity's domain write lanes go: each hold is told once, its marks given up.
      for (const [id, lane] of lanesOf(actor))
        if (lane.head.claims.length > 0) {
          persistence.dropLane(id, lane);
          store.forgotten(id, lane);
          tx.act(Act.HoldForgotten({ actor, operation: lane.operation, record: workKey(actor) }));
        }
    }

    removeActor(actor);
  };

  const asObject = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json));

  // The holds a carried part keeps, each by its operation: one per lane or displaced Attempt, a
  // whole subject's or contract's lanes counted inside its saved JSON, each under its contract.
  const holdsOf = (part: CarriedPart) => {
    const entries = (json: Schema.Json) =>
      Option.match(asObject(json), { onNone: () => [], onSome: (o) => Object.entries(o) });

    const contracts = Place.$match(part.place, {
      Subject: () =>
        entries(part.json).flatMap(([contract, lanes]) => entries(lanes).map(() => contract)),
      Contract: ({ contract }) => entries(part.json).map(() => contract),
      Lane: ({ contract }) => [contract],
      Displaced: ({ contract }) => [contract],
      Row: () => [""],
    });

    return Option.match(part.held, {
      onNone: () => contracts,
      onSome: (h) => contracts.map(() => h.operation),
    });
  };

  // What an earlier build left that this one could not read: carried parts and the keys the boot
  // kept unread. Forget lets each go, with one HoldForgotten per carried hold and per kept key
  // other than the position; the kept keys are removed whatever the machine persists.
  const forgetUnread = (actor: ActorId) => {
    const carried = tx.world().carried.get(actorKey(actor)) ?? [];

    const kept = [...tx.world().kept.keys()].flatMap((record) =>
      Option.toArray(
        Option.filter(parseKey(record), (key) => ownerText(key.owner) === actorKey(actor)),
      ).map((key) => ({ record, key })),
    );

    if (carried.length === 0 && kept.length === 0) return;

    persistence.forgetKept(
      actor,
      kept.map((k) => k.record),
    );

    if (carried.length > 0) {
      tx.drop("carried", actorKey(actor));
      persistence.saveWork(actor);
    }

    for (const operation of carried.flatMap(holdsOf))
      tx.act(Act.HoldForgotten({ actor, operation, record: workKey(actor) }));

    for (const { record, key } of kept.filter((k) => k.record !== positionKey(actor)))
      tx.act(
        Act.HoldForgotten({
          actor,
          operation: RecordKey.$is("Lane")(key) ? key.operation : "",
          record,
        }),
      );
  };

  /**
   * Delivers a public event as a later turn of the target, by the send table: a live actor gets it,
   * an ended one is restored from the Runtime's copy of its record first, and a send never creates
   * an actor. With no actor to deliver to, the drop is told to the sender as evidence: a lazy
   * machine not adopted, a record the boot could not read, or none.
   */
  const deliver = (
    actor: ActorId,
    event: { readonly tag: string; readonly payload: Values },
    sender: Option.Option<ActorId>,
  ) => {
    const key = actorKey(actor);

    // A lazy machine not adopted is not in the catalog: a send never adopts it.
    if (!tx.machines.has(actor.machine))
      return tx.act(
        Act.SendTargetAbsent({ actor, event: event.tag, reason: "NotAdopted", sender }),
      );

    if (incarnationOf(actor) === undefined && tx.world().records.has(key))
      ensure(actor, Option.none(), "wake", Option.none());

    if (incarnationOf(actor) !== undefined) {
      enqueue(
        Mail.Event({ actor, ...event, chain: tx.chainNow(), resendable: Option.isNone(sender) }),
      );

      return;
    }

    tx.act(
      Act.SendTargetAbsent({
        actor,
        event: event.tag,
        reason: Option.match(Option.fromUndefinedOr(tx.world().kept.get(positionKey(actor))), {
          onNone: () => "NoRecord" as const,
          onSome: dropOf,
        }),
        sender,
      }),
    );
  };

  // ── after every step: free incarnations start their grace; used ones stop it. Only an
  // identity the step changed can change its verdict.
  const graces = () => {
    const judged = [...tx.dirtyActors()]
      .flatMap((key) => Option.toArray(Option.fromUndefinedOr(tx.world().incarnations.get(key))))
      .toSorted(byStart);

    for (const incarnation of judged) {
      const busy =
        used(incarnation.actor) ||
        lanesOf(incarnation.actor).some(([, lane]) => isInFlight(lane)) ||
        tx.world().mail.has(actorKey(incarnation.actor));

      const grace = Alarm.Grace({ actor: incarnation.actor, incarnation: incarnation.id });

      if (busy) clearAlarm(grace);
      else if (Option.isNone(tx.alarmed(grace)))
        setAlarm(grace, tx.env.now + Duration.toMillis(RuntimeDefaults.freeGrace));
    }
  };

  // Installs what an admission judged: positions, lanes, rows, carried parts and the records it
  // did not read, each added beside the World's own; the keys whose saved form changed marked for
  // the next capture; each record's report; and a wake for each identity owed an ending whose
  // position was restored. It calls no user code and fires no event: the start of each identity
  // it wakes delivers what it is owed.
  const install = (
    stored: ReadonlyMap<string, string>,
    lazy: ReadonlySet<string>,
    rebase: (record: ActorRecord) => ActorRecord = (record) => record,
    admission: typeof admit = admit,
  ) => {
    const admitted = admission(tx.machines, stored, lazy);

    for (const record of admitted.records)
      tx.put("records", actorKey(record.actor), rebase(record));

    for (const [id, lane] of admitted.lanes) tx.putLane(id, lane);

    for (const [key, unread] of admitted.kept) tx.put("kept", key, unread);

    for (const [key, carried] of admitted.carried) tx.put("carried", key, carried);

    for (const [key, keys] of admitted.legacy) tx.put("legacy", key, keys);
    ledger.restore(admitted.rows);

    for (const [key, mark] of admitted.dirty) persistence.mark(key, mark);

    for (const report of admitted.reports)
      tx.act(
        Act.Reported({
          code: report.code,
          record: Option.some(report.record),
          reason: report.reason,
        }),
      );

    for (const actor of admitted.owing) ensure(actor, Option.none(), "wake", Option.none());

    return { lanes: admitted.lanes, actors: admitted.records.map((record) => record.actor) };
  };

  // The machine a record key's owner names, if it parses.
  const machineOfKey = (key: string) => Option.map(parseKey(key), (k) => k.owner.machine);

  /**
   * Installs what the boot admitted from the store into an empty World. A record of a lazy machine
   * not adopted is kept dormant, unread, its text kept for its adoption.
   */
  const boot = (stored: ReadonlyMap<string, string>, lazy: ReadonlySet<string>) => {
    // Saved read entries are a cache, installed apart from the identities' records.
    entries.install(stored);

    const records = [...stored].filter(([key]) => !isEntryKey(key) && !isEntityRecordKey(key));

    const isDormant = (key: string) =>
      Option.exists(machineOfKey(key), (machine) => lazy.has(machine));

    tx.replace("dormant", new Map(records.filter(([key]) => isDormant(key))));

    return install(new Map(records.filter(([key]) => !isDormant(key))), lazy).lanes;
  };

  /**
   * Adopts lazy machines the catalog now holds: their dormant records are judged and installed
   * beside every other identity's, and each owed identity is woken once.
   */
  const adopt = (machines: ReadonlySet<string>, inactive: ReadonlySet<string>) => {
    const owned = [...tx.world().dormant].filter(([key]) =>
      Option.exists(machineOfKey(key), (machine) => machines.has(machine)),
    );

    for (const [key] of owned) tx.drop("dormant", key);

    const installed = install(new Map(owned), inactive).lanes;

    // A live consumer bound to a provider of an adopted machine, which could not start before, has
    // that provider ensured with its use, and reads its context at the next update.
    for (const incarnation of [...tx.world().incarnations.values()].toSorted(byStart)) {
      const waiting = [...incarnation.bound.values()].filter(
        (provider) => machines.has(provider.machine) && incarnationOf(provider) === undefined,
      );

      for (const provider of waiting)
        ensure(provider, Option.some("context"), "create", Option.none());

      if (waiting.length > 0) tx.owe(incarnation.actor);
    }

    return installed;
  };

  // A local actor's props patch waits in its mailbox, at the back, until it is served; an actor
  // that has ended has no mailbox to take it.
  const setProps = (actor: ActorId, patch: Values) => {
    if (incarnationOf(actor) !== undefined)
      tx.enqueue(Mail.Props({ actor, patch: tx.env.admit(patch) }));
  };

  /**
   * Installs hydrated records as restored ones, each moved by `rebase`: the identities installed.
   */
  const insert = (
    stored: ReadonlyMap<string, string>,
    lazy: ReadonlySet<string>,
    rebase: (record: ActorRecord) => ActorRecord,
  ) => install(stored, lazy, rebase, admitHydrated).actors;

  /**
   * Starts an identity from its installed record, holding no use: a restored start.
   */
  const activate = (actor: ActorId) => ensure(actor, Option.none(), "wake", Option.none());

  return {
    apply,
    dispose,
    setProps,
    insert,
    activate,
    hold: holds.hold,
    unhold: holds.unhold,
    schedules,
    start,
    ensure,
    deliver,
    create: createLocal,
    context,
    release,
    end,
    graces,
    boot,
    adopt,
  };
};

/**
 * Incarnations.
 */
export type IncarnationSteps = ReturnType<typeof makeIncarnations>;

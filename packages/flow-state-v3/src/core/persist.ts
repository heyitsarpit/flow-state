import { savedSchedulesOf, savedScopeOf } from "./schedule-restore.ts";
import { Fate, keepsBytes, notPersisted } from "./fate.ts";
import { Duration, Option, Result } from "effect";
import { Alarm } from "./alarms.ts";
import { Act } from "./evidence-of.ts";
import { IN_MAILBOX, type Owed, toIdentity } from "./ledger.ts";
import { encodeCanonical } from "./codec.ts";
import type { Instance } from "./instances.ts";
import { encodePosition, instancePart, type PartOf, savedPartOf } from "./record.ts";
import type { ScheduleMap } from "./record-shape.ts";
import { stampOf } from "./stamp.ts";
import { encodeWork } from "./record-work.ts";
import { workPartsOf } from "./work-drift.ts";
import { keyText, ownerText, parseKey, RecordKey } from "./record-key.ts";
import { RuntimeDefaults } from "./defaults.ts";
import type { Tx } from "./tx.ts";
import {
  type ActorId,
  actorKey,
  type ActorRecord,
  type AttemptId,
  Command,
  Due,
  type Incarnation,
  type Lane,
  type LaneId,
  Mark,
  type Marks,
  type Ticket,
  type TicketId,
  type Wiring,
  type World,
  type Write,
} from "./world.ts";

/**
 * The key an identity's position is stored under.
 */
export const positionKey = (actor: ActorId) => keyText(RecordKey.Actor({ owner: actor }));

/**
 * The key an identity's work is stored under.
 */
export const workKey = (actor: ActorId) => keyText(RecordKey.Work({ owner: actor }));

// The keys of an identity the boot kept a fate for, each with its fate; none in the usual case.
const keptOf = (world: World, actor: ActorId) =>
  world.kept.size === 0
    ? []
    : [...world.kept].flatMap(([text, { fate }]) =>
        Option.toArray(
          Option.filter(parseKey(text), (key) => ownerText(key.owner) === actorKey(actor)),
        ).map((key) => ({ key, fate })),
      );

const isNewer = (fate: Fate) => Fate.$is("Kept")(fate) && fate.why === "Newer";

const keepsWritten = (fate: Fate) => keepsBytes(fate) && !notPersisted(fate);

/**
 * Whether an identity's work cannot be written because of what the boot kept: a work-side key
 * (its work record or a legacy lane or owed record) kept unread, or any key of a group a newer
 * build wrote, which is kept whole.
 */
export const workKept = (world: World, actor: ActorId) =>
  keptOf(world, actor).some(
    ({ key, fate }) => isNewer(fate) || (!RecordKey.$is("Actor")(key) && keepsWritten(fate)),
  );

// Whether an identity's position cannot be written: its position key kept unread, or any key of a
// group a newer build wrote.
const positionKept = (world: World, actor: ActorId) =>
  keptOf(world, actor).some(
    ({ key, fate }) => isNewer(fate) || (RecordKey.$is("Actor")(key) && keepsWritten(fate)),
  );

// A row whose try is still in the mailbox: a step that ends with one (a drain stopped at its cap)
// marks the work record, which no move into or out of a saved delivery did.
const inMailbox = (row: Owed) => toIdentity(row) && IN_MAILBOX[row.delivery._tag];

// Each live incarnation's last record text with the graph it was encoded with: an incarnation is
// immutable, so the same one under the same bindings encodes the same text.
const texts = new WeakMap<
  Incarnation,
  { readonly graph: Wiring; readonly text: Result.Result<string, string> }
>();

// Each live instance's saved schedules and record part, written once: an instance is immutable,
// so the same one saves the same part.
const saved = new WeakMap<
  Instance,
  { readonly schedules: ScheduleMap; readonly part: ReturnType<typeof instancePart> }
>();

// An instance's saved schedules and part, kept by the instance.
const savedOf = (instance: Instance) => {
  const known = saved.get(instance);

  if (known !== undefined) return known;

  const schedules = savedScopeOf(instance.slot.fragment, instance.state, instance.schedules);
  const made = { schedules, part: instancePart(instance, schedules) };
  saved.set(instance, made);

  return made;
};

// A kept part and its schedules as one text, for comparison; a part that cannot encode as its
// reason.
const partText = (kept: { readonly schedules: ScheduleMap; readonly part: ReturnType<PartOf> }) =>
  Result.merge(
    Result.flatMap(kept.part, (part) =>
      Result.mapError(encodeCanonical([kept.schedules, part]), (failure) => failure._tag),
    ),
  );

const livePart: PartOf = (instance) => savedOf(instance).part;

/**
 * The instances of the given incarnations whose record part, as a capture reads it, differs from
 * one written fresh, by address text; empty when every kept part matches its instance.
 *
 * **When to use**
 *
 * In test tooling at a cut, beside the work record check: a part kept by anything less than its
 * whole instance would save an instance's old fields.
 */
export const partDrift = (incarnations: Iterable<Incarnation>) =>
  [...incarnations].flatMap((incarnation) =>
    [...incarnation.instances.values()].flatMap((instance) => {
      const schedules = savedScopeOf(instance.slot.fragment, instance.state, instance.schedules);
      const fresh = { schedules, part: instancePart(instance, schedules) };

      return partText(savedOf(instance)) === partText(fresh) ? [] : [instance.at];
    }),
  );

const sameGraph = (a: Wiring, b: Wiring) =>
  a.size === b.size && [...a].every(([key, bound]) => b.get(key) === bound);

// An identity's records in the order a batch writes them: its position, then its work.
const rank = Mark.$match({ Actor: () => 0, Work: () => 1, Gone: () => 2, Entry: () => 3 });

// The identity whose record a mark is, if it is one's.
const actorOf = (m: Mark) =>
  Mark.$match(m, {
    Actor: ({ actor }) => Option.some(actor),
    Work: ({ actor }) => Option.some(actor),
    Gone: ({ actor }) => Option.some(actor),
    Entry: () => Option.none<ActorId>(),
  });

// What a mark's write is grouped by: its identity, or the saved entry's own key.
const groupOf = (key: string, m: Mark) =>
  Mark.$match(m, {
    Actor: ({ actor }) => actorKey(actor),
    Work: ({ actor }) => actorKey(actor),
    Gone: ({ actor }) => actorKey(actor),
    Entry: () => key,
  });

/**
 * Persistence of a step: setters mark the record keys a step changes, and a capture encodes every
 * marked key from the World it is given, once, when the edge issues a batch.
 *
 * **Details**
 *
 * A step's marks are due when a send awaits them (`Awaited`), at once when an actor record was
 * removed or an incarnation ended (`Now`), and within the capture interval otherwise (`Later`).
 * An identity whose actor record cannot encode is withheld whole: its keys stay marked, so no lane
 * or owed record outruns its actor record.
 */
export const makePersistence = (tx: Tx) => {
  const { persisted, setAlarm, incarnationOf } = tx;

  // What this step did to the records: whether it marked any, whether they are due now, and the
  // tickets its sends await, each with its identity. Step-local, written in place.
  let marked = false;
  let now = false;
  const awaited: Array<{ readonly ticket: Ticket; readonly actor: ActorId }> = [];

  const mark = (key: string, made: Mark) => {
    marked = true;

    if (!tx.world().marked.has(key)) tx.put("marked", key, made);
  };

  // The bindings of every provider up a consumer's graph: a provider started for it again, saved or
  // not, binds as it did, even when it has no record of its own yet.
  const graphOf = (incarnation: Incarnation) => {
    const graph = new Map<string, ReadonlyMap<string, ActorId>>();

    // RETURN_TYPE: recursive: a provider's own providers are read on the way up.
    const walk = (consumer: Incarnation): void => {
      for (const provider of consumer.bound.values()) {
        const key = actorKey(provider);
        const live = incarnationOf(provider);

        if (live !== undefined && !graph.has(key)) {
          graph.set(key, live.bound);
          walk(live);
        }
      }
    };

    walk(incarnation);

    return graph;
  };

  // RETURN_TYPE: the Runtime's copy of a record, whose schedule list stays the record's shape.
  const recordOf = (
    incarnation: Incarnation,
    graph: Wiring = graphOf(incarnation),
  ): ActorRecord => ({
    actor: incarnation.actor,
    state: incarnation.state,
    memory: incarnation.memory,
    instances: incarnation.instances,
    instanceSchedules: new Map(
      [...incarnation.instances.values()].map((i) => [i.at, savedOf(i).schedules] as const),
    ),
    schedules: savedSchedulesOf(tx.machines, incarnation),
    context: incarnation.bound,
    seen: new Map([...incarnation.context].filter(([slot]) => incarnation.bound.has(slot))),
    baselines: incarnation.baselines,
    graph,
  });

  // A record's write, or the key and reason it cannot encode.
  const encoded = (key: string, text: Result.Result<string, string>) =>
    Result.mapBoth(text, {
      // RETURN_TYPE: a Write list, so a removal and a record are one list.
      onSuccess: (record): ReadonlyArray<Write> => [{ key, record: Option.some(record) }],
      onFailure: (reason) => ({ key, reason }),
    });

  // A record's text, each instance's part read by `partOf`.
  const textOf = (record: ActorRecord, partOf: PartOf) => {
    const compiled = tx.machines.get(record.actor.machine);

    return compiled === undefined
      ? Result.fail("machine")
      : encodePosition(tx.machines, compiled, record, Option.some(stampOf(compiled)), partOf);
  };

  // A live incarnation's record text, kept by the incarnation and its graph's bindings, so a ticket's
  // check and the capture that follows encode it once.
  const liveText = (incarnation: Incarnation) => {
    const graph = graphOf(incarnation);
    const known = texts.get(incarnation);

    if (known !== undefined && sameGraph(known.graph, graph)) return known.text;

    const text = textOf(recordOf(incarnation, graph), livePart);
    texts.set(incarnation, { graph, text });

    return text;
  };

  // An identity's actor record from the World: its live incarnation's, else the one the World
  // keeps for it, else a removal.
  const actorWrite = (actor: ActorId) => {
    const key = positionKey(actor);
    const live = incarnationOf(actor);

    // A record the boot kept unread is never written over: its bytes stay until forget.
    if (positionKept(tx.world(), actor)) return Result.succeed<ReadonlyArray<Write>>([]);

    if (live !== undefined) return encoded(key, liveText(live));

    const kept = tx.world().records.get(actorKey(actor));

    return kept === undefined
      ? Result.succeed<ReadonlyArray<Write>>([{ key, record: Option.none() }])
      : encoded(key, textOf(kept, savedPartOf(kept)));
  };

  // An identity's work record from the World: its lanes, the displaced Attempts it owes, its rows
  // and its carried parts; removed once it holds nothing. The write removes the legacy keys the
  // record was stepped from, in its batch. A work record the boot kept unread is never written.
  const workWrite = (actor: ActorId) => {
    const key = workKey(actor);

    if (workKept(tx.world(), actor)) return Result.succeed<ReadonlyArray<Write>>([]);

    const world = tx.world();

    const work = encodeWork(tx.machines, workPartsOf(world, actor));

    // A value that cannot be saved even alone is reported; its row is saved as unknown Restored,
    // and a row whose input has no key is left out.
    if (Result.isSuccess(work) && work.success.unsaved + work.success.lost > 0)
      tx.act(
        Act.Reported({
          code: "UnencodableValue",
          record: Option.some(key),
          reason: `${work.success.unsaved} values with no encoded form saved as unknown Restored, ${work.success.lost} rows with no encoded input left out`,
        }),
      );

    const legacy = (world.legacy.get(actorKey(actor)) ?? []).map((gone) => ({
      key: gone,
      record: Option.none(),
    }));

    return Result.mapBoth(work, {
      onFailure: (reason) => ({ key, reason }),
      // RETURN_TYPE: a Write list, so a removal and a record are one list.
      onSuccess: ({ text }): ReadonlyArray<Write> => [{ key, record: text }, ...legacy],
    });
  };

  const writeOf = (key: string, m: Mark) =>
    Mark.$match(m, {
      Actor: ({ actor }) => actorWrite(actor),
      Work: ({ actor }) => workWrite(actor),
      Gone: () => Result.succeed<ReadonlyArray<Write>>([{ key, record: Option.none() }]),
      Entry: ({ saved }) => Result.succeed<ReadonlyArray<Write>>([{ key, record: saved }]),
    });

  // An identity starts to wait: reported once, as it starts.
  const reportWithheld = (
    actor: ActorId,
    failure: { readonly key: string; readonly reason: string },
  ) => {
    if (!tx.world().withheld.has(actorKey(actor)))
      tx.act(
        Act.Reported({
          code: "UnencodableValue",
          record: Option.some(failure.key),
          reason: `withheld: ${failure.reason}`,
        }),
      );
  };

  /**
   * Whether an identity's actor record encodes from the World as it stands; one that does not is
   * withheld at once, reported as it starts to wait.
   *
   * **When to use**
   *
   * Before a move that must not outrun the record: a ticket a send awaits, and an end.
   */
  const encodes = (actor: ActorId) => {
    if (!persisted(actor)) return true;

    const write = actorWrite(actor);

    if (Result.isSuccess(write)) return true;
    reportWithheld(actor, write.failure);
    tx.put("withheld", actorKey(actor), actor);

    return false;
  };

  /**
   * Marks an identity's actor record as changed.
   */
  const saveActor = (actor: ActorId) => {
    if (incarnationOf(actor) !== undefined && persisted(actor))
      mark(positionKey(actor), Mark.Actor({ actor }));
  };

  /**
   * Keeps the record of an identity whose incarnation ends, which outlives it, and makes the
   * step's marks due at once. Its record needs no mark: every change to it was marked as made.
   */
  const keepEnded = (incarnation: Incarnation) => {
    if (!persisted(incarnation.actor)) return;
    tx.put("records", actorKey(incarnation.actor), recordOf(incarnation));
    now = true;
  };

  /**
   * Marks an identity's actor record as removed: captured at once.
   */
  const removeActor = (actor: ActorId) => {
    if (!persisted(actor)) return;
    now = true;
    mark(positionKey(actor), Mark.Actor({ actor }));
  };

  /**
   * Lets go of the keys the boot kept unread for a forgotten identity: each loses its fate and is
   * removed at once, whatever its machine persists.
   */
  const forgetKept = (actor: ActorId, keys: ReadonlyArray<string>) => {
    if (keys.length === 0) return;
    now = true;

    for (const key of keys) {
      tx.drop("kept", key);
      mark(key, Mark.Gone({ actor }));
    }
  };

  /**
   * Marks a saved read entry as changed, with the text it is now written as, or none to delete
   * it; a later change in the step replaces the earlier.
   */
  const saveEntry = (key: string, saved: Option.Option<string>) => {
    if (!tx.world().persistence) return;

    marked = true;
    tx.put("marked", key, Mark.Entry({ saved }));
  };

  /**
   * Marks an identity's work record as changed: a lane, a displaced Attempt, a row or a carried
   * part changed.
   */
  const saveWork = (actor: ActorId) => {
    if (persisted(actor)) mark(workKey(actor), Mark.Work({ actor }));
  };

  /**
   * Marks a lane as changed and returns the ticket a send awaits for its capture; `None` when the
   * identity does not persist.
   */
  const saveAwaited = (
    actor: ActorId,
    wanted: { readonly attempt: AttemptId; readonly purpose: "acknowledge" | "capture" },
  ) => {
    if (!persisted(actor)) return Option.none<TicketId>();

    const ticket: Ticket = { id: tx.mint("ticket"), ...wanted };
    saveWork(actor);
    awaited.push({ ticket, actor });

    return Option.some(ticket.id);
  };

  // ── lanes: every change of a lane's entry marks its identity's work record.
  const setLane = (id: LaneId, lane: Lane) => {
    tx.putLane(id, lane);
    saveWork(lane.actor);
  };

  /**
   * Puts a head on the wire without a mark: its record already says what the call carries, since
   * an acknowledgement or a capture landed it in flight with the retryCount it is sent with.
   */
  const sendLane = (id: LaneId, lane: Lane) => tx.putLane(id, lane);

  const dropLane = (id: LaneId, lane: Lane) => {
    tx.dropLane(id);
    saveWork(lane.actor);
  };

  // Only a step that left mail can end with a row in the mailbox.
  const markMailbox = () => {
    for (const rows of tx.world().mail.size > 0 ? tx.world().owed.values() : []) {
      const waiting = rows.find(inMailbox);

      if (waiting !== undefined) saveWork(waiting.actor);
    }
  };

  const dueOf = (tickets: ReadonlyArray<Ticket>) => {
    if (tickets.length > 0) return Due.Awaited({ tickets });

    return now ? Due.Now() : Due.Later();
  };

  /**
   * Ends a step: tells the edge when its marks are due. A ticket whose identity's actor record
   * cannot encode is refused at once, so no send waits on it; the others' silence is timed from
   * now.
   */
  const close = (final: ReadonlyArray<Ticket> = []) => {
    markMailbox();

    const sent = awaited.filter(({ actor }) => encodes(actor));

    const refused = awaited.filter((a) => !sent.includes(a)).map((a) => a.ticket.id);

    if (!marked && !now && final.length === 0 && refused.length === 0) return;

    for (const { ticket } of sent)
      setAlarm(
        Alarm.Silent({ ticket: ticket.id }),
        tx.env.now + Duration.toMillis(RuntimeDefaults.storageSilent),
      );

    const tickets = [...sent.map((a) => a.ticket), ...final];

    tx.command(Command.Persist({ refused, due: dueOf(tickets) }));
  };

  // The identity a ticket's send belongs to: the lane or displaced head that waits on it.
  const identityOf = (ticket: Ticket) =>
    Option.orElse(
      Option.map(tx.laneWaiting(ticket.id), ([, lane]) => lane.actor),
      () => Option.map(Option.fromUndefinedOr(tx.world().displaced.get(ticket.id)), (d) => d.actor),
    );

  // Every key to capture, by identity in first-mark order, each identity's keys in batch order.
  const byIdentity = (again: Marks) => {
    const identities = new Map<string, Array<readonly [string, Mark]>>();

    for (const entry of new Map([...again, ...tx.world().marked])) {
      const key = groupOf(...entry);
      const keys = identities.get(key);

      if (keys === undefined) identities.set(key, [entry]);
      else keys.push(entry);
    }

    return [...identities.values()].map((keys) =>
      keys.toSorted(([, a], [, b]) => rank(a) - rank(b)),
    );
  };

  // The identities that cannot write wait whole: their keys stay marked, and each is reported
  // once, as it starts to wait.
  const withhold = (
    held: ReadonlyArray<{
      readonly keys: ReadonlyArray<readonly [string, Mark]>;
      readonly failure: { readonly key: string; readonly reason: string };
    }>,
  ) => {
    const withheld = new Map(
      held.flatMap(({ keys, failure }) =>
        // Only an identity's records fail to encode; a saved entry always writes.
        keys.slice(0, 1).flatMap(([, m]) =>
          Option.toArray(actorOf(m)).map((actor) => {
            reportWithheld(actor, failure);

            return [actorKey(actor), actor] as const;
          }),
        ),
      ),
    );

    if (withheld.size > 0 || tx.world().withheld.size > 0) tx.replace("withheld", withheld);

    if (tx.world().marked.size > 0 || held.length > 0)
      tx.replace("marked", new Map(held.flatMap((h) => h.keys)));

    return withheld;
  };

  /**
   * Captures every marked key, and the keys of a refused batch, from the World as it stands: one
   * batch for the whole Runtime.
   *
   * **Details**
   *
   * An identity whose actor record cannot encode writes none of its records: its keys stay marked,
   * it is reported once as it starts to wait, and a ticket its sends await is refused. A record
   * written over a kept one is kept no more.
   */
  const capture = (tickets: ReadonlyArray<Ticket>, again: Marks) => {
    const projected = byIdentity(again).map((keys) => ({
      keys,
      written: Result.all(keys.map(([key, m]) => writeOf(key, m))),
    }));

    const went = projected.flatMap(({ keys, written }) =>
      Result.isSuccess(written) ? [{ keys, writes: written.success.flat() }] : [],
    );

    const withheld = withhold(
      projected.flatMap(({ keys, written }) =>
        Result.isFailure(written) ? [{ keys, failure: written.failure }] : [],
      ),
    );

    const writes = went.flatMap((w) => w.writes);

    for (const write of tx.world().kept.size > 0 ? writes : [])
      if (tx.world().kept.has(write.key)) tx.drop("kept", write.key);

    const refused = tickets.filter((t) =>
      Option.exists(identityOf(t), (actor) => withheld.has(actorKey(actor))),
    );

    tx.command(
      Command.Write({
        writes,
        marks: new Map(went.flatMap((w) => w.keys)),
        tickets: tickets.filter((t) => !refused.includes(t)),
        refused: refused.map((t) => t.id),
      }),
    );
  };

  return {
    saveActor,
    keepEnded,
    removeActor,
    forgetKept,
    saveEntry,
    saveWork,
    saveAwaited,
    setLane,
    sendLane,
    dropLane,
    encodes,
    close,
    capture,
    mark,
    marked: () => marked,
  };
};

/**
 * Persistence of a step.
 */
export type Persistence = ReturnType<typeof makePersistence>;

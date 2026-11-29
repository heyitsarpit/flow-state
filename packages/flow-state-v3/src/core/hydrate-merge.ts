import { Data, Option, Result, Schema } from "effect";
import { Alarm } from "./alarms.ts";
import { decodeCanonical } from "./codec.ts";
import { Operation } from "./compiled.ts";
import { type Entry, entryKeyOf, Request } from "./entry-view.ts";
import { Act } from "./evidence-of.ts";
import { type EntryPiece, Hydrating } from "./input.ts";
import { parseEntryKey, parseKey, RecordKey } from "./record-key.ts";
import { SavedArming, type SavedTimer } from "./record-shape.ts";
import type { Tx } from "./tx.ts";
import {
  type ActorId,
  type ActorKey,
  type ActorRecord,
  actorKey,
  type IncarnationId,
  type World,
} from "./world.ts";

/**
 * A hydrated piece waiting for its lazy entry's adoption: a position's record text, or a resource
 * entry's data text and age; each with its payload's capture instant.
 */
export type Staged = Data.TaggedEnum<{
  Position: { text: string; capturedAt: number };
  Entry: { text: string; age: number; capturedAt: number };
}>;

/**
 * Constructors and matchers for {@link Staged}.
 */
export const Staged = Data.taggedEnum<Staged>();

/**
 * One actor a payload inserted: the incarnation the merge activated, and whether a consumer's use
 * has claimed it. Once that incarnation ends the actor is no longer the payload's.
 */
export type Inserted = {
  readonly actor: ActorId;
  readonly incarnation: IncarnationId;
  readonly claim: "Unclaimed" | "Claimed";
};

/**
 * One applied payload: the instant its server captured it and each actor it inserted, by key.
 */
export type Applied = {
  readonly capturedAt: number;
  readonly inserted: ReadonlyMap<ActorKey, Inserted>;
};

/**
 * What the merge table hands on once it has decided a row: records to install as restored ones,
 * identities to activate, and resource data to land.
 */
export type MergeSteps = {
  // Installs restored records, each moved by `rebase`: the identities it installed.
  readonly insert: (
    stored: ReadonlyMap<string, string>,
    lazy: ReadonlySet<string>,
    rebase: (record: ActorRecord) => ActorRecord,
  ) => ReadonlyArray<ActorId>;
  readonly activate: (actor: ActorId) => void;
  readonly landed: (key: string, entry: Entry) => void;
};

// A saved timer's instants moved by `by` milliseconds, never before the epoch.
// RETURN_TYPE: the record's own SavedTimer, its arming's case kept.
const movedTimer = (saved: SavedTimer, by: number): SavedTimer => {
  const moved = (at: number) => Math.max(0, at + by);
  const { arming } = saved;

  if (SavedArming.guards.Due(arming))
    return {
      ...saved,
      arming: { ...arming, armedAt: moved(arming.armedAt), dueAt: moved(arming.dueAt) },
    };

  return SavedArming.guards.Held(arming)
    ? { ...saved, arming: { ...arming, armedAt: moved(arming.armedAt) } }
    : saved;
};

// One scope's saved timers moved by `by` milliseconds.
const movedScope = (map: ActorRecord["schedules"][string], by: number) =>
  Object.fromEntries(
    Object.entries(map).map(([name, saved]) => [
      name,
      "arming" in saved ? movedTimer(saved, by) : saved.map((one) => movedTimer(one, by)),
    ]),
  );

// A hydrated record's instants moved onto the client's clock by `by` milliseconds, before it
// starts: its timers' arming and its latest stream values.
// RETURN_TYPE: the record's own type, so its maps keep their value types.
const rebased = (record: ActorRecord, by: number): ActorRecord =>
  by === 0
    ? record
    : {
        ...record,
        // oxlint-disable-next-line flow-state/timers-decided -- a hydrated record's saved timers, moved onto the client's clock before any incarnation of it starts
        schedules: Object.fromEntries(
          Object.entries(record.schedules).map(([path, map]) => [path, movedScope(map, by)]),
        ),
        instanceSchedules: new Map(
          [...record.instanceSchedules].map(([address, map]) => [address, movedScope(map, by)]),
        ),
        bookmarks: new Map(
          [...record.bookmarks].map(([operation, leaves]) => [
            operation,
            new Map(
              [...leaves].map(([key, leaf]) => [
                key,
                {
                  ...leaf,
                  last: Option.map(leaf.last, (last) => ({
                    ...last,
                    at: Math.max(0, last.at + by),
                  })),
                },
              ]),
            ),
          ]),
        ),
      };

// The identity a position key names.
const ownerOf = (key: string) =>
  Option.flatMap(parseKey(key), (parsed) =>
    RecordKey.$is("Actor")(parsed) ? Option.some(parsed.owner) : Option.none(),
  );

/**
 * The merge table: the one owner of every hydrated piece's fate, and of the applied payload ids and
 * the staged pieces of lazy entries not adopted.
 *
 * **Details**
 *
 * An actor's position: a live incarnation keeps its own; then a saved record the store gave; then
 * the hydrated record is installed as a restored one and activated, its instants moved by the
 * capture's offset. A resource entry: one with a write pending or a lookup in flight keeps its own;
 * otherwise the younger by client-clock `at` wins and equal age keeps the client's; the hydrated
 * entry's `at` is `now - age - max(0, now - capturedAt)`, fresh at that age. A piece of a lazy
 * machine or read not adopted is staged, the first payload's kept, and decided by the same rows when
 * a holding call adopts it. A payload whose id was applied before inserts again only the actors it
 * recorded that no incarnation runs now. Each applied payload
 * keeps the actors it inserted, unclaimed, for the hold; a piece staged and
 * inserted at adoption is its holding call's, so no payload keeps it.
 */
export const makeHydrateMerge = (tx: Tx, steps: MergeSteps) => {
  const now = () => tx.env.now;

  // The Read of a contract the catalog runs with an output Schema a payload's data decodes by.
  const readOf = (contract: string) =>
    Option.fromUndefinedOr(
      [...tx.machines.values()]
        .flatMap((compiled) =>
          [...compiled.operations.values()].flatMap((op) =>
            Operation.$is("Read")(op) && op.contract === contract && Option.isSome(op.outputJson)
              ? [{ machine: compiled.id, op, output: op.outputJson.value }]
              : [],
          ),
        )
        .at(0),
    );

  const stage = (key: string, piece: Staged) => {
    if (!tx.world().staged.has(key)) tx.put("staged", key, piece);
  };

  // Whether the client's entry keeps its own over a hydrated one of this instant: work pending on
  // it, or data as young or younger.
  const keeps = (held: Option.Option<Entry>, at: number) =>
    Option.exists(
      held,
      (entry) =>
        entry.layers.length > 0 ||
        Request.$is("Running")(entry.request) ||
        Option.exists(entry.data, (data) => data.at >= at),
    );

  // An entry's row: kept, landed fresh at its age, staged, or dropped when its data does not decode.
  const entryRow = (recordKey: string, piece: EntryPiece, capturedAt: number) =>
    Option.map(parseEntryKey(recordKey), ({ contract, text: keyText }) => {
      const read = readOf(contract);

      if (Option.isNone(read)) return stage(recordKey, Staged.Entry({ ...piece, capturedAt }));

      const { machine, op, output } = read.value;
      const entry = entryKeyOf(contract, keyText);
      const held = tx.world().entries.get(entry);
      const at = now() - piece.age - Math.max(0, now() - capturedAt);

      const value = Result.flatMap(decodeCanonical(piece.text), (json) =>
        Schema.decodeUnknownResult(output)(json),
      );

      const key = Schema.decodeUnknownOption(op.key)(keyText);

      if (keeps(Option.fromUndefinedOr(held), at) || Result.isFailure(value) || Option.isNone(key))
        return;

      const asked = tx.mintPosition();
      const data = Option.some({ value: value.success, at, asked: Option.some(asked) });

      if (held === undefined) {
        steps.landed(entry, {
          contract,
          key: key.value,
          read: { machine, operation: op.name },
          data,
          staleAt: asked,
          request: Request.Idle(),
          last: Option.none(),
          unheldSince: Option.some(now()),
          layers: [],
        });
        tx.setAlarm(Alarm.Collect({ entry }), now() + op.gcTime);
      } else steps.landed(entry, { ...held, data, last: Option.none(), staleAt: asked });
    });

  // A position's row: the key it installs when the client lacks the identity, staged when its
  // machine is not adopted.
  const positionRow = (
    key: string,
    text: string,
    capturedAt: number,
    inactive: ReadonlySet<string>,
  ) =>
    Option.flatMap(ownerOf(key), (actor) => {
      if (inactive.has(actor.machine) || !tx.machines.has(actor.machine)) {
        stage(key, Staged.Position({ text, capturedAt }));

        return Option.none();
      }

      const lacks =
        tx.incarnationOf(actor) === undefined && !tx.world().records.has(actorKey(actor));

      return lacks ? Option.some([key, text] as const) : Option.none();
    });

  // The positions a payload holds that the client lacks, installed as restored records; one its
  // admission refuses is reported.
  const positions = (
    pieces: ReadonlyMap<string, string>,
    capturedAt: number,
    inactive: ReadonlySet<string>,
  ) => {
    const installed = new Map(
      [...pieces].flatMap(([key, text]) =>
        Option.toArray(positionRow(key, text, capturedAt, inactive)),
      ),
    );

    const by = Math.min(0, now() - capturedAt);
    const inserted = steps.insert(installed, inactive, (record) => rebased(record, by));
    const admitted = new Set(inserted.map(actorKey));

    for (const key of installed.keys())
      if (!Option.exists(ownerOf(key), (actor) => admitted.has(actorKey(actor))))
        tx.act(
          Act.Reported({
            code: "HydrationRejected",
            record: Option.some(key),
            reason: "its record was not admitted",
          }),
        );

    return inserted;
  };

  // Each inserted actor's live incarnation, unclaimed.
  const recorded = (inserted: ReadonlyArray<ActorId>) =>
    inserted.flatMap((actor) =>
      Option.toArray(
        Option.map(
          Option.fromUndefinedOr(tx.incarnationOf(actor)),
          (live) =>
            [
              actorKey(actor),
              { actor, incarnation: live.id, claim: "Unclaimed" as const },
            ] as const,
        ),
      ),
    );

  const merge = (
    payload: Extract<Hydrating, { readonly _tag: "Apply" }>,
    inactive: ReadonlySet<string>,
  ) => {
    const known = tx.world().hydrated.get(payload.id);

    if (known !== undefined) return replay(payload, known, inactive);

    for (const report of payload.reports) tx.act(Act.Reported(report));

    const inserted = positions(payload.actors, payload.capturedAt, inactive);

    for (const [key, piece] of payload.entries) entryRow(key, piece, payload.capturedAt);

    for (const actor of inserted) steps.activate(actor);

    tx.put("hydrated", payload.id, {
      capturedAt: payload.capturedAt,
      inserted: new Map(recorded(inserted)),
    });
  };

  // A payload applied before: each actor it recorded that no incarnation runs now is inserted again
  // through the position rows, so a saved record still wins; nothing is reported again.
  const replay = (
    payload: Extract<Hydrating, { readonly _tag: "Apply" }>,
    known: Applied,
    inactive: ReadonlySet<string>,
  ) => {
    const ended = new Set(replayable(tx.world(), payload.id).map(actorKey));

    const pieces = new Map(
      [...payload.actors].filter(([key]) =>
        Option.exists(ownerOf(key), (actor) => ended.has(actorKey(actor))),
      ),
    );

    const again = positions(pieces, payload.capturedAt, inactive);

    for (const actor of again) steps.activate(actor);

    tx.put("hydrated", payload.id, {
      ...known,
      inserted: new Map([...known.inserted, ...recorded(again)]),
    });
  };

  // Whether a holding call's adoption lets a staged piece be read now.
  const readable = (key: string, piece: Staged) =>
    Staged.$match(piece, {
      Position: () => Option.exists(ownerOf(key), (actor) => tx.machines.has(actor.machine)),
      Entry: () =>
        Option.exists(parseEntryKey(key), ({ contract }) => Option.isSome(readOf(contract))),
    });

  /**
   * Applies one payload the gate passed, or makes its refusal's one report.
   */
  const apply = (hydration: Hydrating, inactive: ReadonlySet<string>) =>
    Hydrating.$match(hydration, {
      Apply: (payload) => merge(payload, inactive),
      Refuse: ({ report }) => tx.act(Act.Reported(report)),
    });

  /**
   * A holding call adopted lazy machines: each staged piece the host refused now that it can test
   * the closure's Schemas is dropped and reported; each other piece it can now read is decided by
   * the same rows, after the adopted machines' saved records were installed, so a saved record wins.
   */
  const adopt = (inactive: ReadonlySet<string>, refused: ReadonlyMap<string, string>) => {
    for (const [key, reason] of refused) {
      tx.drop("staged", key);
      tx.act(Act.Reported({ code: "HydrationMalformed", record: Option.some(key), reason }));
    }

    const ready = [...tx.world().staged].filter(
      ([key, piece]) => !refused.has(key) && readable(key, piece),
    );

    for (const [key] of ready) tx.drop("staged", key);

    const inserted = ready.flatMap(([key, piece]) =>
      Staged.$match(piece, {
        Position: ({ text, capturedAt }) => positions(new Map([[key, text]]), capturedAt, inactive),
        Entry: ({ text, age, capturedAt }) => {
          entryRow(key, { text, age }, capturedAt);

          return [];
        },
      }),
    );

    for (const actor of inserted) steps.activate(actor);
  };

  return { apply, adopt };
};

/**
 * The actors an applied payload recorded that no incarnation runs now: what a replay of it inserts
 * again.
 */
export const replayable = (world: World, id: string) =>
  [...(world.hydrated.get(id)?.inserted ?? [])].flatMap(([key, one]) =>
    world.incarnations.has(key) ? [] : [one.actor],
  );

/**
 * A mount's holds on what a payload inserted and a consumer's claim of it: the claim mark is this
 * module's; each hydrate use is taken (`holding`) or given back through the use table's own `use`.
 */
export const makeHolds = (tx: Tx, use: (actor: ActorId, holding: boolean) => void) => {
  // Each actor the payload inserted whose incarnation still lives and no consumer has claimed.
  const unclaimed = (payload: string) =>
    [...(tx.world().hydrated.get(payload)?.inserted.values() ?? [])].filter(
      (one) => one.claim === "Unclaimed" && tx.incarnationOf(one.actor)?.id === one.incarnation,
    );

  return {
    /**
     * A mount of a payload takes one hydrate use on each actor it inserted that no consumer claimed.
     */
    hold: (payload: string) => {
      for (const one of unclaimed(payload)) use(one.actor, true);
    },
    /**
     * A mount of a payload unmounts: one hydrate use leaves each actor it still holds.
     */
    unhold: (payload: string) => {
      for (const one of unclaimed(payload)) use(one.actor, false);
    },
    /**
     * A consumer's first use of an actor a payload inserted claims it: it keeps the consumer's use
     * and loses every hydrate use, and no mount holds it again.
     */
    claim: (actor: ActorId) => {
      const key = actorKey(actor);
      const live = tx.incarnationOf(actor);

      for (const [payload, applied] of tx.world().hydrated) {
        const one = applied.inserted.get(key);

        if (one?.claim !== "Unclaimed" || live?.id !== one.incarnation) continue;

        tx.put("hydrated", payload, {
          ...applied,
          inserted: new Map([...applied.inserted, [key, { ...one, claim: "Claimed" as const }]]),
        });

        while ((tx.world().uses.get(key) ?? []).includes("hydrate")) use(actor, false);
      }
    },
  };
};

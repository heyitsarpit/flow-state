import { Option, Result } from "effect";
import { isReadWrites, Operation, type ReadWrite } from "./compiled.ts";
import {
  applied,
  Cue,
  type Entry,
  type EntryKey,
  entryKeyOf,
  type Layer,
  movedBy,
  Request,
} from "./entry-view.ts";
import { Act } from "./evidence-of.ts";
import type { Tx } from "./tx.ts";
import type { Channel } from "./vocabulary.ts";
import type { ActorId, AttemptId, Head } from "./world.ts";

// Where a batch's first change with a key of no valid form points: its read and the key field.
type KeyAt = { readonly contract: string; readonly field: string };

// Why a success batch applies nothing: an InvalidUpdate, or an InvalidKey at its change's key.
type Refusal = Option.Option<KeyAt>;

const firstInvalidKey = (writes: ReadonlyArray<ReadWrite>) => {
  for (const w of writes)
    if (Result.isFailure(w.keyText))
      return Option.some<KeyAt>({ contract: w.contract, field: w.keyText.failure });

  return Option.none<KeyAt>();
};

/**
 * What commits do to read entries: a commit's optimistic changes, applied at its start and moved by
 * its Attempt's ending, and a write's success writes. Each change of an entry's data goes through
 * the entry table's `apply`.
 */
export const makeEntryWrites = (
  tx: Tx,
  {
    apply,
    put,
    touch,
  }: {
    readonly apply: (key: EntryKey, cue: Cue) => void;
    readonly put: (key: EntryKey, entry: Entry) => void;
    readonly touch: (key: EntryKey) => void;
  },
) => {
  const readIn = (
    compiled: { readonly id: string; readonly operations: ReadonlyMap<string, Operation> },
    contract: string,
  ) => {
    for (const op of compiled.operations.values())
      if (Operation.$is("Read")(op) && op.contract === contract)
        return Option.some({ machine: compiled.id, operation: op.name });

    return Option.none();
  };

  const readFor = (contract: string, actor: ActorId) => {
    const owned = tx.machines.get(actor.machine);
    const first = owned === undefined ? Option.none() : readIn(owned, contract);

    if (Option.isSome(first)) return first;

    for (const compiled of tx.machines.values()) {
      const found = readIn(compiled, contract);

      if (Option.isSome(found)) return found;
    }

    return Option.none();
  };

  // The entry a change names, when its key is valid and the entry exists.
  const entryOf = (w: ReadWrite) =>
    Option.flatMap(Result.getSuccess(w.keyText), (text) => {
      const key = entryKeyOf(w.contract, text);

      return Option.map(Option.fromUndefinedOr(tx.world().entries.get(key)), (entry) => ({
        key,
        entry,
      }));
    });

  // Ensures an entry exists for a replacing `set()` change on an uncached key.
  const ensuredEntryOf = (w: ReadWrite, actor: ActorId) =>
    Option.orElse(entryOf(w), () =>
      Option.flatMap(w.replaces ? Result.getSuccess(w.keyText) : Option.none<string>(), (text) =>
        Option.map(readFor(w.contract, actor), (read) => ({
          key: entryKeyOf(w.contract, text),
          entry: {
            contract: w.contract,
            key: tx.env.admit(w.key),
            read,
            data: Option.none(),
            staleAt: 0,
            request: Request.Idle(),
            last: Option.none(),
            unheldSince: Option.none(),
            layers: [],
          } satisfies Entry,
        })),
      ),
    );

  /**
   * A commit that minted its Attempt applies its optimistic changes, each on the entry its read's
   * contract and key name; a replacing `set()` on an uncached key creates the entry held by its
   * layer. An `update()` on an entry that does not exist applies nothing. A batch with a change
   * whose key has no valid form applies no layer and is reported once (`InvalidKey`).
   */
  const layer = (
    actor: ActorId,
    operation: string,
    attempt: AttemptId,
    writes: ReadonlyArray<ReadWrite>,
  ) => {
    const invalid = firstInvalidKey(writes);

    if (Option.isSome(invalid)) {
      tx.act(Act.InvalidKey({ actor, store: Option.none(), operation, ...invalid.value }));

      return;
    }

    for (const w of writes) {
      const found = ensuredEntryOf(w, actor);

      if (Option.isSome(found)) {
        const { key, entry } = found.value;
        put(key, {
          ...entry,
          layers: [
            ...entry.layers,
            { attempt, update: w.update, replaces: w.replaces, settled: Option.none() },
          ],
        });
      }
    }
  };

  // An Attempt's updates marked settled now: each is kept until a read asked after it lands.
  const settle = (key: EntryKey, entry: Entry, mine: (l: Layer) => boolean) => {
    const at = tx.mintPosition();
    put(key, {
      ...entry,
      layers: entry.layers.map((l) => (mine(l) ? { ...l, settled: Option.some(at) } : l)),
    });
  };

  // How each Attempt ending moves the entry's updates of that Attempt.
  const ENDED = {
    success: settle,
    unknown: (key: EntryKey, entry: Entry, mine: (l: Layer) => boolean) => {
      settle(key, entry, mine);
      apply(key, Cue.Ask({ asker: Option.none(), refetch: true }));
    },
    removed: (key: EntryKey, entry: Entry, mine: (l: Layer) => boolean) =>
      put(key, { ...entry, layers: entry.layers.filter((l) => !mine(l)) }),
  } as const;

  /**
   * A commit's Attempt ended: a success marks its updates settled, kept until a read asked after it
   * lands; a failure, a NotSent, or a superseded or disposed ending removes them with no refetch;
   * an unknown, an interrupted call's included, keeps them, settled the same way, and asks each Idle entry again once, so
   * the read that lands confirms or drops the look.
   */
  const attemptEnded = (attempt: AttemptId, channel: Channel, reason: string) => {
    const mine = (l: Layer) => l.attempt === attempt;
    const move = ENDED[movedBy(channel, reason)];

    for (const [key, entry] of tx.world().entries)
      if (entry.layers.some(mine)) move(key, entry, mine);
  };

  // One entry's success writes, judged once against the entry as the batch found it: Written with
  // the updates applied in order to the confirmed data, or Invalidate when data landed after the
  // commit started or there is none to update; a first write that gives the data itself lands on
  // an entry with no data at all.
  const judged = (entry: Entry, ws: ReadonlyArray<ReadWrite>, started: Option.Option<number>) => {
    const confirmed = Option.filter(entry.data, (d) =>
      Option.exists(d.asked, (asked) => Option.exists(started, (s) => asked <= s)),
    );

    const empty = ws[0]?.replaces === true && Option.isNone(entry.data);

    // FLOW_STATE_ALLOW_UNKNOWN: a read's value is the lookup's own.
    const updated = (base: unknown) =>
      Cue.Written({ value: ws.reduce((value, w) => applied(w.update, value), base) });

    return Option.match(confirmed, {
      onNone: () => (empty ? updated(undefined) : Cue.Invalidate()),
      onSome: (d) => updated(d.value),
    });
  };

  // A batch's writes by the entry each names, in order; a `set()` on an uncached key names the
  // entry it creates, while an `update()` on an absent entry applies nothing.
  const byEntry = (writes: ReadonlyArray<ReadWrite>, actor: ActorId) => {
    const named = new Map<EntryKey, { at: { key: EntryKey; entry: Entry }; ws: ReadWrite[] }>();

    for (const w of writes) {
      const current = named.get(
        entryKeyOf(
          w.contract,
          Result.getOrElse(w.keyText, () => ""),
        ),
      );

      const at = current !== undefined ? Option.some(current.at) : ensuredEntryOf(w, actor);

      if (Option.isSome(at))
        named.set(at.value.key, {
          at: at.value,
          ws: [...(named.get(at.value.key)?.ws ?? []), w],
        });
    }

    return [...named.values()];
  };

  // Whether the read an entry belongs to accepts the value written to it.
  const accepted = (entry: Entry, cue: Cue) =>
    !Cue.$is("Written")(cue) ||
    Option.match(
      Option.flatMap(
        Option.fromUndefinedOr(
          tx.machines.get(entry.read.machine)?.operations.get(entry.read.operation),
        ),
        (op) => (Operation.$is("Read")(op) ? op.accepts : Option.none()),
      ),
      {
        onNone: () => true,
        onSome: (accepts) =>
          Result.getOrElse(
            Result.try(() => accepts.run(cue.value)),
            () => false,
          ),
      },
    );

  // The batch a `writes` gives, or the code that refuses it whole: no list or a throw is
  // InvalidUpdate, a change whose key has no valid form InvalidKey.
  // FLOW_STATE_ALLOW_UNKNOWN: a success's value is the contract's own, typed at `writes`.
  const batchOf = (operation: Operation, head: Head, value: unknown) =>
    Option.map(
      Operation.$is("Write")(operation) ? operation.writes : Option.none(),
      // RETURN_TYPE: both refusal codes and the batch in one Result, whichever branch returns.
      (slot): Result.Result<ReadonlyArray<ReadWrite>, Refusal> => {
        const writes = Result.getOrElse(
          Result.try(() => slot.run({ value, input: head.input })),
          () => undefined,
        );

        if (!isReadWrites(writes)) return Result.fail(Option.none());

        return Option.match(firstInvalidKey(writes), {
          onNone: () => Result.succeed(writes),
          onSome: (at) => Result.fail(Option.some(at)),
        });
      },
    );

  /**
   * A write's Attempt succeeded: its operation's success writes, from the answer and the input, are
   * applied before its ending is heard, as one batch: every target is checked before any applies,
   * and each entry is judged once. A batch with a target whose key has no valid form
   * (`InvalidKey`), a value its read's Schema refuses, or a `writes` that throws or returns
   * something else (`InvalidUpdate`), applies nothing and is reported once; the commit still
   * succeeds. An empty list applies nothing and reports nothing.
   */
  // FLOW_STATE_ALLOW_UNKNOWN: a success's value is the contract's own, typed at `writes`.
  const succeeded = (actor: ActorId, operation: Operation, head: Head, value: unknown) => {
    const refuse = (refusal: Refusal) =>
      tx.act(
        Option.match(refusal, {
          onNone: () =>
            Act.InvalidUpdate({ actor, store: Option.none(), operation: operation.name }),
          onSome: (at) =>
            Act.InvalidKey({ actor, store: Option.none(), operation: operation.name, ...at }),
        }),
      );

    Option.map(batchOf(operation, head, value), (batch) =>
      Result.match(batch, {
        onFailure: refuse,
        onSuccess: (writes) => {
          const judgedAll = byEntry(writes, actor).map(({ at, ws }) => ({
            at,
            cue: judged(at.entry, ws, head.started),
          }));

          if (!judgedAll.every(({ at, cue }) => accepted(at.entry, cue)))
            return refuse(Option.none());

          for (const { at, cue } of judgedAll) {
            if (!tx.world().entries.has(at.key)) {
              put(at.key, at.entry);
              touch(at.key);
            }

            apply(at.key, cue);
          }
        },
      }),
    );
  };

  /**
   * The entity store marked an entry stale and asks nothing (`ResponseKindTable`): an idle entry
   * is stale from now; one with a request running keeps it.
   */
  const markStale = (key: EntryKey) =>
    Option.map(
      Option.filter(Option.fromUndefinedOr(tx.world().entries.get(key)), (entry) =>
        Request.$is("Idle")(entry.request),
      ),
      (entry) => put(key, { ...entry, staleAt: tx.mintPosition() }),
    );

  return { layer, attemptEnded, succeeded, markStale };
};

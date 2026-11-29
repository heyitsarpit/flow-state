import { Deferred, Effect, Exit, Option, Random, Result } from "effect";
import type { StorageReason } from "../../core/catalog.ts";
import { BatchFacts, type Purpose } from "../host.ts";
import { emptyScope, makeScope, type ScopeSaved } from "../platform/memory.ts";
import { type Store, StorageFailure, type StoreWrite } from "../store.ts";
import { mutated, type MutationKind } from "./mutations.ts";
import { invalidCommand, scriptFault, type StorageWord, type TabOpen } from "./steps.ts";

/**
 * One write batch the run's store received.
 *
 * **Details**
 *
 * `keys` names every key the batch writes, `removes` those among them it deletes. `status`: `held`
 * waits for `Fake.storage.release()` or its open's death; `landed` is in the store; `refused`
 * failed `StorageFailure` with its `reason`; `aborted` ended with its open's death under the fate
 * `abort`, so it never landed. `step` is the index of the step that issued it; `answered` is the
 * index of the step whose end first saw it landed, refused or aborted, and `None` while it is held
 * or when its open died first, so its page never heard it. A landed batch's `landing` is its place
 * in the order the store applied batches, a death's fate included.
 */
export type Batch = {
  readonly tab: TabOpen;
  readonly purpose: Purpose;
  readonly keys: ReadonlyArray<string>;
  readonly removes: ReadonlyArray<string>;
  readonly acknowledges: ReadonlyArray<string>;
  readonly step: number;
  readonly answered: Option.Option<number>;
} & (
  | { readonly status: "held" | "aborted" }
  | { readonly status: "landed"; readonly landing: number }
  | { readonly status: "refused"; readonly reason: StorageReason }
);

/**
 * One load an open asked of the run's store: its tab, the step it was asked in, and whether it
 * still waits behind a held batch, loaded, or was refused.
 */
export type Load = {
  readonly tab: TabOpen;
  readonly step: number;
  readonly status: "waiting" | "loaded" | "refused";
};

// A landed batch's undo: each key it wrote with the text it replaced, none where it added one.
type Undo = ReadonlyArray<readonly [string, Option.Option<string>]>;

// Why a held batch waits: a hold word, an earlier held batch, or its open's death.
type HeldBy = "word" | "order" | "death";

type Out = {
  readonly batch: Batch;
  readonly writes: ReadonlyArray<StoreWrite>;
  readonly undo: Undo;
  readonly by: HeldBy;
  // The refusal an armed word gives the batch when its turn comes.
  readonly refuse: Option.Option<StorageReason>;
};

type Waiting = {
  readonly index: number;
  readonly go: Deferred.Deferred<void>;
};

type Armed =
  | { readonly word: "hold"; readonly step: number }
  | { readonly word: "refuse"; readonly reason: StorageReason; readonly step: number };

/**
 * One clear of the store's records, a forget: its tab, the step it was asked in, and the step its
 * answer was heard, done.
 */
export type Clear = {
  readonly tab: TabOpen;
  readonly step: number;
  readonly answered: Option.Option<number>;
};

/**
 * The store between two steps, as `save` copies it: its records with their claim, each open's
 * connection, the storage words still armed, the refused loads still waiting, every load and every
 * batch it received with its writes, and every clear that emptied it.
 */
export type StoreSaved = {
  readonly scope: ScopeSaved;
  readonly next: ReadonlyArray<Armed>;
  readonly refusing: ReadonlyArray<{ readonly step: number }>;
  readonly loads: ReadonlyArray<Load>;
  readonly batches: ReadonlyArray<Out>;
  readonly foreign: ReadonlySet<string>;
  readonly clears: ReadonlyArray<Clear>;
};

/**
 * The store before anything is written: no records, connections, words, loads or batches.
 */
export const noStore: StoreSaved = {
  scope: emptyScope,
  next: [],
  refusing: [],
  loads: [],
  batches: [],
  foreign: new Set(),
  clears: [],
};

const keyOf = (tab: TabOpen) => `${tab.name}:${String(tab.open)}`;

// Batches and loads are replaced, never changed, and a fork's reload ends every held batch of the
// saved open before its waiter could be completed; so only the collections and each connection
// are copied.
const storeOf = (saved: StoreSaved) => ({
  scope: makeScope(saved.scope),
  next: [...saved.next],
  refusing: [...saved.refusing],
  loads: [...saved.loads],
  batches: [...saved.batches],
  clears: [...saved.clears],
});

/**
 * The run's durable store of the app's one scope: its records and claim, each open's connection,
 * the batches and loads it received, and the storage words. `issued` hears each batch's index as
 * it is issued; `step` is the index of the step running; a `seed` shuffles the order each open loads
 * the records in; `from` is where it starts.
 *
 * **Details**
 *
 * A held batch holds the store: a load asked while any batch is held waits until none is. A batch
 * issued by a dying open is held for its death, whose fate lands or aborts it, unanswered. A
 * connection's write and clear are refused `fenced` once a later open loaded, and `closed` once a
 * close or wipe closed it; a batch already held still takes its own answer.
 */
export const makeStore = (
  issued: (index: number) => void,
  step: () => number,
  seed: Option.Option<number>,
  from: StoreSaved = noStore,
) => {
  const { scope: records, next, refusing, loads, batches, clears } = storeOf(from);
  const waiting: Array<Waiting> = [];
  // The keys the world wrote last, by a put or a mutation, not a batch.
  const foreign = new Set(from.foreign);
  const dying = new Set<string>();
  let landings = batches.filter((b) => b.batch.status === "landed").length;

  const held = () => batches.some((b) => b.batch.status === "held");

  // A load waits while any batch is held, and goes once none is.
  const wake = () => {
    if (held()) return;

    for (const w of waiting.splice(0)) Deferred.doneUnsafe(w.go, Exit.void);
  };

  // The answer each held batch's issuing fiber waits on, while it is held. A death's fate tells
  // no one, so its open's fiber, and all that fiber holds, goes with the waiter.
  const waiters = new Map<Out, Deferred.Deferred<void, StorageFailure>>();

  // An answered batch keeps no writes and no waiter: its writes are applied or dropped, its
  // waiter is returned to be told, and a run keeps every batch.
  const answeredAs = (out: Out, batch: Batch, undo: Undo = out.undo) => {
    const waiter = Option.fromUndefinedOr(waiters.get(out));
    waiters.delete(out);
    batches[batches.indexOf(out)] = { ...out, batch, undo, writes: [] };
    wake();

    return waiter;
  };

  const land = (out: Out, answered: Option.Option<number>) => {
    const undo = out.writes.map((w) => [w.key, records.get(w.key)] as const);

    records.apply(out.writes);

    for (const w of out.writes) foreign.delete(w.key);
    landings += 1;

    return answeredAs(
      out,
      { ...out.batch, status: "landed", landing: landings - 1, answered },
      undo,
    );
  };

  const tell = (
    waiter: Option.Option<Deferred.Deferred<void, StorageFailure>>,
    exit: Exit.Exit<void, StorageFailure>,
  ) => {
    if (Option.isSome(waiter)) Deferred.doneUnsafe(waiter.value, exit);
  };

  // Why a batch issued now is held, if it is: a hold word, its open's death, or a held batch
  // before it, since batches land in issue order.
  const heldBy = (worded: boolean, tab: TabOpen) => {
    if (worded) return Option.some<HeldBy>("word");

    if (dying.has(keyOf(tab))) return Option.some<HeldBy>("death");

    return held() ? Option.some<HeldBy>("order") : Option.none<HeldBy>();
  };

  const oldestHeld = () =>
    batches.find((b) => b.batch.status === "held") ??
    invalidCommand("NothingHeld", "nothing held at the store");

  const setLoad = (index: number, status: Load["status"]) => {
    const at = loads[index];

    if (at !== undefined) loads[index] = { ...at, status };
  };

  const read = (tab: TabOpen, index: number) =>
    Effect.suspend(() =>
      Result.match(records.claim(keyOf(tab)), {
        onFailure: (reason) => {
          setLoad(index, "refused");

          return Effect.fail(new StorageFailure({ reason }));
        },
        onSuccess: (loaded) => {
          setLoad(index, "loaded");

          return Option.match(seed, {
            onNone: () => Effect.succeed(loaded),
            onSome: (given) =>
              Effect.suspend(() => Random.shuffle([...loaded])).pipe(
                Effect.map((entries) => new Map(entries)),
                Random.withSeed(`${given}:${keyOf(tab)}`),
              ),
          });
        },
      }),
    );

  // RETURN_TYPE: the Store a tab's open writes to.
  const at = (tab: TabOpen, alive: () => boolean): Store["Service"] => {
    const refused = (
      reason: StorageReason,
      writes: ReadonlyArray<StoreWrite>,
      base: Omit<Batch, "status" | "reason" | "answered">,
    ) => {
      issued(
        batches.push({
          batch: { ...base, status: "refused", reason, answered: Option.some(base.step) },
          writes,
          undo: [],
          by: "word",
          refuse: Option.none(),
        }) - 1,
      );

      return Effect.fail(new StorageFailure({ reason }));
    };

    return {
      load: Effect.suspend(() => {
        const index = loads.push({ tab, step: step(), status: "waiting" }) - 1;

        if (refusing.shift() !== undefined) {
          setLoad(index, "refused");

          return Effect.fail(new StorageFailure({ reason: "failed" }));
        }

        if (!held()) return read(tab, index);
        const go = Deferred.makeUnsafe<void>();
        waiting.push({ index, go });

        return Deferred.await(go).pipe(Effect.andThen(read(tab, index)));
      }),
      write: (writes) =>
        Effect.flatMap(Effect.service(BatchFacts), ({ purpose, acknowledges }) => {
          // A dead open's fibers never run again, so this is unreachable; it writes nothing.
          if (!alive()) return Effect.never;

          const base = {
            tab,
            purpose,
            keys: writes.map((w) => w.key),
            removes: writes.flatMap((w) => (Option.isNone(w.value) ? [w.key] : [])),
            acknowledges,
            step: step(),
          };

          const armed = next.shift();
          const answer = Deferred.makeUnsafe<void, StorageFailure>();
          const by = heldBy(armed?.word === "hold", tab);

          // A refusal the batch will meet when its turn comes: an armed refuse word.
          const refuse = Option.fromUndefinedOr(
            armed?.word === "refuse" ? armed.reason : undefined,
          );

          const out: Out = {
            batch: { ...base, status: "held", answered: Option.none() },
            writes,
            undo: [],
            by: Option.getOrElse(by, () => "order" as const),
            refuse,
          };

          // Its turn is now: the connection's refusal, then the armed one, else it lands.
          if (Option.isNone(by)) {
            const refusal = Option.orElse(records.refusal(keyOf(tab)), () => refuse);

            if (Option.isSome(refusal)) return refused(refusal.value, writes, base);
          }

          if (Option.isSome(by)) {
            waiters.set(out, answer);
            issued(batches.push(out) - 1);

            return Deferred.await(answer);
          }

          issued(batches.push(out) - 1);
          land(out, Option.some(base.step));

          return Effect.void;
        }),
      clear: Effect.suspend(() =>
        Option.match(records.refusal(keyOf(tab)), {
          onSome: (reason) => Effect.fail(new StorageFailure({ reason })),
          onNone: () =>
            Effect.sync(() => {
              records.clear();
              clears.push({ tab, step: step(), answered: Option.some(step()) });
            }),
        }),
      ),
    };
  };

  return {
    // RETURN_TYPE: the exported StoreSaved contract a fork starts from.
    save: (): StoreSaved => ({
      scope: records.save(),
      next: [...next],
      refusing: [...refusing],
      loads: [...loads],
      batches: [...batches],
      foreign: new Set(foreign),
      clears: [...clears],
    }),
    data: records.records,
    batches: () => batches.map((b) => b.batch),
    // How many batches the store holds, read without copying them.
    batchCount: () => batches.length,
    clears: () => [...clears],
    loads: () => [...loads],
    at,
    put: (key: string, text: string) => {
      records.put(key, text);
      foreign.add(key);
    },
    foreign: () => new Set(foreign),
    mutate: (kind: MutationKind) => {
      const changed = mutated(kind, records.records());

      if (Option.isNone(changed)) scriptFault(`mutate ${kind} found no record to change`);

      for (const [key, text] of Option.getOrElse(
        changed,
        () => new Map<string, Option.Option<string>>(),
      ))
        Option.match(text, {
          onNone: () => records.remove(key),
          onSome: (t) => {
            records.put(key, t);
            foreign.add(key);
          },
        });
    },
    word: (word: StorageWord, reason: StorageReason) => {
      if (word === "refuseLoad") return void refusing.push({ step: step() });

      if (word === "hold") return void next.push({ word, step: step() });

      if (word === "refuse") return void next.push({ word, reason, step: step() });

      if (word === "close") return records.closeAll();

      if (word === "wipe") {
        records.clear();

        return records.closeAll();
      }

      const out = oldestHeld();

      if (word === "refuseHeld")
        tell(
          answeredAs(out, {
            ...out.batch,
            status: "refused",
            reason: "aborted",
            answered: Option.some(step()),
          }),
          Exit.fail(new StorageFailure({ reason: "aborted" })),
        );
      else tell(land(out, Option.some(step())), Exit.void);

      // The batches held only behind it take their turn in order, up to the next one a word or a
      // death holds: each is refused as its connection or armed word says, else it lands.
      for (const behind of batches.filter((b) => b.batch.status === "held")) {
        if (behind.by !== "order") break;

        const refusal = Option.orElse(
          records.refusal(keyOf(behind.batch.tab)),
          () => behind.refuse,
        );

        if (Option.isSome(refusal))
          tell(
            answeredAs(behind, {
              ...behind.batch,
              status: "refused",
              reason: refusal.value,
              answered: Option.some(step()),
            }),
            Exit.fail(new StorageFailure({ reason: refusal.value })),
          );
        else tell(land(behind, Option.some(step())), Exit.void);
      }
    },
    // An open begins to die: every batch it issues from now is held for its fate.
    dying: (tab: TabOpen) => void dying.add(keyOf(tab)),
    // The fate word of a dead open: every batch of it still held, in issue order, lands or aborts,
    // unanswered; its connection closes.
    fate: (tab: TabOpen, inflight: "abort" | "land") => {
      dying.delete(keyOf(tab));

      for (const out of batches.filter(
        (b) => b.batch.status === "held" && keyOf(b.batch.tab) === keyOf(tab),
      ))
        if (inflight === "land") land(out, Option.none());
        else answeredAs(out, { ...out.batch, status: "aborted", answered: Option.none() });
      records.close(keyOf(tab));
      wake();
    },
    // The open's last `count` landed batches are lost after their acknowledgement: each is undone,
    // newest first, so the store holds what it held before them.
    lostAcked: (tab: TabOpen, count: number) => {
      // Only a batch the page heard landed was acknowledged; one landed by the death was not.
      const landed = batches.filter(
        (b) =>
          b.batch.status === "landed" &&
          Option.isSome(b.batch.answered) &&
          keyOf(b.batch.tab) === keyOf(tab),
      );

      for (const out of landed.slice(Math.max(0, landed.length - count)).toReversed())
        for (const [key, text] of out.undo)
          Option.match(text, {
            onNone: () => records.remove(key),
            onSome: (t) => records.put(key, t),
          });
    },
    // A dead open's batches are past every word that undoes them: their undo goes, so a long run
    // keeps no text it replaced.
    buried: (tab: TabOpen) => {
      for (const [n, out] of batches.entries())
        if (keyOf(out.batch.tab) === keyOf(tab) && out.undo.length > 0)
          batches[n] = { ...out, undo: [] };
    },
    unused: () => [
      ...next.map(({ word }) => `storage ${word} never used`),
      ...refusing.map(() => "storage refuseLoad never used"),
    ],
    unusedAt: () => [...next.map((p) => p.step), ...refusing.map((p) => p.step)],
    inflight: () =>
      batches.flatMap((b) => (b.batch.status === "held" ? [b.batch.acknowledges] : [])),
  };
};

import { Array as Arr, Match, Option, Predicate, Result } from "effect";
import type { Values } from "./compiled.ts";
import { evalWhere } from "./entity-eval.ts";
import type { EntityJudge } from "./entity-judge.ts";
import type { DomainListen, EntityMeta } from "./entity-meta.ts";
import { Instruction as Instr } from "./entity-meta.ts";
import { type EntityKey, entityKeyOf } from "./entity-record.ts";
import { STORE, type Source, type StoreContext } from "./entity-store-context.ts";
import { schemaEquivalent } from "./entity-version.ts";
import { recordView } from "./entity-view.ts";
import type { EntryKey } from "./entry-view.ts";
import { Act } from "./evidence-of.ts";
import type { AttemptId, Head } from "./world.ts";

/**
 * The owner of `World.entityStore.unechoed` (`UnechoedWrite`) and of a domain listen's frames and
 * gaps against the store (`ListenTable`): a frame is judged in the step it lands, a frame that
 * differs from a sent write not yet echoed is doubted and asks one read, and a gap doubts the
 * records it covers.
 */
export const makeEntityListen = (
  ctx: StoreContext,
  judge: EntityJudge,
  invalidate: (entry: EntryKey) => void,
) => {
  const { tx, state, set, metaOf, disposing, answersHolding, readerOf, valuesOf, carrierOf, ask } =
    ctx;

  const { install, tombstone, unconfirm } = judge;

  const putUnechoed = (ek: EntityKey, attempts: Option.Option<ReadonlyArray<AttemptId>>) => {
    const all = new Map(state().unechoed);

    Option.match(attempts, { onNone: () => all.delete(ek), onSome: (a) => all.set(ek, a) });
    set({ ...state(), unechoed: all });
  };

  // A sent head's unversioned records wait for their echo.
  const sent = (head: Head) => {
    for (const claim of head.claims) {
      if (!Option.exists(metaOf(claim.entity), (m) => Option.isNone(m.version))) continue;

      const ek = entityKeyOf(claim.entity, claim.keyText);
      const out = state().unechoed.get(ek) ?? [];

      if (!out.includes(head.id)) putUnechoed(ek, Option.some([...out, head.id]));
    }
  };

  // A head's ending drops it from its records' unechoed Attempts; a settled one, whose answer is
  // the server's word, clears an entry left with none.
  const unsent = (head: Head, settled: boolean) => {
    for (const claim of head.claims) {
      const ek = entityKeyOf(claim.entity, claim.keyText);
      const out = state().unechoed.get(ek);

      if (out === undefined || !out.includes(head.id)) continue;

      const rest = out.filter((a) => a !== head.id);

      putUnechoed(ek, rest.length === 0 && settled ? Option.none() : Option.some(rest));
    }
  };

  // One confirming read of a doubted record through its carrier, unless one is already out.
  const confirmRead = (ek: EntityKey) => {
    if (disposing() || [...state().calls.values()].some((c) => c.records.includes(ek))) return;

    Option.map(carrierOf(ek), ({ contract, input }) =>
      ask(contract, input, [ek], Option.none(), true),
    );
  };

  // A record placed with no write left unechoed on it is no longer doubted.
  const clearEchoed = (ek: EntityKey) => {
    if (state().unechoed.get(ek)?.length === 0) putUnechoed(ek, Option.none());
  };

  /**
   * A frame on a record a sent write has not been echoed on: equal to what the write predicts on
   * every field it claims, it is the echo and applies; differing, it is doubted, not applied, and
   * one confirming read is asked. Returns whether the frame applies.
   */
  const echoed = (meta: EntityMeta, ek: EntityKey, record: Values) => {
    const out = state().unechoed.get(ek);

    if (out === undefined || out.length === 0) return true;

    const view = recordView(tx.world(), tx.machines, meta.id, record, Option.none());

    const waiting = new Set(out);

    const claimed = new Set(
      [...tx.world().lanes.values()].flatMap((lane) =>
        waiting.has(lane.head.id)
          ? lane.head.claims.flatMap((c) =>
              entityKeyOf(c.entity, c.keyText) === ek ? c.fields : [],
            )
          : [],
      ),
    );

    const shown =
      view === undefined || Predicate.hasProperty(view, "_tag")
        ? Option.none()
        : Option.some(new Map(Object.entries(view)));

    const echo = Option.exists(shown, (fields) =>
      [...claimed].every(
        (f) => !Object.hasOwn(record, f) || schemaEquivalent(record[f], fields.get(f)),
      ),
    );

    if (echo) putUnechoed(ek, Option.none());
    else confirmRead(ek);

    return echo;
  };

  /**
   * A domain listen's batch, the frames one stream item maps to, in the step it lands, positioned
   * there: each delta, row or delete judged as any answer. A mapper that throws, or a frame the
   * listen cannot carry (an entity it does not list, or a patch), drops the whole batch before any
   * frame applies; a delta of a versioned entity without its version is dropped alone.
   */
  // FLOW_STATE_ALLOW_UNKNOWN: a stream item is the contract's own, mapped by the listen.
  const listenFrame = (listen: DomainListen, _input: Values, item: unknown) => {
    const invalid = () =>
      tx.act(
        Act.InvalidUpdate({
          actor: { machine: STORE, name: listen.domain },
          store: Option.some(`${listen.domain}:${listen.entry}`),
          operation: listen.entry,
        }),
      );

    const frames = Result.flatMap(
      Result.try(() => Arr.ensure(listen.map.run(item))),
      (instructions) =>
        Result.all(
          instructions.map((instruction) => {
            const meta = listen.entities.find((e) => e.id === instruction.entity);

            return meta === undefined || Instr.$is("Patch")(instruction)
              ? Result.fail(instruction)
              : Result.succeed({ instruction, meta });
          }),
        ),
    );

    if (Result.isFailure(frames)) {
      invalid();
      tx.act(Act.Defect());

      return;
    }

    const source: Source = {
      position: tx.mintPosition(),
      kind: "frame",
      repair: false,
      answer: Option.none(),
    };

    for (const { instruction, meta } of frames.success)
      Match.valueTags(instruction, {
        Delta: ({ key, fields }) => {
          const missing = Option.exists(meta.version, (v) => fields[v] === undefined);

          if (missing) {
            tx.act(
              Act.VersionRequiredOnDelta({
                entity: meta.id,
                key: Option.getOrElse(meta.keyText.run(key), () => ""),
              }),
            );
            invalid();

            return;
          }

          applyFrame(meta, { ...key, ...fields }, source);
        },
        Row: ({ record }) => applyFrame(meta, withOmitted(meta, record), source),
        Delete: ({ key, version }) => tombstone(meta, key, version, source),
      });
  };

  // A frame's record, unless it is doubted against a sent write not yet echoed.
  const applyFrame = (meta: EntityMeta, record: Values, source: Source) =>
    Option.map(meta.keyText.run(record), (text) => {
      if (echoed(meta, entityKeyOf(meta.id, text), record)) install(meta, [record], source);
    });

  // A whole row confirms its omitted optional fields absent: each is installed as undefined.
  const withOmitted = (meta: EntityMeta, row: Values) => ({
    ...Object.fromEntries(
      [...meta.optional].filter((f) => !Object.hasOwn(row, f)).map((f) => [f, undefined]),
    ),
    ...row,
  });

  // Whether a listen covers a record: its entity is listened and its filter does not rule it out.
  const covers = (listen: DomainListen, input: Values, entity: string, record: Values) =>
    listen.entities.some((e) => e.id === entity) &&
    Option.match(listen.covers, {
      onNone: () => true,
      onSome: (where) => evalWhere(where, readerOf(Option.some(record)), input) !== "No",
    });

  /**
   * A domain listen's gap: an Unproven, Lost or Reset gap marks the covered records' non-key
   * fields unconfirmed until a read asked after it lands; End and Release mark nothing. Every gap
   * invalidates the answers that hold a covered record: one with subscribers asks again, the rest
   * are stale.
   */
  const listenGap = (
    listen: DomainListen,
    input: Values,
    kind: "Unproven" | "Lost" | "Reset" | "End" | "Release",
  ) => {
    const MARKS = { Unproven: true, Lost: true, Reset: true, End: false, Release: false } as const;
    const at = tx.mintPosition();

    if (MARKS[kind])
      for (const [ek, record] of state().records)
        if (
          Option.exists(valuesOf(Option.some(record)), (values) =>
            covers(listen, input, record.entity, values),
          )
        )
          unconfirm(ek, at);

    for (const key of answersHolding((_, read, r) => covers(listen, input, read.entity.id, r)))
      invalidate(key);
  };

  return { sent, unsent, confirmRead, clearEchoed, listenFrame, listenGap };
};

/**
 * The listen frames' and unechoed writes' functions on one step.
 */
export type EntityListen = ReturnType<typeof makeEntityListen>;

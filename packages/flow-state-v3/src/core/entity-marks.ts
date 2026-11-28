import { Option } from "effect";
import { RuntimeDefaults } from "./defaults.ts";
import type { EntityJudge } from "./entity-judge.ts";
import type { EntityListen } from "./entity-listen.ts";
import type { DomainWrite } from "./entity-meta.ts";
import type { EntityQueues } from "./entity-queues.ts";
import {
  EntityMark,
  type EntityKey,
  entityKeyOf,
  ForcedRepair,
  type StoreCall,
} from "./entity-record.ts";
import type { StoreContext } from "./entity-store-context.ts";
import { compareEntityVersion } from "./entity-version.ts";
import { domainWriteOf } from "./entity-view.ts";
import { Act } from "./evidence-of.ts";
import type { ActorId, Head, LaneId } from "./world.ts";

/**
 * The owner of `World.entityStore.marks` (`MarkTable`) and `forced` (`ForcedRepairTable`): an
 * unknown's records are marked held and one forced repair is asked per record; a give-up, a read,
 * a success or a proof moves the mark; the forced repair asks again, goes overdue, or settles.
 */
export const makeEntityMarks = (
  ctx: StoreContext,
  judge: EntityJudge,
  listen: EntityListen,
  queues: EntityQueues,
) => {
  const { tx, state, set, metaOf, disposing, baseVersionOf, carrierOf, ask } = ctx;
  const { dropFields } = judge;
  const { confirmRead, clearEchoed } = listen;
  const { unkeep, releaseHeldFront } = queues;

  const putMarks = (ek: EntityKey, marks: ReadonlyArray<EntityMark>) => {
    const all = new Map(state().marks);

    if (marks.length === 0) all.delete(ek);
    else all.set(ek, marks);

    set({ ...state(), marks: all });
  };

  const marksOf = (ek: EntityKey) => state().marks.get(ek) ?? [];

  // An unknown kept its head: a Held mark per record it claims, its prediction still shown.
  const held = (
    lane: LaneId,
    actor: ActorId,
    operation: string,
    head: Head,
    predicting: boolean,
  ) => {
    const op = tx.machines.get(actor.machine)?.operations.get(operation);
    const write = op === undefined ? Option.none<DomainWrite>() : domainWriteOf(op);

    for (const claim of head.claims) {
      const ek = entityKeyOf(claim.entity, claim.keyText);
      const marks = marksOf(ek).filter((m) => m.attempt !== head.id);

      putMarks(ek, [
        ...marks,
        EntityMark.Held({
          attempt: head.id,
          lane,
          actor,
          operation,
          fields: claim.fields,
          basedOn: claim.basedOn,
          guarded: Option.exists(write, (w) => w.guarded),
          contract: op?.contract ?? operation,
          removal: claim.kind === "Delete",
          predicting,
          givenUpAt: Option.none(),
        }),
      ]);

      // While its forced repair runs, the unknown holds the record's queue: the wait is named.
      if (predicting)
        tx.act(Act.RecordHeld({ entity: claim.entity, key: claim.keyText, attempt: head.id }));
    }
  };

  // A held Attempt let go (released, ignored, a cancel's end, forgotten): its mark is given up,
  // never deleted.
  const giveUp = (head: Head) => {
    for (const claim of head.claims) {
      const ek = entityKeyOf(claim.entity, claim.keyText);

      const asking = Option.exists(
        Option.fromUndefinedOr(state().forced.get(ek)),
        ForcedRepair.$is("Asking"),
      );

      const marked = marksOf(ek).some(
        (m) => EntityMark.$is("Held")(m) && m.attempt === head.id && Option.isNone(m.givenUpAt),
      );

      putMarks(
        ek,
        marksOf(ek).map((m) =>
          EntityMark.$is("Held")(m) && m.attempt === head.id && Option.isNone(m.givenUpAt)
            ? { ...m, givenUpAt: Option.some(tx.mintPosition()) }
            : m,
        ),
      );

      // A given-up mark asks one read; a running forced repair serves as it.
      if (marked && !asking) confirmRead(ek);
    }
  };

  // A quiet mark ends on a guarded proof: a version strictly past its base on its record, or a
  // later success of its contract on the same record.
  const prove = (ek: EntityKey, success: Option.Option<string>) => {
    const record = state().records.get(ek);

    const version = Option.flatMap(
      Option.flatMap(Option.fromUndefinedOr(record), (r) => metaOf(r.entity)),
      (meta) => baseVersionOf(meta, ek),
    );

    const proved = (m: EntityMark) =>
      EntityMark.$is("Quiet")(m) &&
      m.guarded &&
      (Option.contains(success, m.contract) ||
        (Option.isSome(m.basedOn) &&
          Option.exists(
            version,
            (v) => compareEntityVersion(v, m.basedOn.pipe(Option.getOrUndefined)) === "Greater",
          )));

    if (marksOf(ek).some(proved))
      putMarks(
        ek,
        marksOf(ek).filter((m) => !proved(m)),
      );
  };

  // Its own Attempt's success ends a held mark.
  const clearMark = (head: Head) => {
    for (const claim of head.claims) {
      const ek = entityKeyOf(claim.entity, claim.keyText);

      putMarks(
        ek,
        marksOf(ek).filter((m) => !(EntityMark.$is("Held")(m) && m.attempt === head.id)),
      );
    }
  };

  const putForced = (ek: EntityKey, forced: Option.Option<ForcedRepair>) => {
    const all = new Map(state().forced);

    Option.match(forced, { onNone: () => all.delete(ek), onSome: (f) => all.set(ek, f) });
    set({ ...state(), forced: all });
  };

  // One ask of a record's forced repair through its carrier; with no carrier it settles at once.
  const askForced = (ek: EntityKey, asks: number) => {
    if (disposing()) return;

    Option.match(carrierOf(ek), {
      onNone: () => settleForced(ek, true),
      onSome: ({ contract, input }) =>
        Option.map(ask(contract, input, [ek], Option.none(), true), (askedAt) =>
          putForced(ek, Option.some(ForcedRepair.Asking({ asks, askedAt }))),
        ),
    });
  };

  /**
   * A record's forced repair asked (`ForcedRepairTable`): one prioritized lookup; news joins a
   * running ask; an overdue one asks again. None while the Runtime disposes.
   */
  const requestForced = (ek: EntityKey) => {
    const was = state().forced.get(ek);

    if (disposing() || (was !== undefined && ForcedRepair.$is("Asking")(was))) return;

    askForced(ek, 1);
  };

  /**
   * A record's forced repair settled: its held predictions end, the queue a held head holds at its
   * front is released, and with no carrier the touched fields are dropped so the next reader asks.
   */
  const settleForced = (ek: EntityKey, noCarrier: boolean, quietBy = Number.POSITIVE_INFINITY) => {
    putForced(ek, Option.none());
    unkeep(ek);

    const marks = marksOf(ek);
    const predicting = (m: EntityMark) => EntityMark.$is("Held")(m) && m.predicting;

    const touched = new Set(
      marks.flatMap((m) => (EntityMark.$is("Held")(m) && m.predicting ? m.fields : [])),
    );

    putMarks(
      ek,
      marks.map((m) => (predicting(m) ? { ...m, predicting: false } : m)),
    );

    // The forced repair that ran at a give-up quiets the given-up mark, as a read asked after it.
    if (noCarrier) dropFields(ek, touched);
    else quiet(ek, quietBy);

    releaseHeldFront(ek);
  };

  // Which given-up marks a read asked at `asked` quiets when it settles a forced repair: its own
  // ask quiets every mark given up while it ran; another read only those given up before it.
  const quietByOf = (forced: ForcedRepair, asked: number) =>
    ForcedRepair.$is("Asking")(forced) && forced.askedAt === asked
      ? Number.POSITIVE_INFINITY
      : asked;

  // Records a read asked at `asked` placed: each forced repair asked at or before settles, and each
  // given-up mark asked at or before turns quiet.
  const placed = (eks: ReadonlyArray<EntityKey>, asked: number) => {
    for (const ek of eks) {
      Option.map(
        Option.filter(
          Option.fromUndefinedOr(state().forced.get(ek)),
          (forced) => ForcedRepair.$is("Overdue")(forced) || asked >= forced.askedAt,
        ),
        (forced) => settleForced(ek, false, quietByOf(forced, asked)),
      );

      quiet(ek, asked);
      clearEchoed(ek);
    }
  };

  // A given-up mark whose read, asked at or after the give-up, landed turns quiet.
  const quiet = (ek: EntityKey, asked: number) =>
    putMarks(
      ek,
      marksOf(ek).map((m) =>
        EntityMark.$is("Held")(m) && Option.exists(m.givenUpAt, (s) => asked >= s) ? quieted(m) : m,
      ),
    );

  // A given-up mark made quiet: unconfirmed on the fields it touched, or on the record it deleted.
  const quieted = (m: Extract<EntityMark, { readonly _tag: "Held" }>) =>
    EntityMark.Quiet({
      attempt: m.attempt,
      fields: m.fields,
      basedOn: m.basedOn,
      guarded: m.guarded,
      contract: m.contract,
      removal: m.removal,
    });

  const failedAsk = (asked: StoreCall) => {
    for (const ek of asked.records) {
      const forced = state().forced.get(ek);

      if (forced === undefined || !ForcedRepair.$is("Asking")(forced)) continue;

      if (forced.asks < RuntimeDefaults.forcedRepairMaxAsks) askForced(ek, forced.asks + 1);
      else {
        putForced(ek, Option.some(ForcedRepair.Overdue()));

        Option.map(Option.fromUndefinedOr(state().records.get(ek)), (record) =>
          tx.act(Act.RepairOverdue({ entity: record.entity, key: record.keyText })),
        );
      }
    }
  };

  // An interrupted ask is no failed ask: each record's running forced repair is asked again.
  const askedAgain = (asked: StoreCall) => {
    for (const ek of asked.records) {
      const forced = state().forced.get(ek);

      if (forced !== undefined && ForcedRepair.$is("Asking")(forced)) askForced(ek, forced.asks);
    }
  };

  // A later success carrying every field of a given-up mark makes it quiet.
  const quietCarried = (head: Head, carried: ReadonlyMap<EntityKey, ReadonlySet<string>>) => {
    for (const [ek, has] of carried)
      putMarks(
        ek,
        marksOf(ek).map((m) =>
          EntityMark.$is("Held")(m) &&
          m.attempt !== head.id &&
          Option.isSome(m.givenUpAt) &&
          m.fields.every((f) => has.has(f))
            ? quieted(m)
            : m,
        ),
      );
  };

  return {
    held,
    giveUp,
    prove,
    clearMark,
    requestForced,
    placed,
    failedAsk,
    askedAgain,
    quietCarried,
  };
};

/**
 * The marks' and forced repairs' functions on one step.
 */
export type EntityMarks = ReturnType<typeof makeEntityMarks>;

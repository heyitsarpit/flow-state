import { Equal, Option, Result } from "effect";
import type { Values } from "./compiled.ts";
import { type ContextSteps, OutcomeEdit } from "./context.ts";
import { defect } from "./defect.ts";
import { Change, ENDS, Origin, publishesAlways, refusalOf, Refusing, whyOf } from "./change.ts";
import { Act } from "./evidence-of.ts";
import { attachApplyRangeMeta, captureActorOps, EMPTY_ACTOR_OPS } from "./judge-meta.ts";
import type { LaneSteps } from "./lanes.ts";
import { makeReleases } from "./lane-releases.ts";
import { makeActorWrites } from "./actor-writes.ts";
import type { EntrySteps } from "./entries.ts";
import { Heard, type LedgerSteps } from "./ledger.ts";
import type { Persistence } from "./persist.ts";
import { sameForm } from "./slots.ts";
import { Occasion } from "./schedule-decision.ts";
import type { Due } from "./schedule-plan.ts";
import type { ScheduleSteps } from "./schedules.ts";
import { Alarm } from "./alarms.ts";
import type { Failure, Scheduled } from "./timers.ts";
import { historyAfter } from "./tree.ts";
import { routeOf } from "./trigger.ts";
import { makePlacements } from "./placements.ts";
import type { StreamSteps } from "./streams.ts";
import type { Tx } from "./tx.ts";
import { endedReleases, portsOf, startsOf, stepsShown, turnedInstances } from "./instance-steps.ts";
import { InstanceStep, ROOT } from "./instances.ts";
import { makeMail, sendsOf } from "./apply-mail.ts";
import { shownIn } from "./shown.ts";
import { Scopes, scopesOf } from "./scopes.ts";
import type { ActorId, ActorRecord, Incarnation } from "./world.ts";

/**
 * What the applier needs: the record writes, the owed rows, the lanes, the schedules' decision
 * and restore, the context reads, and the delivery of a turn's sends.
 */
export type ApplierParts = {
  readonly persistence: Persistence;
  readonly ledger: LedgerSteps;
  readonly lanes: LaneSteps;
  readonly entries: EntrySteps;
  readonly streams: StreamSteps;
  readonly schedules: ScheduleSteps;
  readonly restore: (
    incarnation: Incarnation,
    saved: ActorRecord["schedules"],
    instances: ActorRecord["instanceSchedules"],
  ) => Incarnation;
  readonly context: ContextSteps;
  readonly deliver: (
    actor: ActorId,
    event: { readonly tag: string; readonly payload: Values },
    sender: Option.Option<ActorId>,
  ) => void;
};

// Whether a change that publishes only what it changed changed what a snapshot shows.
const differs = (change: Change, before: Incarnation, after: Incarnation) =>
  (Change.$is("Inputs")(change) && change.read.changed) ||
  before.state !== after.state ||
  before.memory !== after.memory ||
  before.instances !== after.instances ||
  before.issues !== after.issues ||
  before.schedules !== after.schedules;

/**
 * The one applier: every change to an actor runs its seven rows in order, each once.
 *
 * **Details**
 *
 * The guard holds a turn's sends to the loop guard, refusing the turn past it; the write writes
 * the incarnation, the only writer of one and the only minter of its activations; the members row
 * runs a turn's lane members; the holders row moves the owed rows; the schedules row decides the
 * schedules and keeps their alarms; the publish row publishes once, by {@link whyOf}; the mail row
 * queues the change's mail. `apply` returns the change it applied, which the guard may have made
 * a refusal.
 */
// A refused turn's refusal: its code and the callback slot that failed.
const refusalIn = (failure: Failure) => ({ code: failure.code, slot: Option.some(failure.slot) });

export const makeApply = (tx: Tx, parts: ApplierParts) => {
  const { persistence, ledger, lanes, schedules, context } = parts;
  const { incarnationOf } = tx;
  const mailed = makeMail(tx, context, parts.deliver, (actor) => context.wave(actor));
  const { decide } = makePlacements(tx, parts.entries, parts.streams);
  const { workBefore, workFor, releaseOwned } = makeReleases(tx, lanes, ledger);

  // An incarnation written, with its record marked when the change touches what it saves.
  const install = (next: Incarnation, save: boolean) => {
    tx.putIncarnation(next);

    if (save) persistence.saveActor(next.actor);

    return next;
  };

  const { outcomesAfter } = context;

  // The guard: a turn whose sends would pass the loop guard is refused whole, naming its chain.
  const guard = (change: Change) =>
    Change.$is("Turn")(change) && sendsOf(change.turn).length > 0
      ? Result.match(tx.countSends(sendsOf(change.turn).length), {
          onSuccess: () => change,
          onFailure: (slot) => refusalOf(change.trigger, { code: "InvalidTurn", slot }),
        })
      : change;

  const { begun, dropped } = makeActorWrites(tx, {
    context,
    persistence,
    entries: parts.entries,
    streams: parts.streams,
    release: (incarnation, instance, operation) =>
      releaseOwned(incarnation, instance, operation, workBefore(incarnation.actor)),
  });

  // The write: the incarnation after the change's own write; none once it has ended.
  const write = (before: Option.Option<Incarnation>, change: Change) =>
    Change.$match(change, {
      Begin: (begin) => {
        const { base, outcomes } = begun(begin);

        return Option.some(install({ ...base, issues: outcomesAfter(base, outcomes) }, true));
      },
      Turn: ({ turn, trigger }) =>
        Option.map(before, (incarnation) => {
          const moved = Option.match(turn.move, {
            onNone: () => ({}),
            onSome: (move) => ({
              state: move.leaf,
              activations: [
                ...incarnation.activations.slice(
                  0,
                  incarnation.activations.length - move.exits.length,
                ),
                ...move.enters.map(() => tx.mintActivation()),
              ],
              history: historyAfter(
                tx.machines.get(incarnation.actor.machine) ?? defect("a turn of no machine"),
                incarnation.history,
                incarnation.state,
                move,
              ),
            }),
          });

          return install(
            {
              ...incarnation,
              ...moved,
              instances: turnedInstances(
                tx.mintActivation,
                incarnation,
                {
                  compiled:
                    tx.machines.get(incarnation.actor.machine) ?? defect("a turn of no machine"),
                  state: "state" in moved ? moved.state : incarnation.state,
                  activations: "activations" in moved ? moved.activations : incarnation.activations,
                },
                turn,
              ),
              memory: tx.env.admit(turn.memory),
              issues: outcomesAfter(
                incarnation,
                Option.toArray(
                  Option.map(routeOf(trigger).source, (source) => OutcomeEdit.Clear({ source })),
                ),
              ),
            },
            true,
          );
        }),
      // An ending's refusal is its row's, which the holders row writes: nothing is stored here.
      Refused: ({ failure, by }) =>
        Option.map(before, (incarnation) => {
          if (Refusing.$is("Ending")(by)) {
            tx.refuse(incarnation.actor, refusalIn(failure), Option.some(by.row));

            return incarnation;
          }

          const issue = tx.refuse(incarnation.actor, { ...refusalIn(failure), source: by.source });
          const others = incarnation.issues.filter((i) => !Equal.equals(i.source, by.source));

          return install({ ...incarnation, issues: [...others, issue] }, false);
        }),
      Unturned: () => before,
      Inputs: ({ read }) =>
        Option.map(before, (incarnation) => {
          if (Option.isSome(read.props))
            tx.act(Act.PropsChanged({ actor: incarnation.actor, props: read.props.value }));

          return install(
            {
              ...incarnation,
              props: Option.getOrElse(read.props, () => incarnation.props),
              context: read.context,
              baselines: Option.getOrElse(read.baselines, () => incarnation.baselines),
              issues: outcomesAfter(incarnation, read.outcomes),
            },
            Option.isSome(read.baselines),
          );
        }),
      Lanes: () => before,
      Settled: () => before,
      Use: () => before,
      Shown: () => before,
      Bookmarks: ({ subject, bookmarks }) =>
        Option.map(before, (incarnation) =>
          install(
            Option.match(subject, {
              onNone: () => ({ ...incarnation, bookmarks }),
              onSome: (at) => ({
                ...incarnation,
                instances: Option.match(Option.fromUndefinedOr(incarnation.instances.get(at)), {
                  onNone: () => incarnation.instances,
                  onSome: (instance) =>
                    new Map(incarnation.instances).set(at, { ...instance, bookmarks }),
                }),
              }),
            }),
            true,
          ),
        ),
      End: ({ how }) => {
        const ending = ENDS[how._tag];

        if (Option.isSome(before) && ending.drops) dropped(before.value, ending);

        return ending.drops ? Option.none<Incarnation>() : before;
      },
    });

  // The members: a turn's lane members, each owned by its part's scope; the turn's record goes before the
  // members' reports, then its lanes flush. The incarnation is read again, since a flush may move
  // it.
  const members = (
    change: Change,
    after: Option.Option<Incarnation>,
    before: Option.Option<Incarnation>,
  ) => {
    if (!Change.$is("Turn")(change)) return after;

    if (Option.isSome(after)) {
      const incarnation = after.value;
      const { turn, trigger } = change;
      const reports = tx.evidenceCount();

      // The turn's instance steps first, so the rows they queue follow its record: an end drops
      // its instance's reads and closes the rows owed to its life, a freeze owes its waiting
      // lookups, a start or thaw queues the rows held for its address.
      for (const step of turn.steps)
        InstanceStep.$match(step, {
          Start: ({ at }) => ledger.thawed(incarnation.actor, at),
          End: ({ at }) => {
            parts.entries.endScope(incarnation, at);
            parts.streams.endScope(incarnation, at);
            ledger.ended(incarnation.actor, at);
          },
          Freeze: ({ at }) => {
            parts.entries.freeze(incarnation, at);
            parts.streams.freezeScope(incarnation, at);
          },
          Thaw: ({ at }) => ledger.thawed(incarnation.actor, at),
        });

      const released = endedReleases(before, turn);
      const earlier = workFor(incarnation.actor, released);
      const recorded = lanes.membersOf(incarnation, turn, routeOf(trigger).own);

      tx.insertAct(
        reports,
        Act.Turned({
          actor: incarnation.actor,
          event: turn.parts[0]?.event.tag ?? "",
          from: Option.getOrElse(
            Option.map(before, (b) => b.state),
            () => incarnation.state,
          ),
          to: incarnation.state,
          parts: turn.parts.map((p) => p.part),
          steps: stepsShown(turn.steps),
          skipped: turn.skipped,
          members: recorded,
        }),
      );

      const compiled = tx.machines.get(incarnation.actor.machine) ?? defect("a turn of no machine");

      for (const ported of portsOf(compiled, incarnation.actor, turn)) tx.act(ported);

      for (const [ended, operation] of released)
        releaseOwned(incarnation, ended, operation, earlier);

      for (const repair of turn.repairs)
        tx.act(
          Act.Repaired({ actor: incarnation.actor, address: repair.address, keys: repair.keys }),
        );

      lanes.flushLanes(incarnation.actor);
    }

    return Option.map(after, (a) => incarnationOf(a.actor) ?? a);
  };

  // The holders: the owed rows a start delivers and an end suspends, and an ending's own row moved
  // by how its turn heard it, before the publish row, so the publication shows the move.
  const holders = (change: Change, actor: Option.Option<ActorId>) =>
    Change.$match(change, {
      Begin: ({ actor: started }) => {
        lanes.adopt(started);
        ledger.start(started);
      },
      Turn: ({ trigger }) => {
        const ending = routeOf(trigger).ending;

        if (Option.isSome(ending))
          ledger.afterTry(ending.value.id, ending.value.actor, Heard.Heard());
      },
      Refused: ({ failure, by }) => {
        if (Refusing.$is("Ending")(by))
          ledger.afterTry(by.row.id, by.row.actor, Heard.Refused({ refusal: refusalIn(failure) }));
      },
      Unturned: ({ row }) => ledger.afterTry(row.id, row.actor, Heard.Heard()),
      Inputs: () => undefined,
      Lanes: () => undefined,
      Settled: () => undefined,
      Use: () => undefined,
      Shown: () => undefined,
      Bookmarks: () => undefined,
      End: ({ how }) => {
        const { rows } = ENDS[how._tag];

        if (rows === "kept") return;

        if (Option.isSome(actor)) ledger.suspend(actor.value, rows === "close");
      },
    });

  // The schedules a change decided, written when they changed.
  const decided = (current: Incarnation, next: Incarnation) =>
    next === current ? current : install(next, true);

  // The schedules: each schedule hears the change's occasion, and the alarms follow the due runs; a returning
  // use also hands back the runs that came due while the actor slept.
  const scheduled = (
    change: Change,
    before: Option.Option<Incarnation>,
    after: Option.Option<Incarnation>,
    scopes: Scopes,
  ) => {
    const overdue: Array<Due> = [];

    const next = Option.map(after, (current) =>
      Change.$match(change, {
        Begin: ({ origin }) =>
          Origin.$match(origin, {
            Fresh: () => {
              // A start's entry arms, read on its first memory: a creation, so a bad delay is
              // refused with an issue and refuses nothing.
              const arms = schedules.entryArms(current);

              return decided(
                current,
                schedules.instancesTurned(
                  schedules.turned(current, current.schedules, {
                    exits: [],
                    arms,
                    disarms: [],
                    fired: Option.none(),
                  }),
                  { steps: startsOf(current), work: [], moves: new Map() },
                  Option.none(),
                  scopes,
                ),
              );
            },
            // A wake decides every schedule silently; when the context differs from what the
            // record last heard, the schedules then hear it as a context change.
            Restored: ({ record }) => {
              const woken = parts.restore(current, record.schedules, record.instanceSchedules);

              const moved = [...current.context].some(
                ([slot, now]) =>
                  !sameForm(Option.fromUndefinedOr(record.seen.get(slot)), Option.some(now)),
              );

              return decided(
                current,
                moved ? schedules.rechecked(woken, Occasion.Context()) : woken,
              );
            },
          }),
        Turn: ({ turn, trigger }) => {
          const firing = routeOf(trigger).firing;
          const root = turn.work.filter((w) => w.scope === ROOT);

          // The root hears the turn only when the turn touched it (Schedules R13).
          const rooted = Scopes.$match(scopes, {
            All: () => true,
            Some: ({ scopes: touched }) => touched.has(ROOT),
          })
            ? schedules.turned(
                current,
                Option.getOrElse(
                  Option.map(before, (b) => b.schedules),
                  () => new Map<string, Scheduled>(),
                ),
                {
                  exits: Option.match(turn.move, { onNone: () => [], onSome: (m) => m.exits }),
                  arms: root.flatMap((w) => w.started),
                  disarms: root.flatMap((w) => w.disarmed),
                  fired: Option.filter(firing, (f) => Option.isNone(f.scope)),
                },
              )
            : current;

          return decided(current, schedules.instancesTurned(rooted, turn, firing, scopes));
        },
        Refused: () => current,
        Unturned: () => current,
        Inputs: ({ read }) =>
          read.changed || Option.exists(before, (b) => b.issues !== current.issues)
            ? decided(current, schedules.rechecked(current, Occasion.Context()))
            : current,
        Lanes: () => decided(current, schedules.rechecked(current, Occasion.Lanes())),
        Settled: ({ firing, refusal }) =>
          decided(current, schedules.firingSettled(current, firing, refusal)),
        Use: ({ returned }) => {
          if (returned) overdue.push(...schedules.wake(current));

          return current;
        },
        Shown: () => current,
        Bookmarks: () => current,
        End: () => current,
      }),
    );

    if (Change.$is("End")(change) && Option.isSome(before))
      tx.clearAlarm(Alarm.Grace({ actor: before.value.actor, incarnation: before.value.id }));

    if (!(Change.$is("Use")(change) && change.returned)) schedules.syncAlarms(before, next, scopes);

    return { after: next, overdue };
  };

  // The publish row: one publication, built here alone, carrying the incarnation, why and the
  // memory it shows: always for a start, a turn, a refusal and an unturned ending; once it differs
  // for the rest; `Finished` for an end.
  const published = (
    change: Change,
    before: Option.Option<Incarnation>,
    after: Option.Option<Incarnation>,
  ) => {
    if (Change.$is("End")(change)) {
      if (Option.isSome(before)) tx.act(Act.Finished({ actor: before.value.actor }));

      return;
    }

    const always = publishesAlways(change);
    const emits = Change.$is("Turn")(change) ? change.turn.parts.flatMap((p) => p.emits) : [];

    if (Option.isSome(after)) {
      const incarnation = after.value;
      // Every written incarnation's shown memory follows its predecessor's, published or not, so
      // an unchanged slot stays one object across publications.
      const shown = shownIn(tx.machines, incarnation, before);
      const why = whyOf(change);

      if (
        Option.isSome(why) &&
        (always || Option.exists(before, (b) => differs(change, b, incarnation)))
      )
        tx.act(
          Act.Published({ actor: incarnation.actor, incarnation, why: why.value, shown, emits }),
        );
    }
  };

  /**
   * Applies one change to its actor, whose live incarnation is `before` (none exactly for a
   * `Begin`), and returns the change applied: a turn past the loop guard is applied as its
   * refusal.
   */
  // RETURN_TYPE: recursive: a refusal the guard found is applied in its place.
  const apply = (before: Option.Option<Incarnation>, given: Change): Change => {
    const change = guard(given);

    if (change !== given) return apply(before, change);

    const scopes = scopesOf(change, before);
    const written = write(before, change);

    const beforeOps =
      Change.$is("Turn")(change) && Option.isSome(before)
        ? captureActorOps(tx.world(), tx.machines, before.value)
        : EMPTY_ACTOR_OPS;

    const evStart = tx.evidenceCount();

    // The placements follow the written state and memory before the turn's members run.
    decide(change, written, scopes);

    const current = members(change, written, before);

    const actor = Option.orElse(
      Option.map(before, (b) => b.actor),
      () => Option.map(current, (c) => c.actor),
    );

    holders(change, actor);

    if (Option.isSome(actor)) tx.scopedBy(actor.value, scopes);

    const { after, overdue } = scheduled(change, before, current, scopes);
    published(change, before, after);

    if (Option.isSome(after)) {
      const evEnd = tx.evidenceCount();

      if (evEnd > evStart) {
        attachApplyRangeMeta(tx, change, before, after.value, beforeOps, evStart, evEnd);
      }
    }

    mailed(change, before, after, overdue);

    return change;
  };

  return apply;
};

/**
 * The one applier.
 */
export type Apply = ReturnType<typeof makeApply>;

import { Option } from "effect";
import { cell, Cue, LaneState, Move, type NotSentWhy } from "./cells.ts";
import { type Operation, operationOf as lookup, type Values } from "./compiled.ts";
import { defect } from "./defect.ts";
import { Act } from "./evidence-of.ts";
import type { AddressKey } from "./address.ts";
import { type AttemptFacts, type LedgerSteps, Origin, Route } from "./ledger.ts";
import type { Persistence } from "./persist.ts";
import type { Machines, Tx } from "./tx.ts";
import type { Channel } from "./vocabulary.ts";
import {
  type ActorId,
  actorKey,
  type AttemptId,
  Command,
  type Displaced,
  DisplacedEnding,
  type Incarnation,
  type IncarnationId,
  type Lane,
  laneId,
  type LaneId,
  type OwnedBy,
  Phase,
  type Queued,
  subjectOf,
} from "./world.ts";

/**
 * A lane's place: its id, identity, operation and key.
 */
export type At = {
  readonly id: LaneId;
  readonly actor: ActorId;
  readonly operation: string;
  readonly key: Values;
};

/**
 * A lane's key text: its operation's key fields of a value, encoded; `None` when they have no
 * encoded form.
 */
export const keyTextOf = (operation: Operation, value: Values) => operation.walk.keyText(value);

/**
 * The key text a lane is kept under, derived from its head's input.
 */
export const laneKeyText = (machines: Machines, lane: Lane) =>
  Option.flatMap(lookup(machines, lane.actor.machine, lane.operation), (operation) =>
    keyTextOf(operation, lane.head.input),
  );

type AdoptHelpers = {
  readonly atOf: (id: LaneId, lane: Lane) => At;
  readonly laneAt: (at: At) => Lane;
  readonly oweOf: (
    at: At,
    attempt: Option.Option<AttemptId>,
    input: Values,
    owner: OwnedBy,
    attempted: Option.Option<AttemptFacts>,
  ) => {
    readonly actor: ActorId;
    readonly life: Option.Option<IncarnationId>;
    readonly operation: string;
    readonly attempt: Option.Option<AttemptId>;
    readonly attempted: Option.Option<AttemptFacts>;
    readonly input: Option.Option<Values>;
    readonly scope: AddressKey;
  };
  readonly owedOrRecorded: (
    d: Displaced,
    ending: {
      readonly channel: Channel;
      readonly reason: string;
      // FLOW_STATE_ALLOW_UNKNOWN: a call's value is the contract's own, mapped when its row is heard.
      readonly value: unknown;
    },
    origin: Origin,
  ) => void;
  readonly retargetedLane: (lane: Lane, actor: ActorId) => Lane;
};

/**
 * Builds queue, displaced-head, reporting and adoption helpers for {@link makeMoves}.
 */
export const makeAdopt = (
  tx: Tx,
  persistence: Persistence,
  ledger: LedgerSteps,
  helpers: AdoptHelpers,
) => {
  const { saveWork, setLane } = persistence;
  const { atOf, laneAt, oweOf, owedOrRecorded, retargetedLane } = helpers;

  const report = (
    where: Pick<At, "actor" | "operation"> & { readonly key: Option.Option<Values> },
    before: LaneState,
    cue: Cue,
    from: number,
    after: LaneState,
  ) => {
    tx.act(
      Act.Lane({
        actor: where.actor,
        operation: where.operation,
        key: where.key,
        before,
        cue,
        after,
        commands: tx.commandsSince(from),
      }),
    );
  };

  // Only a commit is ever declined; returns its payload fields for the declined row.
  const committed = (cue: Cue) => {
    const notACommit = () => defect(`the lane's table declines only a commit, not ${cue._tag}`);

    return Cue.$match(cue, {
      CommitReject: (commit) => commit,
      CommitLatest: (commit) => commit,
      CommitSerialize: (commit) => commit,
      CommitCancel: (commit) => commit,
      Retry: notACommit,
      Cancel: notACommit,
      TurnEnded: notACommit,
      Stored: notACommit,
      Refused: notACommit,
      Answered: notACommit,
      DisposalStarts: notACommit,
      BoundPassed: notACommit,
      Leave: notACommit,
      RecordFree: notACommit,
      Yield: notACommit,
    });
  };

  // Releases on leave the displaced head that waits on a call or ticket: recorded, never owed.
  const leaveDisplaced = (key: string) => {
    const d = tx.world().displaced.get(key);

    if (d === undefined || DisplacedEnding.$is("Released")(d.ending)) return;
    const from = tx.commandCount();
    const at = atOf(d.lane, { actor: d.actor, operation: d.operation, head: d.head, queue: [] });

    tx.putDisplaced(key, { ...d, ending: DisplacedEnding.Released() });
    saveWork(d.actor);
    ledger.released(d.actor, d.head.id);
    report(
      { ...at, key: Option.some(at.key) },
      LaneState.Head({ head: d.head, queued: 0 }),
      Cue.Leave(),
      from,
      LaneState.Idle(),
    );
  };

  // Applies a cue to a displaced head waiting on a call or ticket by its own cell.
  const applyDisplaced = (key: string, cue: Cue) => {
    const d = tx.world().displaced.get(key);

    if (d === undefined) return false;
    const move = cell(LaneState.Head({ head: d.head, queued: 0 }), cue);

    if (Move.$is("Stay")(move)) return true;

    tx.dropDisplaced(key);
    saveWork(d.actor);

    const impossible = () => defect(`a displaced head has no move ${move._tag} for ${cue._tag}`);

    Move.$match(move, {
      Answer: (answer) => {
        if (Option.isSome(answer.interrupt))
          tx.command(Command.Interrupt({ call: answer.interrupt.value }));
        owedOrRecorded(
          d,
          { channel: answer.channel, reason: answer.reason, value: answer.value },
          answer.outcome ? Origin.Outcome() : Origin.Decided(),
        );
      },
      EndUnsent: ({ why }) =>
        owedOrRecorded(d, { channel: "notSent", reason: why, value: { why } }, Origin.Decided()),
      Stay: impossible,
      Mint: impossible,
      Decline: impossible,
      Queue: impossible,
      Replace: impossible,
      Displace: impossible,
      StepAside: impossible,
      Become: impossible,
      Owe: impossible,
      Withdraw: impossible,
      Release: impossible,
      Interrupt: impossible,
      Flush: impossible,
      Send: impossible,
      Resend: impossible,
      HoldRefused: impossible,
      Yield: impossible,
      Impossible: impossible,
    });

    return true;
  };

  const dropQueued = (at: At, drops: (queued: Queued) => boolean, why: NotSentWhy) => {
    const lane = laneAt(at);

    if (!lane.queue.some(drops)) return;
    setLane(at.id, { ...lane, queue: lane.queue.filter((queued) => !drops(queued)) });

    for (const queued of lane.queue.filter(drops))
      ledger.owe({
        ...oweOf(at, Option.none(), queued.input, queued.owner, Option.none()),
        lane: Option.none(),
        channel: "notSent",
        reason: why,
        value: { why },
        route: Route.Current(),
      });
  };

  const endQueue = (at: At, why: NotSentWhy) => dropQueued(at, () => true, why);

  const releaseQueued = (at: At, drops: (queued: Queued) => boolean) => {
    const lane = laneAt(at);

    if (!lane.queue.some(drops)) return;
    setLane(at.id, { ...lane, queue: lane.queue.filter((queued) => !drops(queued)) });

    const row = { operation: at.operation, attempt: Option.none<AttemptId>() };
    const ending = { ...row, channel: "notSent" as const, reason: "Cancelled" };

    for (const act of lane.queue
      .filter(drops)
      .flatMap(() => [
        Act.Ended({ actor: at.actor, ending }),
        Act.RowRecorded({ row, why: "evidence" }),
      ]))
      tx.act(act);
  };

  // Moves an unbound Held lane to the first eligible candidate not owning `(operation, keyText, subject)`.
  const retargetHeldLane = (
    oldId: LaneId,
    candidates: ReadonlyArray<Incarnation>,
    machine: string,
  ) => {
    const lane = tx.world().lanes.get(oldId);

    if (lane === undefined || lane.actor.machine !== machine || !Phase.$is("Held")(lane.head.phase))
      return Option.none<string>();

    const text = Option.getOrElse(laneKeyText(tx.machines, lane), () => "");
    const subject = subjectOf(lane.head.owner);

    const target = candidates.find(
      (c) => !tx.world().lanes.has(laneId(c.actor, lane.operation, text, subject)),
    );

    if (target === undefined) return Option.none<string>();

    const oldKey = actorKey(lane.actor);
    const newId = laneId(target.actor, lane.operation, text, subject);

    tx.dropLane(oldId);
    tx.putLane(newId, retargetedLane(lane, target.actor));
    ledger.retargetLane(lane.actor, oldId, target.actor, newId);

    for (const [dKey, displaced] of tx.world().displaced)
      if (actorKey(displaced.actor) === oldKey && displaced.lane === oldId)
        tx.putDisplaced(dKey, { ...displaced, actor: target.actor, lane: newId });

    return Option.some(actorKey(target.actor));
  };

  return {
    report,
    committed,
    leaveDisplaced,
    applyDisplaced,
    endQueue,
    dropQueued,
    releaseQueued,
    retargetHeldLane,
  };
};

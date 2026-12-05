import { Option, Result } from "effect";
import { Cue, LaneState, Move } from "./cells.ts";
import { type Concurrency, Operation, type ReadWrite, type Values } from "./compiled.ts";
import type { EntrySteps } from "./entries.ts";
import { type Member, MemberTarget } from "./evidence.ts";
import { Act } from "./evidence-of.ts";
import { makeDisplacedEndings } from "./lane-displaced.ts";
import { type At, keyTextOf, makeMoves } from "./lane-moves.ts";
import { awaits, cueMoves, onWireAs } from "./lane-phases.ts";
import { keptOn, type LedgerSteps, Route } from "./ledger.ts";
import { type AddressKey, subjectKeyOf } from "./instances.ts";
import { makeLaneMembers } from "./lane-members.ts";
import type { StreamSteps } from "./streams.ts";

// The path of an instance's slot from its host's root, by slot names: the prefix its fragment's
// operations are held under.

import { pick, type Tx } from "./tx.ts";
import type { Channel, Decline } from "./vocabulary.ts";
import {
  type ActorId,
  actorKey,
  type AttemptId,
  type CallId,
  type CarriedPart,
  type Incarnation,
  laneId,
  type LaneId,
  OwnedBy,
  Phase,
  subjectOf,
} from "./world.ts";
import { type Persistence, workKept } from "./persist.ts";
import type { EntityStore } from "./entity-store.ts";
import { laneViewIn } from "./lane-view.ts";

// A commit's cue by its operation's concurrency policy.
const commitCue = {
  reject: Cue.CommitReject,
  latest: Cue.CommitLatest,
  serialize: Cue.CommitSerialize,
  cancel: Cue.CommitCancel,
} as const satisfies Record<Concurrency, (commit: { input: Values; owner: OwnedBy }) => Cue>;

// A write's policy; a read never commits, so it has none of its own.
const policyOf = (operation: Operation) =>
  Operation.$is("Write")(operation) ? operation.concurrency : "reject";

/**
 * Write lanes as one table: each member, turn end, answer, admitted or kept ending and disposal
 * is a cue; the table's move is applied here and its reports derived by `evidenceOf`. Lookups
 * live here too; the guards' lane view is lane-view.ts's.
 */
export const makeLanes = (
  tx: Tx,
  persistence: Persistence,
  ledger: LedgerSteps,
  entries: EntrySteps,
  streams: StreamSteps,
  store: EntityStore,
) => {
  const { lanesOf } = tx;

  const moves = makeMoves(tx, persistence, ledger, store);

  const { operationOf, atOf, report, endQueue, releaseQueued } = moves;

  const { applyDisplaced, leaveDisplaced } = makeDisplacedEndings(tx, moves, entries);

  // A cue on a lane. The head's Attempt moves its optimistic updates only at its ending: by its
  // answer's channel and reason, or removed when it is replaced, released (stepping aside
  // included) or ended unsent. An interrupt or a displacement ends nothing; a displaced Attempt's
  // updates move when it answers.
  // RETURN_TYPE: the move the table chose, which an admitted ending reads.
  const apply = (at: At, cue: Cue): Move => {
    const head = tx.world().lanes.get(at.id)?.head;
    const move = moves.apply(at, cue);

    // The store moves first: a success's records, the queues the head frees and the waiters they
    // promote, all before the ending is heard.
    const ending = Move.$is("Answer")(move)
      ? Option.some({ channel: move.channel, value: move.value })
      : Option.none();

    store.laneMoved(
      at.id,
      at.actor,
      at.operation,
      Option.fromUndefinedOr(head),
      Option.fromUndefinedOr(tx.world().lanes.get(at.id)),
      ending,
    );

    if (head === undefined) return move;
    const before = head.id;

    if (tx.world().lanes.get(at.id)?.head.id !== before) moves.rebasePromoted(at);

    if (Move.$is("Answer")(move)) {
      entries.attemptEnded(before, move.channel, move.reason);

      if (move.channel === "success") {
        const op = operationOf(at.actor, at.operation);

        if (Option.isSome(op)) entries.succeeded(at.actor, op.value, head, move.value);
      }
    } else if (tx.world().lanes.get(at.id)?.head.id !== before && !Move.$is("Displace")(move))
      entries.attemptEnded(before, "notSent", "Cancelled");

    return move;
  };

  /**
   * A waiting domain write is first in every record queue it joined: it is acknowledged or sent.
   */
  const recordFree = (id: LaneId) =>
    Option.map(Option.fromUndefinedOr(tx.world().lanes.get(id)), (lane) =>
      apply(atOf(id, lane), Cue.RecordFree()),
    );

  /**
   * An unbound held head a ready domain write waits behind yields (EntityStore Q7).
   */
  const yieldHeld = (id: LaneId) =>
    Option.map(Option.fromUndefinedOr(tx.world().lanes.get(id)), (lane) =>
      apply(atOf(id, lane), Cue.Yield()),
    );

  // A head promoted outside a turn waits for no turn's end: it is acknowledged or sent at once.
  const sendPromoted = (id: LaneId) => {
    const lane = tx.world().lanes.get(id);

    if (lane !== undefined && Phase.$is("Unsent")(lane.head.phase))
      apply(atOf(id, lane), Cue.TurnEnded());
  };

  const idFor = (
    incarnation: Incarnation,
    operation: Operation,
    key: Option.Option<Values>,
    own: Option.Option<LaneId>,
    subject: Option.Option<AddressKey>,
  ) => {
    // An unkeyed operation has one lane, which a key-less member names wherever it runs.
    const named = Option.isSome(key) || operation.keyFields.length === 0;

    return named
      ? Option.map(
          keyTextOf(
            operation,
            Option.getOrElse(key, () => ({})),
          ),
          (text) => laneId(incarnation.actor, operation.name, text, subject),
        )
      : Option.filter(own, (id) => tx.world().lanes.get(id)?.operation === operation.name);
  };

  const atFor = (
    incarnation: Incarnation,
    operation: Operation,
    key: Option.Option<Values>,
    own: Option.Option<LaneId>,
    subject: Option.Option<AddressKey>,
  ) =>
    Option.map(idFor(incarnation, operation, key, own, subject), (id) => {
      const lane = tx.world().lanes.get(id);

      return lane === undefined
        ? {
            id,
            actor: incarnation.actor,
            operation: operation.name,
            key: Option.getOrElse(key, () => ({})),
          }
        : atOf(id, lane);
    });

  // RETURN_TYPE: both branches build one MemberTarget variant each; the union is the contract.
  const targetOf = (key: Option.Option<Values>, at: Option.Option<At>): MemberTarget => {
    if (Option.isSome(key)) return MemberTarget.Key({ key: key.value });

    return Option.match(
      Option.filter(at, (a) => tx.world().lanes.has(a.id)),
      {
        onNone: () => MemberTarget.Nothing(),
        onSome: (a) => MemberTarget.Key({ key: a.key }),
      },
    );
  };

  // A member whose lane cannot be named acts on no lane: Idle's cell, with its reports.
  const applyNamed = (operation: Operation, actor: ActorId, at: Option.Option<At>, cue: Cue) =>
    Option.match(at, {
      onNone: () =>
        report(
          { actor, operation: operation.name, key: Option.none() },
          LaneState.Idle(),
          cue,
          tx.commandCount(),
          LaneState.Idle(),
        ),
      onSome: (a) => void apply(a, cue),
    });

  // A commit declined before its lane's table: no Attempt, no lane, one owed row, heard by the
  // subject of the commit's owner.
  const decline = (
    actor: ActorId,
    operation: string,
    why: Decline,
    input: Values,
    owner: OwnedBy,
  ) =>
    void ledger.owe({
      actor,
      life: Option.none(),
      operation,
      input: Option.some(input),
      attempt: Option.none(),
      attempted: Option.none(),
      lane: Option.none(),
      channel: "notSent",
      reason: why,
      value: { why },
      route: Route.Current(),
      scope: subjectKeyOf(owner),
    });

  const carriedOf = (actor: ActorId) => tx.world().carried.get(actorKey(actor)) ?? [];

  const holds = (part: CarriedPart, operation: string, text: string) =>
    Option.exists(part.held, (h) => h.operation === operation && h.keyText === text);

  // Whether a carried part holds an identity's lane key.
  const carriedOn = (actor: ActorId, operation: string, text: string) =>
    carriedOf(actor).some((part) => holds(part, operation, text));

  const commit = (
    incarnation: Incarnation,
    operation: Operation,
    given: Values,
    owner: OwnedBy,
    optimistic: ReadonlyArray<ReadWrite> = [],
  ) => {
    const input = tx.env.admit(given);
    const key = pick(input, operation.keyFields);

    const member: Member = {
      operation: operation.name,
      kind: "commit",
      target: MemberTarget.Key({ key }),
    };

    const text = keyTextOf(operation, key);

    // An input its Schema cannot encode, or one whose JSON has no canonical form (a -0, a lone
    // surrogate, a cycle), declines here: its lane's record could never be saved. The text is
    // kept by the input, so the lane's record reuses it.
    const encodes = Result.isSuccess(operation.walk.input.text(input));

    // An input or key with no encoded form, or a persisted identity in a Runtime without
    // persistence, declines before the lane's table: nothing is sent or saved.
    if (Option.isNone(text) || !encodes) {
      decline(incarnation.actor, operation.name, "Unencodable", input, owner);

      return member;
    }

    // A local actor never persists, so it has nothing to decline for.
    if (tx.declaresPersist(incarnation.actor) && !tx.world().persistence) {
      decline(incarnation.actor, operation.name, "NoPersistence", input, owner);

      return member;
    }

    const id = laneId(incarnation.actor, operation.name, text.value, subjectOf(owner));

    // A work record the boot kept unread cannot be written, so nothing new is acknowledged on it.
    if (workKept(tx.world(), incarnation.actor)) {
      decline(incarnation.actor, operation.name, "StorageFailure", input, owner);

      return member;
    }

    // A carried lane, which the boot could not read, still holds its key until a cancel clears it.
    if (carriedOn(incarnation.actor, operation.name, text.value)) {
      decline(incarnation.actor, operation.name, "Rejected", input, owner);

      return member;
    }

    // A Kept row on the key declines the commit before the table, which reads no row; under the
    // cancel policy the newer commit wins, so the lane's Kept rows are let go instead.
    if (keptOn(tx.world().owed, incarnation.actor, id)) {
      if (policyOf(operation) !== "cancel") {
        decline(incarnation.actor, operation.name, "Rejected", input, owner);

        return member;
      }

      ledger.letGoKept(incarnation.actor, id);
    }

    const before = tx.world().lanes.get(id)?.head.id;

    apply(
      { id, actor: incarnation.actor, operation: operation.name, key },
      commitCue[policyOf(operation)]({ input, owner }),
    );
    layered(incarnation.actor, operation.name, id, Option.fromUndefinedOr(before), optimistic);

    return member;
  };

  // A commit that minted its Attempt applies its optimistic changes on the reads they name.
  const layered = (
    actor: ActorId,
    operation: string,
    id: LaneId,
    before: Option.Option<AttemptId>,
    optimistic: ReadonlyArray<ReadWrite>,
  ) => {
    const minted = Option.filter(
      Option.fromUndefinedOr(tx.world().lanes.get(id)?.head.id),
      (attempt) => !Option.contains(before, attempt),
    );

    if (Option.isSome(minted)) entries.layer(actor, operation, minted.value, optimistic);
  };

  const retry = (
    incarnation: Incarnation,
    operation: Operation,
    key: Option.Option<Values>,
    own: Option.Option<LaneId>,
    owner: OwnedBy,
  ) => {
    const at = atFor(incarnation, operation, key, own, subjectOf(owner));
    const target = targetOf(key, at);
    applyNamed(operation, incarnation.actor, at, Cue.Retry({ owner }));

    return { operation: operation.name, kind: "retry", target } satisfies Member;
  };

  const cancel = (
    incarnation: Incarnation,
    operation: Operation,
    key: Option.Option<Values>,
    own: Option.Option<LaneId>,
    subject: Option.Option<AddressKey>,
    attempt: Option.Option<Option.Option<string>> = Option.none(),
  ) =>
    Operation.$match(operation, {
      Read: () => {
        entries.cancel({
          life: incarnation.id,
          operation: operation.name,
          subject,
          key: Option.none(),
        });

        return {
          operation: operation.name,
          kind: "cancel",
          target: MemberTarget.Only(),
        } satisfies Member;
      },
      Stream: () =>
        ({
          operation: operation.name,
          kind: "cancel",
          target: MemberTarget.Only(),
        }) satisfies Member,
      Write: () => {
        const at = atFor(incarnation, operation, key, own, subject);
        const target = targetOf(key, at);
        const member = { operation: operation.name, kind: "cancel", target } satisfies Member;

        // A handle cancel acts only on the Attempt heading the lane its key names, compared before
        // anything is let go; any other changes nothing and is recorded missed.
        const head = Option.flatMap(at, (a) =>
          Option.fromUndefinedOr(tx.world().lanes.get(a.id)?.head.id),
        );

        if (
          Option.isSome(attempt) &&
          !Option.exists(attempt.value, (handle) => Option.contains(head, handle))
        ) {
          tx.act(
            Act.CancelMissed({
              actor: incarnation.actor,
              operation: operation.name,
              attempt: Option.flatten(attempt),
            }),
          );

          return member;
        }

        // A cancel on an Idle lane lets its Kept rows go, and lets go of a carried lane on its
        // key: the step writes the work record without it.
        if (Option.isSome(at) && !tx.world().lanes.has(at.value.id)) {
          ledger.letGoKept(incarnation.actor, at.value.id);

          const text = keyTextOf(operation, at.value.key);

          if (Option.isSome(text) && carriedOn(incarnation.actor, operation.name, text.value)) {
            tx.put(
              "carried",
              actorKey(incarnation.actor),
              carriedOf(incarnation.actor).filter((c) => !holds(c, operation.name, text.value)),
            );
            persistence.saveWork(incarnation.actor);
          }
        }

        applyNamed(operation, incarnation.actor, at, Cue.Cancel());

        return member;
      },
    });

  /**
   * After a turn: each of the identity's lanes the turn's end moves hears it; for the rest the
   * table's cell is `Stay`, which writes and reports nothing.
   */
  const flushLanes = (actor: ActorId) => {
    for (const [id, lane] of lanesOf(actor))
      if (cueMoves(lane, Cue.TurnEnded())) apply(atOf(id, lane), Cue.TurnEnded());
  };

  /**
   * Applies a call's classified result to the lane whose head it is on the wire for, in the step
   * it settles: from then on the ending is an owed row.
   */
  const settle = (
    call: CallId,
    settled: {
      readonly channel: Channel;
      readonly reason: string;
      // FLOW_STATE_ALLOW_UNKNOWN: a call's value is the contract's own, mapped when its row is heard.
      readonly value: unknown;
      readonly outcome: boolean;
    },
  ) => {
    const displaced = Option.fromUndefinedOr(tx.world().displaced.get(call));

    if (applyDisplaced(call, Cue.Answered(settled))) {
      // A displaced domain write left settling still holds its record queues: its ending frees
      // them, and moves the store as any ending does.
      Option.map(
        Option.filter(displaced, () => !tx.world().displaced.has(call)),
        (d) =>
          store.laneMoved(
            d.lane,
            d.actor,
            d.operation,
            Option.some(d.head),
            Option.none(),
            Option.some({ channel: settled.channel, value: settled.value }),
          ),
      );

      return;
    }

    const waiting = tx.laneWaiting(call);

    if (Option.isSome(waiting)) {
      const [id, lane] = waiting.value;

      if (onWireAs(lane, call)) {
        apply(atOf(id, lane), Cue.Answered(settled));
        sendPromoted(id);
      }
    } else store.forgottenAnswered(call, { channel: settled.channel, value: settled.value });
  };

  /**
   * A commit on the wire reported how far it got: its lane's head keeps the value until the
   * Attempt leaves the head. A report from a call that is no head's on the wire changes nothing.
   */
  // FLOW_STATE_ALLOW_UNKNOWN: a progress value has the type its contract's progress Schema decodes.
  const progressed = (call: CallId, value: unknown) => {
    const waiting = tx.laneWaiting(call);

    if (Option.isSome(waiting)) {
      const [id, lane] = waiting.value;

      if (onWireAs(lane, call)) moves.progressed(id, lane, value);
    }
  };

  /**
   * Applies a store's answer to every lane whose head awaits its ticket, or to the displaced head
   * that awaits it.
   */
  const answer = (ticket: string, landed: boolean) => {
    const cue = landed ? Cue.Stored() : Cue.Refused();

    if (applyDisplaced(ticket, cue)) return;

    const waiting = tx.laneWaiting(ticket);

    if (Option.isSome(waiting)) {
      const [id, lane] = waiting.value;

      if (awaits(lane, ticket)) {
        apply(atOf(id, lane), cue);
        sendPromoted(id);
      }
    }
  };

  /**
   * Applies a disposal cue to every lane and every displaced head. When the disposal starts, every
   * queued commit first ends NotSent Disposed, so nothing is promoted.
   */
  const everyLane = (cue: Cue) => {
    if (Cue.$is("DisposalStarts")(cue))
      for (const [id, lane] of tx.world().lanes) endQueue(atOf(id, lane), "Disposed");

    for (const [id, lane] of tx.world().lanes) apply(atOf(id, lane), cue);

    for (const key of tx.world().displaced.keys()) applyDisplaced(key, cue);
  };

  const viewOf =
    (incarnation: Incarnation, own: Option.Option<LaneId>) =>
    (scope: AddressKey, operation: string, key: Option.Option<Values>) =>
      laneViewIn(tx.world(), tx.machines, incarnation, tx.env.admit, own)(scope, operation, key);

  const membersOf = makeLaneMembers(tx, entries, streams, { commit, retry, cancel });

  return {
    recordFree,
    yieldHeld,
    membersOf,
    atOf,
    releaseQueued,
    leaveDisplaced,
    // A head an ended instance releases on leave: on the wire it steps aside for the ending turn's
    // queued work, else it is released.
    leave: (at: At) => void apply(at, Cue.Leave()),
    commit,
    retry,
    cancel,
    flushLanes,
    settle,
    progressed,
    adopt: moves.adoptLanes,
    retargetLane: moves.retargetHeldLane,
    answer,
    everyLane,
    viewOf,
  };
};

/**
 * Write lanes as one table.
 */
export type LaneSteps = ReturnType<typeof makeLanes>;

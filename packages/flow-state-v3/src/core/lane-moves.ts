import { Option } from "effect";
import { headState } from "./lane-phases.ts";
import { Cue, cell, LaneState, Move, type NotSentWhy, Replaced } from "./cells.ts";
import { operationOf as lookup, type Values } from "./compiled.ts";
import { endingMapping } from "./ending-mapping.ts";
import { defect } from "./defect.ts";
import { Act } from "./evidence-of.ts";
import { type At, keyTextOf, laneKeyText, makeAdopt } from "./lane-adopt.ts";
import { Life } from "./life.ts";
import { type AttemptFacts, type LedgerSteps, Origin, Route, routeFrom } from "./ledger.ts";
import { type AddressKey, subjectKeyOf } from "./instances.ts";
import { pick, type Tx } from "./tx.ts";
import type { Channel } from "./vocabulary.ts";
import {
  type ActorId,
  type AttemptId,
  byCodeUnits,
  Command,
  type Displaced,
  DisplacedEnding,
  type Head,
  type IncarnationId,
  type Lane,
  type LaneId,
  OwnedBy,
  Phase,
  sentBefore,
} from "./world.ts";
import type { Persistence } from "./persist.ts";
import type { EntityStore } from "./entity-store.ts";

export { type At, keyTextOf, laneKeyText };

/**
 * Builds a restored `Held` lane from persisted work data.
 */
export const restoredHeadLane = (params: {
  readonly actor: ActorId;
  readonly operation: string;
  readonly attempt: AttemptId;
  readonly input: Values;
  readonly retryCount: number;
  readonly subject: Option.Option<AddressKey>;
  readonly claims: Head["claims"];
}) => ({
  actor: params.actor,
  operation: params.operation,
  head: {
    id: params.attempt,
    input: params.input,
    retryCount: params.retryCount,
    owner: Option.match(params.subject, {
      onNone: () => OwnedBy.Root(),
      onSome: (at) => OwnedBy.Scope({ at }),
    }),
    phase: Phase.Held(),
    progress: Option.none(),
    started: Option.none(),
    claims: params.claims,
  },
  queue: [],
});

/**
 * Returns a copy of `lane` retargeted to `actor` with any incarnation-owned head promoted to Root.
 */
export const retargetedLane = (lane: Lane, actor: ActorId) => ({
  ...lane,
  actor,
  head: {
    ...lane.head,
    owner: OwnedBy.$is("Scope")(lane.head.owner) ? lane.head.owner : OwnedBy.Root(),
  },
});

/**
 * The write lane's table applied: a cue meets a lane state, the table's move changes the world
 * through the step's working state, and `evidenceOf` derives the reports it determines.
 */
export const makeMoves = (
  tx: Tx,
  persistence: Persistence,
  ledger: LedgerSteps,
  store: EntityStore,
) => {
  const { persisted } = tx;
  const { saveActor, saveAwaited, setLane, sendLane, dropLane } = persistence;

  const open = () => Life.$is("Open")(tx.world().life);

  const attemptedOf = (head: Head) =>
    Option.some({
      retryCount: head.retryCount,
      mayHaveApplied: sentBefore(head),
      progress: head.progress,
    });

  // A write's row: owed to the identity and heard by its owner's subject, whatever is at its lane.
  const oweOf = (
    at: At,
    attempt: Option.Option<AttemptId>,
    input: Values,
    owner: OwnedBy,
    attempted: Option.Option<AttemptFacts> = Option.none(),
  ) => ({
    actor: at.actor,
    life: Option.none<IncarnationId>(),
    operation: at.operation,
    attempt,
    attempted,
    input: Option.some(input),
    scope: subjectKeyOf(owner),
  });

  // Where an ending of work an activation owns is routed from: that activation while the Runtime
  // is open, the active leaf once it is disposing.
  const fromOwner = (owner: OwnedBy) => (open() ? routeFrom(owner) : Route.Current());

  const operationOf = (actor: ActorId, name: string) => lookup(tx.machines, actor.machine, name);

  const atOf = (id: LaneId, lane: Lane) => ({
    id,
    actor: lane.actor,
    operation: lane.operation,
    key: Option.match(operationOf(lane.actor, lane.operation), {
      onNone: () => ({}),
      onSome: (operation) => pick(lane.head.input, operation.keyFields),
    }),
  });

  const stateAt = (id: LaneId) => {
    const lane = tx.world().lanes.get(id);

    return lane === undefined ? LaneState.Idle() : headState(lane);
  };

  const laneAt = (at: At) => {
    const lane = tx.world().lanes.get(at.id);

    return lane === undefined ? defect(`no lane ${at.id} for a head's move`) : lane;
  };

  const owedOrRecorded = (
    d: Displaced,
    ending: {
      readonly channel: Channel;
      readonly reason: string;
      // FLOW_STATE_ALLOW_UNKNOWN: a call's value is the contract's own, mapped when its row is heard.
      readonly value: unknown;
    },
    origin: Origin = Origin.Decided(),
  ) => {
    const at = atOf(d.lane, { actor: d.actor, operation: d.operation, head: d.head, queue: [] });
    const attempt = Option.some(d.head.id);

    if (DisplacedEnding.$is("Owed")(d.ending)) {
      ledger.owe(
        {
          ...oweOf(at, attempt, d.head.input, d.head.owner, attemptedOf(d.head)),
          lane: Option.some(d.lane),
          ...ending,
          route: ending.channel === "notSent" ? Route.Current() : fromOwner(d.head.owner),
        },
        origin,
      );

      return;
    }

    const row = { operation: d.operation, attempt };
    tx.act(Act.Ended({ actor: d.actor, ending: { ...row, ...ending } }));
    tx.act(Act.RowRecorded({ row, why: "evidence" }));
  };

  const {
    report,
    committed,
    leaveDisplaced,
    applyDisplaced,
    endQueue,
    releaseQueued,
    retargetHeldLane,
  } = makeAdopt(tx, persistence, ledger, {
    atOf,
    laneAt,
    oweOf,
    owedOrRecorded,
    retargetedLane,
  });

  // A never-sent Attempt's NotSent keeps its lane: when Kept, it blocks that key.
  const notSent = (at: At, why: NotSentWhy, head: Head) =>
    void ledger.owe({
      ...oweOf(at, Option.some(head.id), head.input, head.owner, attemptedOf(head)),
      lane: Option.some(at.id),
      channel: "notSent",
      reason: why,
      value: { why },
      route: Route.Current(),
    });

  const invoke = (at: At, lane: Lane, retryCount: number) => {
    const call = tx.mint("call");

    const head = {
      ...lane.head,
      retryCount,
      phase: Phase.OnWire({ call }),
    };

    sendLane(at.id, { ...lane, head });
    tx.command(
      Command.Invoke({
        call,
        machine: at.actor.machine,
        operation: at.operation,
        input: head.input,
        attempt: {
          id: head.id,
          key: at.key,
          retryCount: head.retryCount,
          mayHaveApplied: sentBefore(head),
        },
        basedOn:
          head.claims.length === 1
            ? Option.flatMap(Option.fromUndefinedOr(head.claims[0]), (c) => c.basedOn)
            : Option.none(),
      }),
    );
  };

  const flush = (at: At, waiting: Lane, purpose: "acknowledge" | "capture") => {
    const resend = purpose === "capture";

    // A domain write behind another on a record it claims waits, never sent, until it is first in
    // every record queue it joined; once first, its claims are rebased over the records now.
    if (waiting.head.claims.length > 0 && !store.first(waiting.head)) {
      // A retry behind another holder waits as it is, sent when first, never rebased.
      if (!resend)
        setLane(at.id, { ...waiting, head: { ...waiting.head, phase: Phase.WaitRecord() } });

      return;
    }

    const lane =
      !resend && Phase.$is("WaitRecord")(waiting.head.phase)
        ? { ...waiting, head: store.rebased(waiting.head) }
        : waiting;

    const sendCount = lane.head.retryCount + (resend ? 1 : 0);

    // A head not yet sent whose Runtime lost the store, such as one promoted after the loss, is
    // never sent: no batch can acknowledge it, so it and every commit queued behind it end as a
    // commit made now would.
    if (!resend && !persisted(at.actor) && tx.declaresPersist(at.actor)) {
      notSent(at, "NoPersistence", lane.head);
      endQueue(at, "NoPersistence");
      dropLane(at.id, laneAt(at));

      return;
    }

    if (!persisted(at.actor)) {
      invoke(at, lane, sendCount);

      return;
    }

    saveActor(at.actor);

    Option.match(saveAwaited(at.actor, { attempt: lane.head.id, purpose }), {
      onNone: () => invoke(at, lane, sendCount),
      onSome: (ticket) =>
        setLane(at.id, {
          ...lane,
          head: {
            ...lane.head,
            phase: resend ? Phase.Recapturing({ ticket }) : Phase.Acknowledging({ ticket }),
          },
        }),
    });
  };

  const hold = (at: At, lane: Lane) =>
    setLane(at.id, { ...lane, head: { ...lane.head, phase: Phase.Held() } });

  // A new head; a domain write's head claims the records its prediction names.
  // RETURN_TYPE: a new head of the World's Head contract.
  const headFor = (
    at: At,
    input: Values,
    owner: OwnedBy,
    seq: Option.Option<number> = Option.none(),
  ): Head => {
    const id = tx.mintAttempt();
    const started = Option.getOrElse(seq, () => tx.mintPosition());

    return {
      id,
      input,
      retryCount: 0,
      owner,
      phase: Phase.Unsent(),
      progress: Option.none(),
      started: Option.some(started),
      claims: store.claimsFor(at.actor, at.operation, input, Option.some(id)),
    };
  };

  // A release let the head's Attempt go: it leaves the lane, and its open rows close, so no
  // instance hears it.
  const release = (at: At, lane: Lane) => {
    vacate(at, lane);
    ledger.released(at.actor, lane.head.id);
  };

  // The head is gone: the oldest queued commit is promoted to a new head, or the lane drops.
  const vacate = (at: At, lane: Lane) => {
    const [next, ...rest] = lane.queue;

    if (next === undefined) {
      dropLane(at.id, lane);

      return;
    }

    setLane(at.id, {
      ...lane,
      head: headFor(at, next.input, next.owner, Option.some(next.seq)),
      queue: rest,
    });
  };

  // The call or ticket a displaced head waits on: its interrupted call, or its storage ticket.
  const waitOf = (lane: Lane) =>
    Phase.$match(lane.head.phase, {
      Acknowledging: () => defect("an Acknowledging head is superseded, never displaced"),
      Unsent: () => defect("an Unsent head is superseded, never displaced"),
      WaitRecord: () => defect("a WaitRecord head is superseded, never displaced"),
      Withdrawing: ({ ticket }) => ({ key: ticket, head: lane.head }),
      Recapturing: () => defect("a Recapturing head is released, never displaced"),
      Resending: () => defect("a Resending head is released, never displaced"),
      OnWire: ({ call }) => {
        tx.command(Command.Interrupt({ call }));

        return { key: call, head: { ...lane.head, phase: Phase.Cancelling({ call }) } };
      },
      Cancelling: ({ call }) => ({ key: call, head: lane.head }),
      Held: () => defect("a Held head is released, never displaced"),
    });

  // A lane's head set beside it, kept by the call or ticket it waits on, with its ending.
  const displace = (at: At, lane: Lane, ending: DisplacedEnding) => {
    const { key, head } = waitOf(lane);
    tx.putDisplaced(key, { actor: at.actor, operation: at.operation, lane: at.id, head, ending });
  };

  const perform = (at: At, move: Move, cue: Cue) =>
    Move.$match(move, {
      Stay: () => undefined,
      Mint: ({ input, owner }) =>
        setLane(at.id, {
          actor: at.actor,
          operation: at.operation,
          head: headFor(at, input, owner),
          queue: [],
        }),
      Queue: ({ input, owner, latest }) => {
        const lane = laneAt(at);
        const queued = { input, owner, seq: tx.mintPosition() };
        setLane(at.id, { ...lane, queue: latest ? [queued] : [...lane.queue, queued] });
      },
      Replace: ({ input, owner, ended }) => {
        const lane = laneAt(at);
        setLane(at.id, { ...lane, head: headFor(at, input, owner), queue: [] });

        if (Replaced.$is("Released")(ended)) ledger.released(at.actor, lane.head.id);
      },
      // The released head leaves to await its call, its ending recorded, never owed; the oldest
      // queued commit is the head.
      StepAside: () => {
        const lane = laneAt(at);
        displace(at, lane, DisplacedEnding.Released());
        release(at, lane);
      },
      Displace: ({ input, owner, owed }) => {
        const lane = laneAt(at);
        displace(at, lane, owed ? DisplacedEnding.Owed() : DisplacedEnding.Recorded());
        setLane(at.id, { ...lane, head: headFor(at, input, owner), queue: [] });
      },
      // A declined commit has no Attempt and no lane; its ending is a row like any other.
      Decline: ({ why }) => {
        const { input, owner } = committed(cue);

        ledger.owe({
          ...oweOf(at, Option.none(), input, owner),
          lane: Option.none(),
          channel: "notSent",
          reason: why,
          value: { why },
          route: Route.Current(),
        });
      },
      // A head the disposal holds is saved Held, so the next boot wakes no one for it.
      Become: ({ phase }) => {
        const lane = laneAt(at);

        setLane(at.id, { ...lane, head: { ...lane.head, phase } });
      },
      Owe: ({ owner }) => {
        const lane = laneAt(at);
        setLane(at.id, { ...lane, head: { ...lane.head, owner, phase: Phase.Resending() } });
      },
      Withdraw: ({ ticket }) => {
        const lane = laneAt(at);
        setLane(at.id, { ...lane, head: { ...lane.head, phase: Phase.Withdrawing({ ticket }) } });
      },
      EndUnsent: ({ why }) => {
        const lane = laneAt(at);
        vacate(at, lane);
        notSent(at, why, lane.head);
      },
      Release: () => release(at, laneAt(at)),
      Interrupt: ({ call }) => {
        const lane = laneAt(at);
        tx.command(Command.Interrupt({ call }));
        setLane(at.id, { ...lane, head: { ...lane.head, phase: Phase.Cancelling({ call }) } });
      },
      Flush: ({ purpose }) => flush(at, laneAt(at), purpose),
      Send: () => invoke(at, laneAt(at), laneAt(at).head.retryCount),
      Resend: () => invoke(at, laneAt(at), laneAt(at).head.retryCount + 1),
      Yield: () => {
        const lane = laneAt(at);
        const attempted = attemptedOf(lane.head);

        vacate(at, lane);
        ledger.owe(
          {
            ...oweOf(at, Option.some(lane.head.id), lane.head.input, lane.head.owner, attempted),
            lane: Option.some(at.id),
            channel: "unknown",
            reason: "Abandoned",
            value: undefined,
            route: fromOwner(lane.head.owner),
          },
          Origin.Decided(),
        );
      },
      HoldRefused: () => {
        const lane = laneAt(at);
        const attempted = attemptedOf(lane.head);
        setLane(at.id, { ...lane, head: { ...lane.head, phase: Phase.Held() } });
        // Owed with no lane as before: giving it its lane lets a key-less retry in its handler name
        // it, which changes retry behaviour, owed elsewhere.
        ledger.owe({
          ...oweOf(at, Option.some(lane.head.id), lane.head.input, lane.head.owner, attempted),
          lane: Option.none(),
          channel: "unknown",
          reason: "StorageFailure",
          value: { why: "StorageFailure" },
          route: Route.Current(),
        });
      },
      // An unknown the operation maps to an uncertain event is held, its head's record written,
      // not in flight; a bare or ignored unknown is not retained and is released.
      Answer: ({ channel, reason, value, outcome, interrupt }) => {
        const lane = laneAt(at);
        const attempted = attemptedOf(lane.head);
        const origin = outcome ? Origin.Outcome() : Origin.Decided();

        if (Option.isSome(interrupt)) tx.command(Command.Interrupt({ call: interrupt.value }));

        const retained = Option.exists(operationOf(at.actor, at.operation), (op) =>
          Option.isSome(endingMapping(op, { channel, reason, origin, value })),
        );

        if (channel === "unknown" && retained) hold(at, lane);
        else vacate(at, lane);

        ledger.owe(
          {
            ...oweOf(at, Option.some(lane.head.id), lane.head.input, lane.head.owner, attempted),
            lane: Option.some(at.id),
            channel,
            reason,
            value,
            route: fromOwner(lane.head.owner),
          },
          origin,
        );
      },
      Impossible: () => defect(`the lane's table rules out ${cue._tag} on ${stateAt(at.id)._tag}`),
    });

  /**
   * Applies a cue to a lane: the table's move, then the reports it determines.
   */
  // RETURN_TYPE: the move the table chose, which an admitted ending reads.
  const apply = (at: At, cue: Cue): Move => {
    const before = stateAt(at.id);
    const move = cell(before, cue);
    const from = tx.commandCount();
    perform(at, move, cue);
    report({ ...at, key: Option.some(at.key) }, before, cue, from, stateAt(at.id));

    return move;
  };

  // FLOW_STATE_ALLOW_UNKNOWN: progress payload has the contract's own progress Schema type.
  const progressed = (id: LaneId, lane: Lane, value: unknown) => {
    persistence.sendLane(id, {
      ...lane,
      head: { ...lane.head, progress: Option.some(value) },
    });
  };

  const adoptLanes = (actor: ActorId) => {
    for (const [id, lane] of tx.lanesOf(actor).toSorted(([a], [b]) => byCodeUnits(a, b)))
      persistence.setLane(id, retargetedLane(lane, lane.actor));
  };

  /**
   * A head the lane promoted in the move that ended its predecessor was made before that ending's
   * records were installed: once the store has moved, it is rebased over them, before anything
   * sends it.
   */
  const rebasePromoted = (at: At) =>
    Option.map(
      Option.filter(
        Option.fromUndefinedOr(tx.world().lanes.get(at.id)),
        (lane) => Phase.$is("Unsent")(lane.head.phase) && lane.head.claims.length > 0,
      ),
      (lane) => setLane(at.id, { ...lane, head: store.rebased(lane.head) }),
    );

  // ── members.
  return {
    rebasePromoted,
    operationOf,
    atOf,
    report,
    apply,
    applyDisplaced,
    leaveDisplaced,
    endQueue,
    releaseQueued,
    progressed,
    adoptLanes,
    retargetHeldLane,
  };
};

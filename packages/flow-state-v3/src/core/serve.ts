import { Cause, Option, Predicate, Result } from "effect";
import { type Attempt, callSlot, type Mapping, Operation, type Values } from "./compiled.ts";
import { Act } from "./evidence-of.ts";
import { SYSTEM_UNKNOWN_TAGS, Unknown } from "./vocabulary.ts";
import { runTurn } from "./walk.ts";
import { TurnResult, NO_ASKS } from "./walk-types.ts";
import { type AddressKey, ROOT } from "./instances.ts";
import { instanceWithId } from "./schedule-plan.ts";
import { RuntimeDefaults } from "./defaults.ts";
import { Change, refusalOf } from "./change.ts";
import { scopeOf } from "./reads.ts";
import { routeOf, Trigger } from "./trigger.ts";
import { isInFlight, pick, type Tx } from "./tx.ts";
import { Heard, type LedgerSteps, Origin, type Owed, Route } from "./ledger.ts";
import type { StreamTurnDeliver } from "./streams.ts";
import {
  type ActivationId,
  type ActorId,
  actorKey,
  type Incarnation,
  type Lane,
  Mail,
  OwnedBy,
} from "./world.ts";
import type { LaneSteps } from "./lanes.ts";
import type { IncarnationSteps } from "./incarnations.ts";
import { makeFirings } from "./firings.ts";

// The scope a trigger is for: a firing's instance, by its timer's scope; the root otherwise.
const scopeOfTrigger = (incarnation: Incarnation, trigger: Trigger) =>
  Option.getOrElse(
    Option.orElse(
      Option.flatMap(
        Option.flatMap(routeOf(trigger).firing, (f) => f.scope),
        (id) => Option.map(instanceWithId(incarnation, id), (i) => i.at),
      ),
      () => Option.map(routeOf(trigger).ending, (row) => row.scope),
    ),
    () => ROOT,
  );

/**
 * The activations that own an actor's pending work: each InFlight head and every queued commit,
 * a queue behind a Held head included. A late turn may not exit any of them.
 */
export const pendingOwners = (lanes: Iterable<Lane>) => {
  const owners = new Set<ActivationId>();

  // The root is never left, so its work never strands a late turn.
  for (const lane of lanes) {
    if (isInFlight(lane) && OwnedBy.$is("State")(lane.head.owner))
      owners.add(lane.head.owner.activation);

    for (const queued of lane.queue) {
      if (OwnedBy.$is("State")(queued.owner)) owners.add(queued.owner.activation);
    }
  }

  return owners;
};

/**
 * Serving mail: each admitted event or ending runs as one turn.
 */
export const makeServe = (
  tx: Tx,
  lanes: LaneSteps,
  incarnations: IncarnationSteps,
  ledger: LedgerSteps,
) => {
  const { incarnationOf } = tx;
  const { viewOf } = lanes;
  const { schedules, apply, context } = incarnations;
  let refusedDuringServe = 0;

  type SystemUnknown = (typeof SYSTEM_UNKNOWN_TAGS)[number];

  const SYSTEM_TAG_BY_NAME: ReadonlyMap<string, SystemUnknown> = new Map(
    SYSTEM_UNKNOWN_TAGS.map((tag) => [tag, tag]),
  );

  // FLOW_STATE_ALLOW_UNKNOWN: unknown payload schema varies by contract and is matched or stored per ending.
  const UNKNOWN_BUILDERS: Readonly<Record<SystemUnknown, (value: unknown) => Unknown>> = {
    StillUnknown: (failure) => Unknown.StillUnknown({ failure }),
    Defect: (value) => Unknown.Defect({ cause: Cause.isCause(value) ? value : Cause.empty }),
    Cancelled: () => Unknown.Cancelled(),
    Restored: () => Unknown.Restored(),
    Interrupted: () => Unknown.Interrupted(),
    StorageFailure: () => Unknown.StorageFailure(),
    Disposed: () => Unknown.Disposed(),
  };

  const systemTagOf = (ending: Pick<Owed, "reason" | "origin" | "value">) =>
    Origin.$match(ending.origin, {
      Outcome: () => Option.none<SystemUnknown>(),
      Placeholder: () => Option.none<SystemUnknown>(),
      Decided: () => Option.fromUndefinedOr(SYSTEM_TAG_BY_NAME.get(ending.reason)),
      ReadBack: () =>
        ending.value === undefined ||
        ending.reason === "StillUnknown" ||
        (ending.reason === "StorageFailure" &&
          Predicate.hasProperty(ending.value, "why") &&
          ending.value.why === "StorageFailure")
          ? Option.fromUndefinedOr(SYSTEM_TAG_BY_NAME.get(ending.reason))
          : Option.none<SystemUnknown>(),
    });

  const unknownTagOf = (ending: Pick<Owed, "reason" | "origin" | "value">) =>
    Option.getOrElse(systemTagOf(ending), () => "Outcome");

  // FLOW_STATE_ALLOW_UNKNOWN: an ending's error or cause payload is carried verbatim inside Unknown.
  const unknownValueOf = (ending: Pick<Owed, "reason" | "origin" | "value">) =>
    Option.match(systemTagOf(ending), {
      onNone: () => Unknown.Outcome({ error: ending.value }),
      onSome: (tag) => UNKNOWN_BUILDERS[tag](ending.value),
    });

  // ── serving mail.
  // RETURN_TYPE: an Option of the operation's mapping, whichever channel selects it.
  const endingMapping = (
    operation: Operation,
    ending: Pick<Owed, "channel" | "reason" | "origin" | "value">,
  ): Option.Option<Mapping> => {
    // The channel picks the mapper: a NotSent never reaches a failure tag of the same name.
    const byChannel = {
      success: () =>
        Operation.$match(operation, {
          Write: (w) => Option.some(w.success),
          Read: (r) => Option.some(r.success),
          Stream: () => Option.none<Mapping>(),
        }),
      notSent: () =>
        Operation.$match(operation, {
          Write: (w) => w.notSent,
          Read: () => Option.none<Mapping>(),
          Stream: () => Option.none<Mapping>(),
        }),
      failure: () => Option.flatten(Option.fromUndefinedOr(operation.failure.get(ending.reason))),
      unknown: () =>
        Operation.$match(operation, {
          Write: (w) => {
            const matched = w.unknown.tags.get(unknownTagOf(ending));

            return matched !== undefined ? matched : w.unknown.otherwise;
          },
          Read: () => Option.none<Mapping>(),
          Stream: () => Option.none<Mapping>(),
        }),
    } as const satisfies Record<Owed["channel"], () => Option.Option<Mapping>>;

    return byChannel[ending.channel]();
  };

  // The depth a late ending is routed from: its owner's nearest surviving ancestor, which is the
  // deepest active state entered before the owner was (0 for the root).
  const depthBelow = (incarnation: Incarnation, owner: ActivationId) =>
    incarnation.activations.filter((a) => a < owner).length;

  // What a turn that ran nothing applies: an ending's row was heard and moved nothing but its
  // lane; a firing's send did not commit; an event applies nothing.
  const ranNothing = (incarnation: Incarnation, trigger: Trigger) =>
    Trigger.$match(trigger, {
      Event: () => undefined,
      Firing: ({ firing }) =>
        void apply(Option.some(incarnation), Change.Settled({ firing, refusal: Option.none() })),
      Ending: ({ row }) => void apply(Option.some(incarnation), Change.Unturned({ row })),
    });

  /**
   * One turn of an incarnation: its trigger's walk, then the change it decided, applied. Returns
   * how an ending's row was heard.
   */
  const turnAt = (
    incarnation: Incarnation,
    tag: string,
    payload: Values,
    trigger: Trigger,
    at: AddressKey,
  ) => {
    const compiled = tx.machines.get(incarnation.actor.machine);

    if (compiled === undefined) return;

    const route = routeOf(trigger);

    // The activations owning pending work, read on the first question of a late turn only.
    let owning = Option.none<ReadonlySet<ActivationId>>();

    const owned = () =>
      Option.getOrElse(owning, () => {
        const read = pendingOwners(tx.lanesOf(incarnation.actor).map(([, lane]) => lane));
        owning = Option.some(read);

        return read;
      });

    const result = runTurn({
      compiled,
      ...scopeOf(incarnation),
      activations: incarnation.activations,
      history: incarnation.history,
      instances: incarnation.instances,
      at,
      tag,
      payload: tx.env.admit(payload),
      asks: NO_ASKS,
      late: Option.isSome(route.late),
      unrepeatable: route.unrepeatable,
      from: Option.match(route.late, {
        onNone: () => incarnation.activations.length,
        onSome: (owner) => depthBelow(incarnation, owner),
      }),
      now: tx.env.now,
      lane: viewOf(incarnation, route.own),
      owns: (activation) => owned().has(activation),
      step: (name, series, attempt) =>
        schedules.stepper(incarnation.actor, name, tx.env.now)(series, attempt),
    });

    const applied = (change: Change) => {
      const done = apply(Option.some(incarnation), change);

      if (Change.$is("Refused")(done)) refusedDuringServe += 1;

      return done;
    };

    return TurnResult.$match(result, {
      Unhandled: () => {
        tx.act(Act.Unhandled({ actor: incarnation.actor, event: tag }));
        ranNothing(incarnation, trigger);

        return "Unhandled" as const;
      },
      Denied: ({ reasons }) => {
        tx.act(Act.Denied({ actor: incarnation.actor, event: tag, reasons }));
        ranNothing(incarnation, trigger);

        return "Denied" as const;
      },
      Refused: ({ code, slot }) => {
        applied(refusalOf(trigger, { code, slot }));

        return "Refused" as const;
      },
      Accepted: ({ turn: decided }) => {
        const done = applied(Change.Turn({ turn: decided, trigger }));

        return Change.$is("Refused")(done) ? ("Refused" as const) : ("Accepted" as const);
      },
    });
  };

  const turn = (incarnation: Incarnation, tag: string, payload: Values, trigger: Trigger) =>
    turnAt(incarnation, tag, payload, trigger, scopeOfTrigger(incarnation, trigger));

  // One try of an owed row: its mapped event's turn, whose applier moves the row. An unmapped row
  // closes as evidence; a mapper that throws refuses the turn.
  const serveEnding = (incarnation: Incarnation, ending: Owed) => {
    const compiled = tx.machines.get(incarnation.actor.machine);
    const operation = compiled?.operations.get(ending.operation);

    const mapping = Option.flatMap(Option.fromUndefinedOr(operation), (op) =>
      endingMapping(op, ending),
    );

    // An instance's ending is heard by the live instance at its address. It is held while that
    // instance is frozen, and an identity's row (a lane's) is held for the next instance there
    // while there is none; a life's row with none there is let go as evidence.
    const instance = Option.fromUndefinedOr(incarnation.instances.get(ending.scope));

    const held = Option.match(instance, {
      onNone: () => Option.isNone(ending.life),
      onSome: (i) => i.status === "Frozen",
    });

    if (ending.scope !== ROOT && held) {
      ledger.frozen(ending.id, ending.actor);

      return;
    }

    const unheard = ending.scope !== ROOT && Option.isNone(instance);

    if (operation === undefined || Option.isNone(mapping) || unheard) {
      ledger.afterTry(ending.id, ending.actor, Heard.Unmapped());

      return;
    }

    const input = Option.getOrElse(ending.input, () => ({}));
    const key = pick(input, operation.keyFields);

    const attempt: Attempt | undefined =
      Operation.$is("Write")(operation) && Option.isSome(ending.attempt)
        ? {
            id: ending.attempt.value,
            operation: operation.name,
            key,
            input,
            retryCount: Option.match(ending.attempted, {
              onNone: () => 0,
              onSome: (a) => a.retryCount,
            }),
            mayHaveApplied: Option.match(ending.attempted, {
              onNone: () => ending.channel === "unknown",
              onSome: (a) => a.mayHaveApplied,
            }),
          }
        : undefined;

    const progress = Option.match(ending.attempted, {
      onNone: () => undefined,
      onSome: (a) => Option.getOrUndefined(a.progress),
    });

    const value = ending.channel === "unknown" ? unknownValueOf(ending) : ending.value;

    const payload = Option.match(mapping.value.from, {
      onNone: () => Result.succeed<Values>({}),
      // FLOW_STATE_ALLOW_UNKNOWN: a throw from an outcome mapper refuses the turn.
      onSome: (from) =>
        callSlot(from, value, {
          input,
          key,
          attempt,
          progress,
          placeholder: Origin.$is("Placeholder")(ending.origin),
        }),
    });

    tx.act(Act.Heard({ row: ending, event: mapping.value.event, actor: incarnation.actor }));

    // An ending is late when the activation it was routed from has been left.
    const late = Route.$match(ending.route, {
      Current: () => Option.none<ActivationId>(),
      From: ({ activation }) =>
        incarnation.activations.includes(activation)
          ? Option.none<ActivationId>()
          : Option.some(activation),
    });

    const trigger = Trigger.Ending({ row: ending, late });

    if (Result.isFailure(payload))
      apply(
        Option.some(incarnation),
        refusalOf(trigger, { code: "InvalidTurn", slot: payload.failure }),
      );
    else turn(incarnation, mapping.value.event, payload.success, trigger);
  };

  const firings = makeFirings(tx, incarnations, (incarnation, schedule, payload, firing) =>
    turn(incarnation, schedule.send, payload, Trigger.Firing({ firing })),
  );

  // A context update: the consumer's providers read again, applied as its `Inputs` change.
  const update = (actor: ActorId) => {
    const incarnation = incarnationOf(actor);

    if (incarnation === undefined) return;

    const read = context.inputsOf(incarnation);

    if (Option.isSome(read)) apply(Option.some(incarnation), Change.Inputs({ read: read.value }));
  };

  const serveOne = (mail: Mail) =>
    Mail.$match(mail, {
      Event: ({ actor, tag, payload, resendable }) => {
        const incarnation = incarnationOf(actor);

        if (incarnation !== undefined)
          turn(incarnation, tag, payload, Trigger.Event({ tag, resendable }));
      },
      Firing: firings.firing,
      Context: ({ actor }) => update(actor),
      Props: ({ actor, patch }) => {
        const incarnation = incarnationOf(actor);

        if (incarnation === undefined) return;

        const read = context.propsOf(incarnation, patch);

        if (Option.isSome(read))
          apply(Option.some(incarnation), Change.Inputs({ read: read.value }));
      },
      Ending: ({ actor, id }) => {
        const incarnation = incarnationOf(actor);

        // A row is in the mailbox only while its identity can hear it; every end suspends it.
        if (incarnation !== undefined) {
          const row = ledger.tried(actor, id);

          if (Option.isSome(row)) serveEnding(incarnation, row.value);
        }
      },
    });

  // One item, then its actor's front mail, in the same call: no other mail, yield or notify falls
  // between a change and the turns that repair it.
  const serve = (mail: Mail) => {
    serveOne(mail);

    for (let front = tx.takeFront(); front.length > 0; front = tx.takeFront())
      for (const event of front) serveOne(event);
  };

  // A context update whose providers have not settled is not taken: its actor is passed over this
  // rotation, and mail behind it stays behind it, so one wave gives one consistent update.
  const passedOver = (key: string) =>
    Option.exists(
      tx.peek(key),
      (mail) => Mail.$is("Context")(mail) && context.settling(mail.actor),
    );

  // Serves one item; returns the mail its turns enqueued, which follows it and the loop guard's
  // chain it follows or starts. Mail enqueued between items follows none.
  const served = (mail: Mail) => {
    tx.serving(mail, serve);
    firings.recheckLanes();

    return tx.takeFresh();
  };

  const drain = () => {
    tx.takeFresh();

    for (let count = 0; count < RuntimeDefaults.drainYield && tx.world().mail.size > 0;) {
      const [key] = tx.world().mail.keys();

      if (key === undefined) return;
      count += 1;

      // One event from the next actor in rotation; then its follow-ups, first, oldest first
      // within each actor.
      if (passedOver(key)) tx.rotate(key);
      else {
        const first = tx.takeOldest(key, "rotate");

        if (first !== undefined) count = followUps(served(first), count);
      }
    }
  };

  // Serves the follow-ups an admitted event started, in the order they were enqueued, until none
  // is left or the step yields; returns how many items the step has served.
  const followUps = (added: ReadonlyArray<Mail>, countBefore: number) => {
    let count = countBefore;
    let chain = added.map((m) => actorKey(m.actor));

    while (chain.length > 0 && count < RuntimeDefaults.drainYield) {
      const [next, ...later] = chain;
      chain = later;

      if (next === undefined || !tx.world().mail.has(next)) continue;
      count += 1;

      if (passedOver(next)) continue;

      const followUp = tx.takeOldest(next, "keep");

      if (followUp !== undefined)
        chain = [...chain, ...served(followUp).map((m) => actorKey(m.actor))];
    }

    return count;
  };

  const deliverStreamTurn: StreamTurnDeliver = (actor, subject, tag, payload) => {
    const beforeRefused = refusedDuringServe;

    type VerdictBox = { value: ReturnType<StreamTurnDeliver> };

    const outcome: VerdictBox = { value: "Accepted" };
    const at = Option.getOrElse(subject, () => ROOT);

    const runDirect = (mail: Mail) => {
      if (!Mail.$is("Event")(mail)) return;

      const incarnation = incarnationOf(mail.actor);

      if (incarnation === undefined) {
        outcome.value = "Stopped";

        return;
      }

      outcome.value =
        turnAt(
          incarnation,
          mail.tag,
          mail.payload,
          Trigger.Event({ tag: mail.tag, resendable: false }),
          at,
        ) ?? "Stopped";

      for (let front = tx.takeFront(); front.length > 0; front = tx.takeFront())
        for (const event of front) serveOne(event);
    };

    const mail = Mail.Event({ actor, tag, payload, chain: Option.none(), resendable: false });

    tx.takeFresh();
    tx.serving(mail, runDirect);
    firings.recheckLanes();
    followUps(tx.takeFresh(), 0);

    if (refusedDuringServe > beforeRefused || outcome.value === "Refused") return "Refused";

    return outcome.value;
  };

  return {
    endingMapping,
    turn,
    serveEnding,
    serve,
    drain,
    deliverStreamTurn,
    recheckLanes: firings.recheckLanes,
  };
};

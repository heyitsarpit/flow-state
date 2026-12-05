import { Option } from "effect";
import type { ApplierParts } from "./apply.ts";
import { Change, ENDS } from "./change.ts";
import type { ContextSteps } from "./context.ts";
import { Act } from "./evidence-of.ts";
import type { Due } from "./schedule-plan.ts";
import { Resolved } from "./turn.ts";
import type { Tx } from "./tx.ts";
import type { Turn } from "./walk-types.ts";
import { type ActorId, type Incarnation, Mail, trackOf } from "./world.ts";

/**
 * The sends of a turn, in walk order.
 */
export const sendsOf = (turn: Turn) =>
  turn.parts.flatMap((part) => part.actions.filter(Resolved.$is("Send")));

/**
 * The applier's mail row: the change's mail: a start's owed context update; a turn's wave to its
 * consumers and its sends, in walk order; an update's reaction events at the front; a returning
 * use's overdue firings; an end's providers released and, when disposed or forgotten, its mailbox
 * dropped.
 */
export const makeMail =
  (
    tx: Tx,
    context: ContextSteps,
    deliver: ApplierParts["deliver"],
    wave: (actor: ActorId) => void,
  ) =>
  (
    change: Change,
    before: Option.Option<Incarnation>,
    after: Option.Option<Incarnation>,
    overdue: ReadonlyArray<Due>,
  ) =>
    Change.$match(change, {
      Begin: () => {
        if (Option.isSome(after) && context.owes(after.value)) tx.owe(after.value.actor);
      },
      Turn: ({ turn }) => {
        if (Option.isSome(after)) {
          const incarnation = after.value;

          if (
            Option.exists(
              before,
              (b) => b.state !== incarnation.state || b.memory !== incarnation.memory,
            )
          )
            wave(incarnation.actor);

          for (const sent of sendsOf(turn))
            deliver(
              sent.actor,
              { tag: sent.tag, payload: sent.payload },
              Option.some(incarnation.actor),
            );
        }
      },
      Refused: () => undefined,
      Unturned: () => undefined,
      Inputs: ({ read }) => {
        if (Option.isSome(after)) {
          const incarnation = after.value;

          tx.front(
            read.events.map((event) =>
              Mail.Event({
                actor: incarnation.actor,
                ...event,
                chain: tx.chainNow(),
                resendable: false,
              }),
            ),
          );
        }
      },
      Lanes: () => undefined,
      Settled: () => undefined,
      Shown: () => undefined,
      Bookmarks: () => undefined,
      Use: () => {
        if (Option.isSome(after)) {
          const incarnation = after.value;

          for (const { slot, tracked, run, scope } of overdue)
            tx.enqueue(
              Mail.Firing({
                actor: incarnation.actor,
                incarnation: incarnation.id,
                scope,
                schedule: slot,
                track: trackOf(slot, tracked.key),
                arming: run.arming,
              }),
            );
        }
      },
      End: ({ how }) => {
        if (Option.isSome(before)) {
          const incarnation = before.value;

          if (ENDS[how._tag].releases) context.unbind(incarnation);

          // An event its mailbox held finds its actor gone: it is unhandled, never dropped unseen.
          if (ENDS[how._tag].dropsMail)
            for (const mail of tx.dropMail(incarnation.actor))
              if (Mail.$is("Event")(mail))
                tx.act(Act.Unhandled({ actor: mail.actor, event: mail.tag }));
        }
      },
    });

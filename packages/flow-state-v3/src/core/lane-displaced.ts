import { Option } from "effect";
import { beatsCancel, cell, type Cue, LaneState, Move } from "./cells.ts";
import type { EntrySteps } from "./entries.ts";
import { Act } from "./evidence-of.ts";
import type { makeMoves } from "./lane-moves.ts";
import type { Tx } from "./tx.ts";
import type { AttemptId } from "./world.ts";

/**
 * Builds the endings of displaced heads for {@link makeLanes}: an Attempt that left its lane to
 * await its call or ticket has not ended, so its optimistic updates move only when it answers or
 * is released on leave. A definite answer on a displaced cancel records that the cancel missed.
 * Its success writes wait for a Story that can order its answer ahead of the interrupt.
 */
export const makeDisplacedEndings = (
  tx: Tx,
  moves: Pick<ReturnType<typeof makeMoves>, "applyDisplaced" | "leaveDisplaced">,
  entries: EntrySteps,
) => {
  const applyDisplaced = (key: string, cue: Cue) => {
    const d = tx.world().displaced.get(key);
    const applied = moves.applyDisplaced(key, cue);

    if (d === undefined || tx.world().displaced.has(key)) return applied;

    if (beatsCancel(d.head.phase, cue))
      tx.act(
        Act.CancelMissed({
          actor: d.actor,
          operation: d.operation,
          attempt: Option.some(d.head.id),
        }),
      );

    const move = cell(LaneState.Head({ head: d.head, queued: 0 }), cue);

    if (Move.$is("Answer")(move)) entries.attemptEnded(d.head.id, move.channel, move.reason);
    else entries.attemptEnded(d.head.id, "notSent", "Cancelled");

    return applied;
  };

  const leaveDisplaced = (key: string) => {
    const d = tx.world().displaced.get(key);
    moves.leaveDisplaced(key);

    if (d !== undefined) entries.attemptEnded(d.head.id, "notSent", "Cancelled");
  };

  // Whether an Attempt awaits its call or ticket off its lane: displaced or stepped aside.
  const awaitingCall = (attempt: AttemptId) => {
    for (const d of tx.world().displaced.values()) if (d.head.id === attempt) return true;

    return false;
  };

  return { applyDisplaced, leaveDisplaced, awaitingCall };
};

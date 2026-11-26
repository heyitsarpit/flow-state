import { Cue, cell, LaneState, Move } from "./cells.ts";
import { type Lane, Phase } from "./world.ts";

/**
 * A lane's state as the table reads it: its head and how many inputs wait behind it.
 */
export const headState = (lane: Lane) =>
  LaneState.Head({ head: lane.head, queued: lane.queue.length });

/**
 * Whether a cue moves a lane: a cell other than `Stay`, read from the one table.
 */
export const cueMoves = (lane: Lane, cue: Cue) => !Move.$is("Stay")(cell(headState(lane), cue));

/**
 * Whether a lane's head is on the wire as the given call, cancelled or not.
 */
export const onWireAs = (lane: Lane, call: string) =>
  Phase.$match(lane.head.phase, {
    Acknowledging: () => false,
    Unsent: () => false,
    Withdrawing: () => false,
    Recapturing: () => false,
    Resending: () => false,
    OnWire: (p) => p.call === call,
    Cancelling: (p) => p.call === call,
    Held: () => false,
  });

/**
 * Whether a lane's head is on the wire.
 */
export const onWire = (lane: Lane) =>
  Phase.$match(lane.head.phase, {
    Acknowledging: () => false,
    Unsent: () => false,
    Withdrawing: () => false,
    Recapturing: () => false,
    Resending: () => false,
    OnWire: () => true,
    Cancelling: () => true,
    Held: () => false,
  });

/**
 * Whether a lane's head awaits a store ticket's answer.
 */
export const awaits = (lane: Lane, ticket: string) =>
  Phase.$match(lane.head.phase, {
    Acknowledging: (p) => p.ticket === ticket,
    Unsent: () => false,
    Withdrawing: (p) => p.ticket === ticket,
    Recapturing: (p) => p.ticket === ticket,
    Resending: () => false,
    OnWire: () => false,
    Cancelling: () => false,
    Held: () => false,
  });

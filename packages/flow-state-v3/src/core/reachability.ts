import { Option } from "effect";
import {
  Abandon,
  Action,
  type Alternative,
  type Compiled,
  type FragmentSlot,
  Guard,
  InternalsId,
  type Level,
  Operation,
  Target,
} from "./compiled.ts";
import { atOrBelow } from "./tree.ts";

/**
 * Static fixed-point reachability snapshot across a compiled machine or fragment.
 */
export type ReachState = {
  readonly leaves: Set<string>;
  readonly levels: Set<string>;
  readonly handledEvents: Set<string>;
  readonly activeOps: Set<string>;
  readonly raises: Map<string, Set<string>>;
  readonly notifies: Set<string>;
  readonly exits: Set<string>;
};

export const altCanFireFromLeaf = (alt: Alternative, leaf: string) =>
  alt.guards.every((g) => !Guard.$is("InState")(g) || atOrBelow(leaf, g.state));

export const endingEventsOfOp = (op: Operation) =>
  Operation.$match(op, {
    Write: ({ success, failure, notSent, unknown }) => {
      const out = Option.toArray(success).map((m) => m.event);

      for (const maybe of failure.values()) if (Option.isSome(maybe)) out.push(maybe.value.event);

      if (Option.isSome(notSent)) out.push(notSent.value.event);

      for (const maybe of unknown.tags.values())
        if (Option.isSome(maybe)) out.push(maybe.value.event);

      if (Option.isSome(unknown.otherwise)) out.push(unknown.otherwise.value.event);

      return out;
    },
    Read: ({ success, failure }) => {
      const out = Option.toArray(success).map((m) => m.event);

      for (const maybe of failure.values()) if (Option.isSome(maybe)) out.push(maybe.value.event);

      return out;
    },
    Stream: ({ value, pages, missed, failure }) => {
      const out: Array<string> = [];

      if (Option.isSome(value)) out.push(value.value.event);

      if (Option.isSome(pages)) out.push(pages.value.event);

      for (const maybe of missed.values()) if (Option.isSome(maybe)) out.push(maybe.value.event);

      for (const maybe of failure.values()) if (Option.isSome(maybe)) out.push(maybe.value.event);

      return out;
    },
  });

export const levelsForLeaf = (compiled: Compiled, leaf: string) => {
  const levels: Array<readonly [string, Level]> = [["", compiled.root]];

  for (const p of compiled.states.get(leaf)?.chain ?? []) {
    const n = compiled.states.get(p);

    if (n !== undefined) levels.push([p, n.on]);
  }

  return levels;
};

const addTargetLeaves = (compiled: Compiled, target: Target, into: Set<string>) =>
  Target.$match(target, {
    State: ({ path }) => {
      const node = compiled.states.get(path);

      if (node !== undefined) into.add(node.leaf);
    },
    History: ({ path }) => {
      for (const [leaf, node] of compiled.states) {
        if (node.children.length === 0 && atOrBelow(leaf, path)) into.add(leaf);
      }
    },
  });

const seedEventsOf = (
  compiled: Compiled,
  activeLevels: ReadonlySet<string>,
  activeOps: ReadonlySet<string>,
  externalEvents: Option.Option<ReadonlySet<string>>,
) => {
  const triggers = new Set<string>();

  Option.match(externalEvents, {
    onSome: (raised) => {
      for (const ev of raised) triggers.add(ev);
    },
    onNone: () => {
      for (const [tag, entry] of compiled.events) if (entry.public) triggers.add(tag);
    },
  });

  for (const r of compiled[InternalsId].reactions) triggers.add(r.event.event);

  for (const r of compiled[InternalsId].propReactions) triggers.add(r.event.event);

  for (const sched of compiled.rootSchedules) triggers.add(sched.send);

  for (const lvlPath of activeLevels) {
    for (const sched of compiled.states.get(lvlPath)?.schedules ?? []) triggers.add(sched.send);
  }

  for (const opName of activeOps) {
    const op = compiled.operations.get(opName);

    if (op !== undefined) for (const ev of endingEventsOfOp(op)) triggers.add(ev);
  }

  return triggers;
};

const collectActivePlacements = (
  compiled: Compiled,
  activeLevels: ReadonlySet<string>,
  activeOps: Set<string>,
) => {
  for (const p of compiled.rootPlacements) activeOps.add(p.operation);

  for (const lvlPath of activeLevels) {
    for (const p of compiled.states.get(lvlPath)?.placements ?? []) activeOps.add(p.operation);
  }
};

const activatedOpOf = Action.$match({
  Commit: ({ operation }) => Option.some(operation),
  Lookup: ({ operation }) => Option.some(operation),
  Retry: ({ operation }) => Option.some(operation),
  Cancel: () => Option.none(),
  Refetch: () => Option.none(),
  Bookmark: () => Option.none(),
  Invalidate: () => Option.none(),
  Clear: () => Option.none(),
  Send: () => Option.none(),
});

const recordAltActions = (alt: Alternative, state: ReachState) => {
  let changed = false;

  for (const action of alt.actions) {
    const op = activatedOpOf(action);

    if (Option.isSome(op) && !state.activeOps.has(op.value)) {
      state.activeOps.add(op.value);
      changed = true;
    }
  }

  return changed;
};

const recordAltRaisesAndNotifies = (alt: Alternative, state: ReachState) => {
  let changed = false;

  for (const r of alt.raises) {
    const set = state.raises.get(r.slot) ?? new Set<string>();

    if (!set.has(r.event)) {
      set.add(r.event);
      state.raises.set(r.slot, set);
      changed = true;
    }
  }

  for (const n of alt.notifies) {
    if (!state.notifies.has(n.callback)) {
      state.notifies.add(n.callback);
      changed = true;
    }
  }

  return changed;
};

const recordAlternative = (compiled: Compiled, alt: Alternative, state: ReachState) => {
  let changed = recordAltActions(alt, state);

  if (recordAltRaisesAndNotifies(alt, state)) changed = true;

  if (Option.isSome(alt.exit) && !state.exits.has(alt.exit.value.exit)) {
    state.exits.add(alt.exit.value.exit);
    changed = true;
  }

  if (Option.isSome(alt.target)) {
    const prevSize = state.leaves.size;

    addTargetLeaves(compiled, alt.target.value, state.leaves);

    if (state.leaves.size > prevSize) changed = true;
  }

  return changed;
};

const fireLevelAlts = (
  compiled: Compiled,
  leaf: string,
  tag: string,
  alts: ReadonlyArray<Alternative>,
  state: ReachState,
) => {
  let changed = false;

  for (const alt of alts) {
    if (!altCanFireFromLeaf(alt, leaf)) continue;

    if (!state.handledEvents.has(tag)) {
      state.handledEvents.add(tag);
      changed = true;
    }

    if (recordAlternative(compiled, alt, state)) changed = true;
  }

  return changed;
};

const expandLeaf = (
  compiled: Compiled,
  leaf: string,
  triggers: ReadonlySet<string>,
  state: ReachState,
) => {
  let changed = false;

  for (const [, level] of levelsForLeaf(compiled, leaf)) {
    for (const [tag, alts] of level) {
      if (triggers.has(tag) && fireLevelAlts(compiled, leaf, tag, alts, state)) changed = true;
    }
  }

  return changed;
};

const fireCallbackOnLeaves = (
  compiled: Compiled,
  slotAt: string,
  cbAlts: ReadonlyArray<Alternative>,
  state: ReachState,
) => {
  let changed = false;

  for (const leaf of state.leaves) {
    if (slotAt !== "" && !atOrBelow(leaf, slotAt)) continue;

    for (const alt of cbAlts) {
      if (altCanFireFromLeaf(alt, leaf) && recordAlternative(compiled, alt, state)) changed = true;
    }
  }

  return changed;
};

const applySlotCallbacks = (
  compiled: Compiled,
  slot: FragmentSlot,
  notifies: ReadonlySet<string>,
  state: ReachState,
) => {
  let changed = false;

  for (const [cbName, cbAlts] of slot.callbacks) {
    if (notifies.has(cbName) && fireCallbackOnLeaves(compiled, slot.at, cbAlts, state)) {
      changed = true;
    }
  }

  return changed;
};

const applySlotExits = (
  compiled: Compiled,
  slot: FragmentSlot,
  exits: ReadonlySet<string>,
  state: ReachState,
) => {
  let changed = false;

  for (const [exitName, exitAlts] of slot.exits) {
    if (exits.has(exitName) && fireCallbackOnLeaves(compiled, slot.at, exitAlts, state)) {
      changed = true;
    }
  }

  return changed;
};

const slotCanAbandon = (slot: FragmentSlot) =>
  Option.isSome(slot.each) || Option.isSome(slot.reset) || (slot.at !== "" && !slot.resumable);

/**
 * Merges a placed fragment's reachable `notify` callbacks with `whenAbandoned` `Abandon.Notify`
 * ports when the host placement can abandon the slot (`each`, `resetOn`, or non-resumable `Left`).
 */
export const slotEffectiveNotifies = (
  slot: FragmentSlot,
  subNotifies: ReadonlySet<string>,
  canAbandon: boolean,
) => {
  if (!canAbandon || Option.isNone(slot.fragment.fragment)) return subNotifies;

  const abandoned = slot.fragment.fragment.value.abandoned;

  if (abandoned.length === 0) return subNotifies;

  const merged = new Set(subNotifies);

  for (const item of abandoned) {
    if (Abandon.$is("Notify")(item)) merged.add(item.notify.callback);
  }

  return merged;
};

// RETURN_TYPE: mutual recursion with computeReachability prevents automatic inference.
const expandSlotCallbacks = (compiled: Compiled, state: ReachState): boolean => {
  let changed = false;

  for (const slot of compiled.slots) {
    if (slot.at !== "" && !state.levels.has(slot.at)) continue;

    const subReach = computeReachability(
      slot.fragment,
      Option.some(state.raises.get(slot.name) ?? new Set<string>()),
    );

    const notifies = slotEffectiveNotifies(slot, subReach.notifies, slotCanAbandon(slot));

    if (applySlotCallbacks(compiled, slot, notifies, state)) changed = true;

    if (applySlotExits(compiled, slot, subReach.exits, state)) changed = true;
  }

  return changed;
};

const advanceReachabilityStep = (
  compiled: Compiled,
  state: ReachState,
  externalEvents: Option.Option<ReadonlySet<string>>,
) => {
  for (const leaf of state.leaves) {
    for (const p of compiled.states.get(leaf)?.chain ?? []) state.levels.add(p);
  }

  const opSizeBefore = state.activeOps.size;

  collectActivePlacements(compiled, state.levels, state.activeOps);

  const opsAdded = state.activeOps.size > opSizeBefore;
  const triggers = seedEventsOf(compiled, state.levels, state.activeOps, externalEvents);
  const cbAdded = expandSlotCallbacks(compiled, state);

  let leafAdded = false;

  for (const leaf of state.leaves) {
    if (expandLeaf(compiled, leaf, triggers, state)) leafAdded = true;
  }

  return opsAdded || cbAdded || leafAdded;
};

/**
 * Computes the static fixed-point reachability of leaves, handled events, active operations, and
 * slot raises on a compiled machine or fragment.
 */
// RETURN_TYPE: mutual recursion with expandSlotCallbacks prevents automatic return inference.
export const computeReachability = (
  compiled: Compiled,
  externalEvents: Option.Option<ReadonlySet<string>> = Option.none(),
): ReachState => {
  const initialNode = compiled.states.get(compiled.initial);

  const state: ReachState = {
    leaves: new Set<string>(initialNode === undefined ? [""] : [initialNode.leaf]),
    levels: new Set<string>([""]),
    handledEvents: new Set<string>(),
    activeOps: new Set<string>(),
    raises: new Map<string, Set<string>>(),
    notifies: new Set<string>(),
    exits: new Set<string>(),
  };

  while (advanceReachabilityStep(compiled, state, externalEvents)) {
    // fixed point iteration continues until no new state, op, or callback propagates
  }

  return state;
};

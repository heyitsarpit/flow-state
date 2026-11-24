import { Brand, Option, Predicate, Result } from "effect";
import type { Alternative, EventEntry, FragmentSlot, Values } from "./compiled.ts";
import {
  type AddressKey,
  addressKey,
  type Facts,
  type Instance,
  InstanceStep,
  type Repair,
  ROOT,
  reconcile,
  tells,
} from "./instances.ts";
import { startedOf } from "./instance-steps.ts";
import { type Move, moveOf } from "./tree.ts";
import type { View, Visited } from "./walk-record.ts";
import type { TurnInput } from "./walk-types.ts";
import type { RefusedCode } from "./vocabulary.ts";
import type { ActivationId } from "./world.ts";

/**
 * Why a turn is refused: its code and the slot whose callback or rule refused it.
 */
export type Refusal = { readonly code: RefusedCode; readonly slot: string };

/**
 * The walk's one accumulator, owned by `runTurn` for one call: the instances as the walk sees them
 * (live, ended with the count of parts walked before its end, each started one's first memory),
 * each scope's memory after its patches and the site that wrote each key, each scope's changer, the parts in walk order, the instance steps, the
 * instances owed their `whenAbandoned`, the copies a raise skipped, the lists repaired, the
 * subroutines whose own exit was taken, and the refusal (the first stands).
 */
export type Walking = {
  readonly input: TurnInput;
  readonly root: View;
  readonly live: Map<AddressKey, Instance>;
  readonly ended: Map<AddressKey, Instance>;
  readonly endedAt: Map<AddressKey, number>;
  readonly firsts: Map<AddressKey, Values>;
  readonly after: Map<AddressKey, Values>;
  readonly writers: Map<AddressKey, Map<string, string>>;
  readonly changers: Map<AddressKey, Visited>;
  readonly parts: Array<Visited>;
  readonly steps: Array<InstanceStep>;
  readonly owed: Array<Instance>;
  readonly skipped: Array<AddressKey>;
  readonly repaired: Map<AddressKey, Repair>;
  readonly exits: Array<AddressKey>;
  readonly refusals: Array<Refusal>;
};

// The id a started instance has in the walk's view: `apply` mints its real one.
const UNMINTED = Brand.nominal<ActivationId>()(0);

/**
 * A walk's accumulator before its source's part.
 */
export const walking = (input: TurnInput) =>
  ({
    input,
    root: {
      key: ROOT,
      compiled: input.compiled,
      state: input.state,
      activations: input.activations,
      history: input.history,
      before: input.memory,
      context: input.context,
      props: input.props,
      copy: {},
      slot: Option.none(),
      host: ROOT,
    },
    live: new Map(input.instances),
    ended: new Map(),
    endedAt: new Map(),
    firsts: new Map(),
    after: new Map([[ROOT, input.memory]]),
    writers: new Map(),
    changers: new Map(),
    parts: [],
    steps: [],
    owed: [],
    skipped: [],
    repaired: new Map(),
    exits: [],
    refusals: [],
  }) satisfies Walking;

/**
 * Refuses the turn, unless it is refused already: the first refusal stands (W13).
 */
export const refuse = (w: Walking, code: RefusedCode, slot: string) => {
  if (w.refusals.length === 0) w.refusals.push({ code, slot });
};

/**
 * Whether the turn is still walking.
 */
export const walkingOn = (w: Walking) => w.refusals.length === 0;

/**
 * A scope's memory so far: written, started, stored, or as it ended.
 */
export const memoryOf = (w: Walking, key: AddressKey) =>
  w.after.get(key) ??
  w.firsts.get(key) ??
  w.live.get(key)?.memory ??
  w.ended.get(key)?.memory ??
  {};

// Each host list's items by the text of their `by` field, the first item of each text, kept by the
// list and the field: an admitted list is replaced, never changed in place, so a list keeps its index.
const listIndexes = new WeakMap<
  ReadonlyArray<Values[string]>,
  Map<string, ReadonlyMap<string, Values[string]>>
>();

// A list's items by the text of a field, the first item of each text, as `find` meets them.
const indexBy = (list: ReadonlyArray<Values[string]>, by: string) => {
  const byText = new Map<string, Values[string]>();

  for (const item of list)
    if (Predicate.hasProperty(item, by) && !byText.has(String(item[by])))
      byText.set(String(item[by]), item);

  return byText;
};

/**
 * A list's item whose `by` field reads as `key`, the first such: the list's index, built once per
 * list and field.
 */
export const listItem = (list: ReadonlyArray<Values[string]>, by: string, key: string) => {
  const byField = listIndexes.get(list) ?? new Map<string, ReadonlyMap<string, Values[string]>>();
  listIndexes.set(list, byField);
  const index = byField.get(by) ?? indexBy(list, by);
  byField.set(by, index);

  return Option.fromUndefinedOr(index.get(key));
};

/**
 * A copy's entry of its host's list found by scanning the list: the first item whose `by` field
 * reads as the copy's key. The oracle {@link itemIn}'s index answers as.
 */
export const scannedItemIn = (slot: FragmentSlot, memory: Values, key: string) =>
  Option.flatMap(slot.each, (each) => {
    const list = memory[each.of];

    return Array.isArray(list)
      ? Option.fromUndefinedOr<Values[string]>(
          list.find((item) =>
            Option.exists(
              each.by,
              (by) => Predicate.hasProperty(item, by) && String(item[by]) === key,
            ),
          ),
        )
      : itemIn(slot, memory, key);
  });

/**
 * A copy's entry of its host's list, read from the host's memory.
 */
export const itemIn = (slot: FragmentSlot, memory: Values, key: string) =>
  Option.flatMap(slot.each, (each) => {
    const list = memory[each.of];

    if (Array.isArray(list)) return Option.flatMap(each.by, (by) => listItem(list, by, key));

    return Predicate.isObject(list) && Predicate.hasProperty(list, key)
      ? Option.some<Values[string]>(list[key])
      : Option.none<Values[string]>();
  });

/**
 * A scope's view: the root, a live or started instance, or one the turn ended (whose memory its
 * own `whenAbandoned` mappers still read).
 */
export const viewOf = (w: Walking, key: AddressKey) => {
  if (key === ROOT) return Option.some(w.root);

  return Option.map(Option.fromUndefinedOr(w.live.get(key) ?? w.ended.get(key)), (instance) =>
    viewIn(w, instance, w.firsts.get(key) ?? instance.memory),
  );
};

/**
 * An instance the turn ended, as its own `whenAbandoned` mappers read it: its memory as it ended,
 * though a new instance may have started at its address.
 */
export const endedViewOf = (w: Walking, key: AddressKey) =>
  Option.map(Option.fromUndefinedOr(w.ended.get(key)), (instance) =>
    viewIn(w, instance, instance.memory),
  );

// An instance's scope, with its before memory.
const viewIn = (w: Walking, instance: Instance, before: Values) => {
  const key = instance.at;

  {
    const host = addressKey(instance.address.slice(0, -1));
    const copyKey = instance.address.at(-1)?.key ?? Option.none();

    return {
      key,
      compiled: instance.slot.fragment,
      state: instance.state,
      activations: instance.activations,
      history: instance.history,
      before,
      context: {},
      props: {},
      copy: Option.match(copyKey, {
        onNone: () => ({}),
        onSome: (k) => ({
          key: k,
          item: Option.getOrUndefined(itemIn(instance.slot, memoryOf(w, host), k)),
        }),
      }),
      slot: Option.some(instance.slot),
      host,
    } satisfies View;
  }
};

/**
 * A site's view of its scope: the before memory with the keys it wrote earlier in this turn.
 */
export const folded = (w: Walking, view: View, site: string) => {
  const mine = [...(w.writers.get(view.key) ?? [])]
    .filter(([, by]) => by === site)
    .map(([field]) => field);

  if (mine.length === 0) return view.before;

  const now = memoryOf(w, view.key);

  return { ...view.before, ...Object.fromEntries(mine.map((f) => [f, now[f]])) };
};

/**
 * A port of a slot's fragment: its payload's Schema, and the host's filling of it, none when the
 * host left it unfilled.
 */
export type Port = {
  readonly check: Option.Option<EventEntry>;
  readonly filling: Option.Option<ReadonlyArray<Alternative>>;
};

/**
 * A slot's exit or callback port, by name.
 */
export const portOf = (slot: FragmentSlot, kind: "exits" | "callbacks", name: string) =>
  ({
    check: Option.flatMap(slot.fragment.fragment, (f) =>
      kind === "exits"
        ? Option.fromUndefinedOr(f.exits.get(name))
        : Option.map(Option.fromUndefinedOr(f.callbacks.get(name)), (c) => c.entry),
    ),
    filling: Option.fromUndefinedOr(slot[kind].get(name)),
  }) satisfies Port;

// A scope's chain with its activations, as its control holds it.
const linksOf = (view: View) =>
  (view.compiled.states.get(view.state)?.chain ?? []).map((path, i) => ({
    path,
    activation: Option.fromUndefinedOr(view.activations[i]),
  }));

// A scope's chain after a move: its kept states with their activations, the entered ones none.
const movedLinks = (view: View, move: Move) => {
  const kept = (view.compiled.states.get(view.state)?.chain ?? []).length - move.exits.length;

  return (view.compiled.states.get(move.leaf)?.chain ?? []).map((path, i) => ({
    path,
    activation:
      i < kept ? Option.fromUndefinedOr(view.activations[i]) : Option.none<ActivationId>(),
  }));
};

// The facts as they stand: each scope's chain before the walk at W0, after its changer's move in
// the rounds; its memory so far; the subroutine whose own exit was taken.
const factsOf = (w: Walking, moved: boolean) =>
  ({
    chainOf: (key) =>
      Option.match(viewOf(w, key), {
        onNone: () => [],
        onSome: (view) => {
          const changer = w.changers.get(key);

          if (!moved || changer === undefined) return linksOf(view);

          return Option.match(changer.alternative.target, {
            onNone: () => linksOf(view),
            onSome: (target) =>
              movedLinks(
                view,
                moveOf(view.compiled, view.state, changer.handler, target, view.history),
              ),
          });
        },
      }),
    memoryOf: (key) => Option.some(memoryOf(w, key)),
    exited: Option.fromUndefinedOr(w.exits.at(-1)),
  }) satisfies Facts;

// A frozen or thawed instance in the walk's view, only in the stable round.
const restatus = (
  w: Walking,
  step: InstanceStep,
  at: AddressKey,
  status: Instance["status"],
  stable: boolean,
) => {
  const instance = w.live.get(at);

  if (stable && instance !== undefined) {
    w.live.set(at, { ...instance, status });
    w.steps.push(step);
  }

  return false;
};

// One step of a reconcile applied to the walk's view: an end always, a start when asked, a
// freeze or thaw only in the stable round. Returns whether it ended an instance.
const applied = (w: Walking, step: InstanceStep, stable: boolean, starts: boolean) =>
  InstanceStep.$match(step, {
    End: ({ at, cause }) => {
      const instance = w.live.get(at);

      if (instance === undefined) return false;

      const memory = memoryOf(w, at);

      w.live.delete(at);
      w.ended.set(at, { ...instance, memory });
      w.endedAt.set(at, w.parts.length);
      w.after.delete(at);
      w.writers.delete(at);
      w.changers.delete(at);
      w.steps.push(step);

      if (tells(cause)) w.owed.push(instance);

      return true;
    },
    Start: (start) => {
      if (starts) {
        w.live.set(
          start.at,
          startedOf(start, { id: UNMINTED, activations: [], place: start.place }),
        );
        w.firsts.set(start.at, start.first);
        w.steps.push(step);
      }

      return false;
    },
    Freeze: ({ at }) => restatus(w, step, at, "Frozen", stable),
    Thaw: ({ at }) => restatus(w, step, at, "Live", stable),
  });

/**
 * One reconcile applied to the walk's view (W0, a round, or the stable round). Returns whether it
 * ended an instance; a list read, reset value or input filler that throws refuses (W7).
 */
export const settle = (w: Walking, moved: boolean, stable: boolean, starts: boolean) => {
  if (!walkingOn(w)) return false;

  const reconciled = reconcile(w.input.compiled, w.live, factsOf(w, moved));

  if (Result.isFailure(reconciled)) {
    refuse(w, "Defect", reconciled.failure);

    return false;
  }

  for (const repair of reconciled.success.repairs) w.repaired.set(repair.address, repair);

  return reconciled.success.steps
    .map((step) => applied(w, step, stable, starts))
    .some((endedOne) => endedOne);
};

import { Option, Predicate } from "effect";
import type { SavedSchedules, SavedTimer } from "../core/record-shape.ts";
import type { Values } from "../core/compiled.ts";
import { Arming, timersIn, Timing, type Tracked, valueOf } from "../core/timers.ts";
import { byCodeUnits, type Incarnation } from "../core/world.ts";
import type { AnyDefinition, KeyOfDecl, ReasonOfDecl } from "../definition.ts";
import type { Parts } from "../derive.ts";

/**
 * One armed timer as a snapshot shows it: `{ dueAt }` while it runs, `{ left, pausedBy }` while its
 * pause reasons `R` hold it, never both. Times are Runtime Clock milliseconds.
 */
export type TimerView<R extends string = string> =
  | { readonly dueAt: number }
  | { readonly left: number; readonly pausedBy: ReadonlyArray<R> };

/**
 * A snapshot's armed timers typed by the definition's declaration: each declared schedule by name,
 * a keyed one as a list of its declared key with its timer, pausedBy its declared reasons.
 */
export type TimersOf<D extends AnyDefinition> = {
  readonly [N in keyof Parts<D>["Schedules"]]?: [KeyOfDecl<Parts<D>["Schedules"][N]>] extends [
    undefined,
  ]
    ? TimerView<ReasonOfDecl<Parts<D>["Schedules"][N]>>
    : ReadonlyArray<
        { readonly key: KeyOfDecl<Parts<D>["Schedules"][N]> } & TimerView<
          ReasonOfDecl<Parts<D>["Schedules"][N]>
        >
      >;
};

/**
 * A snapshot's armed timers by schedule name: a keyed schedule's as a list in key order, each with
 * its key. A schedule with no armed timer is absent.
 */
export type Timers = Readonly<
  Record<string, TimerView | ReadonlyArray<{ readonly key: Values } & TimerView>>
>;

const liveViewOf = (tracked: Tracked) =>
  Arming.$is("Armed")(tracked.arming)
    ? Option.some<TimerView>(
        Timing.$match(tracked.arming.run.timing, {
          Due: ({ dueAt }) => ({ dueAt }),
          Held: ({ left }) => ({ left, pausedBy: valueOf(tracked.reasons) }),
        }),
      )
    : Option.none<TimerView>();

const savedViewOf = (saved: SavedTimer) => {
  switch (saved.arming._tag) {
    case "Due":
      return Option.some<TimerView>({ dueAt: saved.arming.dueAt });
    case "Held":
      return Option.some<TimerView>({ left: saved.arming.left, pausedBy: saved.reasons ?? [] });
    case "Idle":
    case "Refused":
      return Option.none<TimerView>();
  }
};

type KeyedView = { readonly key: Values } & TimerView;

type Shown = TimerView | ReadonlyArray<KeyedView>;

const mergeTimerView = (prev: TimerView, next: TimerView) => {
  if ("dueAt" in prev && "dueAt" in next) return prev.dueAt <= next.dueAt ? prev : next;

  if ("left" in prev && "left" in next)
    return {
      left: Math.min(prev.left, next.left),
      pausedBy: [...new Set([...prev.pausedBy, ...next.pausedBy])],
    };

  if ("dueAt" in next) return next;

  return prev;
};

// RETURN_TYPE: a type guard narrows Shown to its keyed list form.
const isKeyedList = (shown: Shown): shown is ReadonlyArray<KeyedView> => Array.isArray(shown);

// RETURN_TYPE: merges keyed lists or timer views into the shared Shown union.
const mergeShown = (prev: Shown, next: Shown): Shown => {
  if (isKeyedList(prev) && isKeyedList(next)) return [...prev, ...next];

  if (!isKeyedList(prev) && !isKeyedList(next)) return mergeTimerView(prev, next);

  return next;
};

const shownBy = (entries: ReadonlyArray<readonly [string, Option.Option<Shown>]>) => {
  const merged = new Map<string, Shown>();

  for (const [name, shown] of entries)
    if (Option.isSome(shown)) {
      const existing = merged.get(name);
      merged.set(name, existing === undefined ? shown.value : mergeShown(existing, shown.value));
    }

  return Object.fromEntries(
    [...merged.entries()].toSorted(([a], [b]) => byCodeUnits(a, b)),
  ) satisfies Timers;
};

const listed = (views: ReadonlyArray<KeyedView>) =>
  views.length === 0 ? Option.none<Shown>() : Option.some<Shown>(views);

const scheduleNameOf = (slot: string) => {
  const base = slot.endsWith(".schedule") ? slot.slice(0, -".schedule".length) : slot;
  const dot = base.lastIndexOf(".");

  return dot >= 0 ? base.slice(dot + 1) : base;
};

/**
 * The armed timers of a live incarnation, keyed ones in key order.
 */
export const liveTimersOf = (incarnation: Incarnation) =>
  shownBy(
    [...incarnation.schedules].map(([slot, scheduled]) => {
      const name = scheduleNameOf(slot);

      if (scheduled._tag === "Single") return [name, liveViewOf(scheduled.timer)] as const;

      const views = timersIn(scheduled).flatMap((tracked) =>
        Option.toArray(
          Option.map(Option.all([tracked.key, liveViewOf(tracked)]), ([key, view]) => ({
            key: key.value,
            ...view,
          })),
        ),
      );

      return [name, listed(views)] as const;
    }),
  );

// FLOW_STATE_ALLOW_UNKNOWN: a saved key is JSON; a snapshot of a resting record shows it as saved.
const keyValuesOf = (key: unknown) =>
  Predicate.isReadonlyObject(key) ? { ...key } : ({} satisfies Values);

const savedShownOf = (entry: SavedTimer | ReadonlyArray<SavedTimer>) => {
  if (!isList(entry)) return savedViewOf(entry);

  return listed(
    entry.flatMap((saved) =>
      Option.toArray(
        Option.map(savedViewOf(saved), (view) => ({ key: keyValuesOf(saved.key), ...view })),
      ),
    ),
  );
};

// FLOW_STATE_ALLOW_UNKNOWN: a saved entry, one timer or a keyed list.
// RETURN_TYPE: a type guard states the type it narrows to.
const isList = (entry: unknown): entry is ReadonlyArray<SavedTimer> => Array.isArray(entry);

/**
 * The armed timers of a saved record, keyed ones in key order.
 */
export const savedTimersOf = (saved: SavedSchedules) =>
  shownBy(
    Object.values(saved)
      .flatMap((byName) => Object.entries(byName))
      .map(([name, entry]) => [name, savedShownOf(entry)] as const),
  );

/**
 * Empty timers map when no schedule is armed.
 */
export const NO_TIMERS: Timers = {};

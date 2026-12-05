import { Option, Predicate } from "effect";
import type { Broken, Rule, Step, TabOpen } from "../src/host/testing/index.ts";

const tabOpenKey = (tab: TabOpen) => `${tab.name}:${String(tab.open)}`;

const actorIdText = (actor: { readonly machine: string; readonly name: string }) =>
  `${actor.machine}/${actor.name}`;

// RETURN_TYPE: preserves generic rule literal R across broken records without widening to string.
const makeBroken = <R extends string>(
  rule: R,
  step: number,
  tab: TabOpen,
  at: string,
  summary: string,
): Broken<R> => ({ rule, step, tab, at, evidence: [], summary });

/**
 * Enforces per-snapshot selector failure caching (`React O5`).
 */
export const selectorFailureCached: Rule<"React O5"> = {
  rule: "React O5",
  broken: (run) => {
    const found: Array<Broken<"React O5">> = [];
    const seenByOpen = new Map<string, Set<string>>();

    for (const ev of run.trace.events) {
      if (!Predicate.isTagged(ev.record, "SelectorThrow")) continue;

      const rec = ev.record;
      const actor = actorIdText(rec.actor);
      const key = tabOpenKey(ev.tab);
      const seen = seenByOpen.get(key) ?? new Set<string>();
      seenByOpen.set(key, seen);

      const pair = `${actor}\0${String(rec.selector)}\0${String(rec.snapshot)}`;
      const push = (msg: string) => found.push(makeBroken("React O5", ev.step, ev.tab, actor, msg));

      if (!rec.cached) {
        if (seen.has(pair))
          push(
            `React O5: selector #${String(rec.selector)} re-executed uncached on snapshot #${String(rec.snapshot)} of ${actor}`,
          );
        else seen.add(pair);
      } else if (!seen.has(pair)) {
        push(
          `React O5: selector #${String(rec.selector)} reported cached throw before initial failure on snapshot #${String(rec.snapshot)} of ${actor}`,
        );
      }
    }

    return found;
  },
};

type TabClockState = { readonly clocks: Map<string, number>; readonly frozen: Set<string> };

const TAB_CLOCK_ACTIONS: Partial<
  Record<Step["_tag"], (name: string, now: number, state: TabClockState) => void>
> = {
  openTab: (name, now, { clocks, frozen }) => {
    frozen.delete(name);
    clocks.set(name, now);
  },
  reload: (name, now, { clocks, frozen }) => {
    frozen.delete(name);
    clocks.set(name, now);
  },
  closeTab: (name, _now, { clocks, frozen }) => {
    frozen.delete(name);
    clocks.delete(name);
  },
  freeze: (name, now, { clocks, frozen }) => {
    clocks.set(name, now);
    frozen.add(name);
  },
  resume: (name, now, { clocks, frozen }) => {
    frozen.delete(name);

    if (!clocks.has(name)) clocks.set(name, now);
  },
};

const syncTabClocksAtStep = (step: Step, worldNow: number, state: TabClockState) => {
  for (const name of state.clocks.keys())
    if (!state.frozen.has(name)) state.clocks.set(name, worldNow);

  if (!state.frozen.has("main")) state.clocks.set("main", worldNow);

  if ("tab" in step) TAB_CLOCK_ACTIONS[step._tag]?.(step.tab.name, worldNow, state);
};

/**
 * Enforces virtual Runtime Clock fidelity on committed `useNow` reads (`React O4`).
 */
export const useNowVirtualClock: Rule<"React O4"> = {
  rule: "React O4",
  broken: (run) => {
    const found: Array<Broken<"React O4">> = [];
    const tabClocks: TabClockState = { clocks: new Map(), frozen: new Set() };
    let lastStepNow = Option.none<number>();

    for (const ev of run.trace.events) {
      if (Predicate.isTagged(ev.record, "Step")) {
        lastStepNow = Option.some(ev.now);
        syncTabClocksAtStep(ev.record.step, ev.now, tabClocks);
        continue;
      }

      if (!Predicate.isTagged(ev.record, "Commit")) continue;

      const stepStartNow =
        tabClocks.clocks.get(ev.tab.name) ?? Option.getOrElse(lastStepNow, () => ev.now);

      const bad = ev.record.nowReads.find(
        (read) =>
          !Number.isFinite(read) || (read !== ev.now && (read <= stepStartNow || read > ev.now)),
      );

      if (bad !== undefined) {
        const msg = `React O4: useNow committed ${String(bad)} when virtual clock was ${String(ev.now)}`;
        found.push(makeBroken("React O4", ev.step, ev.tab, "useNow", msg));
      }
    }

    return found;
  },
};

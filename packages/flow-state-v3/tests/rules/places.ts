import { Option } from "effect";
import { Evidence, StepData } from "../../src/host/internals.ts";
import type { StoryRun } from "../../src/host/testing/index.ts";
import { TraceRecord } from "../../src/host/trace.ts";
import { nameOf } from "./deliveries.ts";

/**
 * Where an evidence record sits in a run's trace: its open, numbered across every tab in the order
 * the opens first appear, and its sequence.
 */
export type Place = { readonly open: number; readonly sequence: number };

type TabOpenOf = StoryRun["trace"]["events"][number]["tab"];

// Each tab numbers its own opens; a run's opens are numbered across its tabs as they appear, so a
// later number is a later open whichever tab it is in.
const ordersOf = new WeakMap<StoryRun, Map<string, number>>();

/**
 * The number of a tab's open across a run's tabs, in the order the opens first appear in its trace.
 */
export const openOrder = (run: StoryRun, tab: TabOpenOf) => {
  const order =
    ordersOf.get(run) ??
    run.trace.events.reduce((seen, e) => {
      const key = `${e.tab.name}:${String(e.tab.open)}`;

      if (!seen.has(key)) seen.set(key, seen.size + 1);

      return seen;
    }, new Map<string, number>());

  ordersOf.set(run, order);

  return order.get(`${tab.name}:${String(tab.open)}`) ?? 0;
};

/**
 * Each evidence record's place, in evidence order.
 */
export const placesOf = (run: StoryRun) =>
  run.trace.events.flatMap((e) =>
    TraceRecord.$is("Runtime")(e.record)
      ? [{ open: openOrder(run, e.tab), sequence: e.sequence }]
      : [],
  );

// Each open's landed batches, in trace order: each one's sequence and its keys without their kind.
type Landed = Map<number, Array<{ readonly sequence: number; readonly keys: Array<string> }>>;

const landedOf = (run: StoryRun) => {
  const landed: Landed = new Map();

  for (const e of run.trace.events)
    if (TraceRecord.$is("Write")(e.record) && e.record.status === "landed") {
      const open = openOrder(run, e.tab);
      const batches = landed.get(open) ?? [];
      landed.set(open, batches);
      batches.push({
        sequence: e.sequence,
        keys: e.record.keys.map((k) => k.split("/").slice(1).join("/")),
      });
    }

  return landed;
};

// Per run, read once: its landed batches, and the latest landed batch of an open carrying an
// actor's records.
const savedOf = new WeakMap<
  StoryRun,
  { readonly landed: Landed; readonly latest: Map<string, number> }
>();

const latestLanded = (run: StoryRun, open: number, actor: string) => {
  const saved = savedOf.get(run) ?? { landed: landedOf(run), latest: new Map<string, number>() };
  savedOf.set(run, saved);
  const key = `${open}|${actor}`;
  const found = saved.latest.get(key);

  if (found !== undefined) return found;

  const batches = saved.landed.get(open) ?? [];
  const latest = batches.findLast((b) => b.keys.some((k) => k.startsWith(actor)))?.sequence ?? -1;
  saved.latest.set(key, latest);

  return latest;
};

// Whether what the record at `at` changed for an actor was saved before its open ended: a batch of
// the same open, issued after it and carrying one of that actor's records, landed.
const savedAfter = (run: StoryRun, places: ReadonlyArray<Place>, at: number, actor: string) =>
  Option.exists(
    Option.fromUndefinedOr(places[at]),
    (place) => latestLanded(run, place.open, actor) > place.sequence,
  );

/**
 * Whether the record at `later` still knows what the record at `at` did for an actor: it comes from
 * the same open of the tab, or from a later open after that was saved. A crash forgets only what
 * was never saved (WriteAhead I21).
 */
export const knownAt = (
  run: StoryRun,
  places: ReadonlyArray<Place>,
  at: number,
  later: number,
  actor: string,
) => places[at]?.open === places[later]?.open || savedAfter(run, places, at, actor);

const stepOfEvidence = (run: StoryRun) => {
  const steps: Array<number> = [];
  let step = -1;

  for (const e of run.trace.events) {
    if (TraceRecord.$is("Step")(e.record)) step = e.record.index;

    if (TraceRecord.$is("Runtime")(e.record)) steps.push(step);
  }

  return steps;
};

/**
 * The Ended records made at a boot, which derives what the store owes (Records R16), or at their
 * actor's start (a return or an adoption): after that actor's Incarnated record within the same
 * step.
 */
export const atStart = (run: StoryRun) => {
  const steps = stepOfEvidence(run);
  const found = new Set<number>();
  const started = new Map<string, number>();

  for (const [at, e] of run.evidence.entries()) {
    const step = steps[at] ?? -1;

    if (Evidence.$is("Incarnated")(e)) started.set(nameOf(e.actor), step);

    if (
      Evidence.$is("Ended")(e) &&
      (started.get(nameOf(e.actor)) === step || StepData.$is("reload")(run.steps[step]))
    )
      found.add(at);
  }

  return found;
};

import { Effect, Formatter, Option } from "effect";
import { expect, it } from "vite-plus/test";
import { manifests } from "../../fixtures/index.ts";
import {
  type Batch,
  forkReloads,
  type Reload,
  Step,
  StoryFailed,
  type Scripted,
  type StoryRun,
  type TabLife,
  type WorldWord,
} from "../../src/host/testing/index.ts";
import { pageMove } from "../../src/host/internals.ts";
import {
  awaits,
  closes,
  explained,
  opens,
  recordedBefore,
  skippable,
  slotOf,
  wordsOf,
} from "./skips.ts";
import { switchedOn } from "../switches.ts";
import { breachesOf } from "./rules.ts";
import { instanceRules } from "./instances.ts";
import { oracles } from "./oracles.ts";

/**
 * Every Story of every fixture, the stress Stories included.
 */
export const fixtureStories: ReadonlyArray<Scripted<string>> = manifests.flatMap((m) =>
  Object.values(m.stories),
);

// The step each storage arming word (hold or refuse) is used at: the store arms its next write
// with the oldest word given before it, so the n-th write after a word takes it. A word no write
// took is absent.
const usedAt = (story: Scripted<string>, batches: ReadonlyArray<Batch>) => {
  const armed = wordsOf(story).filter(
    ({ word }) => word._tag === "storage" && (word.word === "hold" || word.word === "refuse"),
  );

  const used = new Map<number, number>();
  let next = 0;

  for (const batch of batches) {
    const word = armed[next];

    if (word !== undefined && word.n <= batch.step) {
      used.set(word.n, batch.step);
      next += 1;
    }
  }

  return used;
};

// Each hold paired with the release that answers it, oldest first per endpoint or the store. A
// reload also ends a storage hold whose write was issued before it, landing or aborting that
// write; a hold no write has taken yet stays armed across the reload.
const windowsOf = (story: Scripted<string>, batches: ReadonlyArray<Batch>) => {
  const open = new Map<string, Array<number>>();
  const used = usedAt(story, batches);

  const answered = (word: WorldWord, n: number) => {
    const slot = slotOf(word);

    if (opens(word)) open.set(slot, [...(open.get(slot) ?? []), n]);
    const held = closes(word) ? open.get(slot)?.shift() : undefined;

    return held === undefined ? [] : [[held, n, slot] as const];
  };

  return story.steps.flatMap((step, n) => {
    if (step._tag === "world") return step.words.flatMap((word) => answered(word, n));

    if (step._tag !== "reload") return [];
    const holds = open.get("storage") ?? [];
    const ended = holds.filter((from) => (used.get(from) ?? n) < n);
    open.set(
      "storage",
      holds.filter((from) => !ended.includes(from)),
    );

    return ended.map((from) => [from, n, "storage"] as const);
  });
};

/**
 * Whether a reload at position `at` of a Story falls inside a hold window: after a hold and no
 * later than the release that answers it (a wire hold to its endpoint's release or lose, oldest
 * first; a storage hold to a storage release or refuseHeld, or to the reload that ends the write it held). The
 * Story's own run's batches tell when each storage hold was taken.
 */
export const inHoldWindow = (story: Scripted<string>, batches: ReadonlyArray<Batch>) => {
  const windows = windowsOf(story, batches);

  return (at: number) => windows.some(([from, to]) => from < at && at <= to);
};

// How a word that finds nothing held names a slot.
const nameOfSlot = (slot: string) => (slot === "storage" ? "the store" : slot);

/**
 * What a reload at position `at` of a Story may find gone: the held slots of the hold windows it
 * falls in, each as a word acting on it names it when nothing is held there (`the store`, or a
 * server's endpoint).
 */
export const heldSlotsAt = (story: Scripted<string>, batches: ReadonlyArray<Batch>) => {
  const windows = windowsOf(story, batches);

  return (at: number) =>
    new Set(
      windows.flatMap(([from, to, slot]) => (from < at && at <= to ? [nameOfSlot(slot)] : [])),
    );
};

/**
 * How many of a Story's first steps run while the tab a reload reloads is open: a `closeTab` of it
 * closes it for good, so a reload of it is judged only before that step.
 */
export const openFor = (story: Scripted<string>, reload: Reload) => {
  const closed = story.steps.findIndex((s) => s._tag === "closeTab" && s.tab === reload.tab);

  return closed === -1 ? story.steps.length : closed;
};

/** Which reload positions of a Story a sweep covers, by index. */
export type Positions = (at: number) => boolean;

const every: Positions = () => true;

/**
 * The reload positions of a Story a reload may make it skip: those inside a window from a hold to
 * the release that answers it (a wire hold to its endpoint's release or lose, oldest first; a
 * storage hold to a storage release or the reload that ends the held write), where the reload aborts
 * what the release then finds missing.
 * A reload that attaches nothing may also come before any hold, drop or refuse, or after a wire
 * hold no release answers, which the app, never woken, may then not use. A reload anywhere else
 * must run, so a skip is judged by its position, not counted.
 */
export const skipBound = (
  story: Scripted<string>,
  batches: ReadonlyArray<Batch>,
  reattach: boolean,
  positions: Positions = every,
) => {
  const held = inHoldWindow(story, batches);

  const lastWord = Math.max(
    -1,
    ...wordsOf(story).flatMap(({ word, n }) => (awaits(word) ? [n] : [])),
  );

  const unanswered = firstUnanswered(story);

  // A reload after a lock was lost takes the default tab's lock again, so the Story's later lost
  // locks may find another tab not holding it.
  const firstLost = wordsOf(story).find(({ word }) => word._tag === "lockLost")?.n ?? Infinity;

  return new Set(
    Array.from({ length: story.steps.length + 1 }, (_, at) => at).filter(
      (at) =>
        positions(at) &&
        (held(at) ||
          at > firstLost ||
          (!reattach && (at <= lastWord || unanswered.some((from) => from < at)))),
    ),
  );
};

// The steps of wire holds no release or lose of the Story answers: an app no reload wakes may
// never make the call such a hold waits for, at any later position.
const firstUnanswered = (story: Scripted<string>) => {
  const open = new Map<string, Array<number>>();

  for (const { word, n } of wordsOf(story)) {
    const slot = slotOf(word);

    if (word._tag === "wire" && opens(word)) open.set(slot, [...(open.get(slot) ?? []), n]);
    else if (closes(word)) open.get(slot)?.shift();
  }

  return [...open.values()].flat();
};

type Variant =
  | { readonly kind: "ran"; readonly run: StoryRun }
  | {
      readonly kind: "skipped";
      readonly problem: string;
      readonly recorded: Option.Option<StoryRun>;
    }
  | { readonly kind: "faulted"; readonly fault: string };

// FLOW_STATE_ALLOW_UNKNOWN: a rejected run's reason is untyped until it is matched.
const faultOf = (story: Scripted<string>, steps: ReadonlyArray<Step>) => (fault: unknown) =>
  fault instanceof StoryFailed && skippable(fault)
    ? ({
        kind: "skipped",
        problem: fault.problem,
        recorded: recordedBefore(story, steps),
      } satisfies Variant)
    : ({ kind: "faulted", fault: String(fault) } satisfies Variant);

const nameAt = (story: Scripted<string>, at: number) => `${story.id} with a reload at ${at}`;

// The instance rules (Changes I1, I2, I3, I8, I10, I11) on a reload variant: a reload brings each
// instance back as it was, so they hold at every position as on the Story's own run.
const instanceBreachesOf = (run: StoryRun) =>
  instanceRules(oracles).flatMap((rule) => rule.breaches(run));

/**
 * A skipped variant's verdict: the breaches of the run it recorded before the fault that stopped
 * it, so a skip never hides what the reload broke first.
 */
export const judgedSkip = (
  story: Scripted<string>,
  at: number,
  recorded: StoryRun,
  problem = "",
) => ({
  at,
  skipped: true,
  problem,
  failed: [...breachesOf(recorded), ...instanceBreachesOf(recorded)].map(
    (b) => `${nameAt(story, at)}: ${b}`,
  ),
});

// What the variant at position `at` adds to the sweep: a skip with what it recorded first, or the
// breaches and faults it shows.
const judgedVariant = (story: Scripted<string>, at: number, variant: Variant) => {
  const name = nameAt(story, at);

  if (variant.kind === "skipped")
    return Option.match(variant.recorded, {
      onNone: () => ({ at, skipped: true, problem: variant.problem, failed: [] }),
      onSome: (recorded) => judgedSkip(story, at, recorded, variant.problem),
    });

  if (variant.kind === "faulted")
    return { at, skipped: false, problem: "", failed: [`${name}: ${variant.fault}`] };
  const silent = variant.run.evidence.length === 0 ? [`${name}: no evidence`] : [];

  return {
    at,
    skipped: false,
    problem: "",
    failed: [
      ...[...breachesOf(variant.run), ...instanceBreachesOf(variant.run)].map(
        (b) => `${name}: ${b}`,
      ),
      ...silent,
    ],
  };
};

type Judged = ReturnType<typeof judgedVariant>;

/**
 * A Story's reload sweep in one mode: each position's verdict in order, and the Story's own run,
 * or why it failed.
 */
export type Swept = {
  readonly verdicts: ReadonlyArray<Judged>;
  readonly own:
    | { readonly kind: "ran"; readonly run: StoryRun }
    | { readonly kind: "failed"; readonly fault: string };
};

// The machines whose actors a reload brings back as they were: every fixture app's persisted ones.
const persisted = new Set(
  manifests.flatMap((m) =>
    Object.values(m.app.machines).flatMap((entry) => {
      const made = "machine" in entry ? entry.machine : entry;

      return made.definition.persist ? [made.definition.id] : [];
    }),
  ),
);

/**
 * Whether a reload may change what a Story's emits step states: the reload attaches nothing, so no
 * actor wakes for it, or the step's actor is local, made again from fresh memory, or of a machine
 * that is not persisted, which a reload starts over. A persisted actor the reload attaches again
 * keeps its emits steps compared (Changes I14).
 */
export const startsOver = (step: Step, reload: Reload) =>
  step._tag === "emits" &&
  (!reload.reattach || step.actor.name.startsWith("~") || !persisted.has(step.actor.machine));

// The page words that move a tab's life and leave it open; the tab table says where each goes.
const MOVES = ["hide", "show", "freeze", "resume"] as const;

// RETURN_TYPE: a type guard, which inference does not give.
const isMove = (tag: Step["_tag"]): tag is (typeof MOVES)[number] =>
  MOVES.some((move) => move === tag);

/**
 * A reload opens its page shown (Host R17): the Story's later page words for that tab were written
 * for the page's old life, so a variant keeps each one only where it moves the reloaded page's life
 * as it stands (a show of a shown page, or a resume of a page never frozen, is left out), until the
 * Story reloads or closes the tab itself.
 */
export const shownAfterReload = (steps: ReadonlyArray<Step>, reload: Reload) => {
  let life: TabLife = "Shown";
  let own = true;

  return steps.filter((step) => {
    if (!own || !("tab" in step) || step.tab !== reload.tab) return true;

    if (step._tag === "reload") life = "Shown";

    if (step._tag === "closeTab") own = false;

    if (!isMove(step._tag)) return true;

    const to = pageMove(step._tag, life);

    if (Option.isNone(to)) return false;
    life = to.value;

    return true;
  });
};

// A variant's steps after its reload, without the emits steps the reload may change; the emit run
// rule judges every variant's emits.
const afterReload = (story: Scripted<string>, at: number, reload: Reload) =>
  shownAfterReload(
    story.steps.slice(at).filter((step) => !startsOver(step, reload)),
    reload,
  );

// The cut right after the reload lets Restore I1 judge every position.
const reloaded = Step.checkpoint({ name: "~reloaded" });

/**
 * The replay form: each position runs the Story from boot with the reload inserted, so a sweep
 * replays every step before it again.
 */
// RETURN_TYPE: the Swept contract both forms give, so their verdicts compare position by position.
export const replayed = async (
  story: Scripted<string>,
  reload: Reload,
  positions: Positions = every,
): Promise<Swept> => {
  const verdicts: Array<Judged> = [];

  for (let at = 0; at <= openFor(story, reload); at += 1) {
    if (!positions(at)) continue;

    const steps = [
      ...story.steps.slice(0, at),
      reload,
      reloaded,
      ...afterReload(story, at, reload),
    ];

    // oxlint-disable-next-line no-await-in-loop -- one run at a time: each variant is its own world
    const variant = await story
      .run({ steps })
      .then((run) => ({ kind: "ran", run }) satisfies Variant, faultOf(story, steps));

    verdicts.push(judgedVariant(story, at, variant));
  }

  return story.run().then(
    (run) => ({ verdicts, own: { kind: "ran", run } }),
    // FLOW_STATE_ALLOW_UNKNOWN: a rejected run's reason is untyped until it is matched.
    (fault: unknown) => ({ verdicts, own: { kind: "failed", fault: String(fault) } }),
  );
};

/**
 * The forked form: the Story runs once, and each position's reload forks from the world saved
 * there, the same run the replay form gives.
 */
// RETURN_TYPE: the Swept contract both forms give, so their verdicts compare position by position.
export const forked = (
  story: Scripted<string>,
  reload: Reload,
  positions: Positions = every,
): Promise<Swept> => {
  const verdicts: Array<Judged> = [];
  const open = openFor(story, reload);

  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- a sweep runs its forks at the test's edge, one Story at a time
  return Effect.runPromise(
    forkReloads(story, (at, fork) =>
      positions(at) && at <= open
        ? fork(reload, [reloaded, ...afterReload(story, at, reload)]).pipe(
            Effect.match({
              onSuccess: (run) => ({ kind: "ran", run }) satisfies Variant,
              onFailure: faultOf(story, [
                ...story.steps.slice(0, at),
                reload,
                reloaded,
                ...afterReload(story, at, reload),
              ]),
            }),
            Effect.map((variant) => void verdicts.push(judgedVariant(story, at, variant))),
          )
        : Effect.void,
    ).pipe(
      Effect.match({
        onSuccess: (run) => ({ verdicts, own: { kind: "ran", run } }) satisfies Swept,
        onFailure: (fault) =>
          ({ verdicts, own: { kind: "failed", fault: String(fault) } }) satisfies Swept,
      }),
    ),
  );
};

/**
 * Where two sweeps of one Story differ: each position whose verdict differs, the number of
 * positions, and the own run's outcome. A Story whose own run failed is swept only up to the step
 * that failed, so then only the positions both reached are compared.
 */
export const differences = (story: Scripted<string>, a: Swept, b: Swept) => {
  const same = (x: Judged, y: Judged) =>
    x.skipped === y.skipped && x.failed.join("\n") === y.failed.join("\n");

  const ownOf = (s: Swept) => (s.own.kind === "ran" ? "ran" : s.own.fault);

  const positions = a.verdicts.flatMap((x, n) => {
    const y = b.verdicts[n];

    return y === undefined || same(x, y)
      ? []
      : [`${story.id} at ${x.at}: ${Formatter.format(x)} against ${Formatter.format(y)}`];
  });

  const counts =
    a.own.kind === "ran" && b.own.kind === "ran" && a.verdicts.length !== b.verdicts.length
      ? [`${story.id}: ${a.verdicts.length} positions against ${b.verdicts.length}`]
      : [];

  const own =
    ownOf(a) === ownOf(b) ? [] : [`${story.id}'s own run: ${ownOf(a)} against ${ownOf(b)}`];

  return [...positions, ...counts, ...own];
};

// The sweep forks each position from the world saved there. FLOW_REPLAY_SWEEP=true turns the
// replay form back on: each position is replayed from boot and judged, and the sweep
// fails wherever the forked form's verdict differs from it.
const replay = switchedOn("FLOW_REPLAY_SWEEP");

/**
 * Runs every fixture Story with a reload inserted at every step, under the run rules, and returns
 * the breaches, per Story the variants skipped beyond its bound, and under FLOW_REPLAY_SWEEP where
 * the forked and replayed forms differ.
 */
export const sweep = async (
  stories: ReadonlyArray<Scripted<string>>,
  reattach: boolean,
  inflight: "abort" | "land" = "abort",
  positions: Positions = every,
) => {
  const reload = Step.reload({ reattach, inflight });
  const failed: Array<string> = [];
  const overBound: Array<string> = [];
  const differ: Array<string> = [];
  let variants = 0;
  let skipped = 0;

  for (const story of stories) {
    // oxlint-disable-next-line no-await-in-loop -- one Story at a time: each sweep is its own world
    const fork = await forked(story, reload, positions);
    // oxlint-disable-next-line no-await-in-loop -- one Story at a time: each sweep is its own world
    const counted = replay ? await replayed(story, reload, positions) : fork;

    if (replay) differ.push(...differences(story, fork, counted));
    const skips = counted.verdicts.filter((v) => v.skipped);
    variants += counted.verdicts.length;
    skipped += skips.length;
    failed.push(...counted.verdicts.flatMap((v) => v.failed));

    if (counted.own.kind === "failed") failed.push(`${story.id}'s own run: ${counted.own.fault}`);
    else {
      const bound = skipBound(story, counted.own.run.end.records.batches, reattach, positions);

      const outside = skips
        .filter((v) => !bound.has(v.at) && !explained(story, v.at, v.problem, reattach))
        .map((v) => `${v.at} (${v.problem})`);

      if (outside.length > 0)
        overBound.push(
          `${story.id}: skipped at ${outside.join(", ")}, outside its hold windows and unexplained by a later word`,
        );
    }
  }

  return { variants, skipped, failed, overBound, differ };
};

/**
 * The sweep's assertions: no breach, no Story skipping past its bound, and most variants run.
 */
export const swept = (result: Awaited<ReturnType<typeof sweep>>) => {
  expect(result.differ).toEqual([]);
  expect(result.failed).toEqual([]);
  expect(result.overBound).toEqual([]);
  expect(result.variants).toBeGreaterThan(result.skipped);
};

// A load Story (`<app>/load-...`): hundreds of fragment copies over hundreds of steps, swept by its
// own app's reload test at sampled positions (`tests/fragments.ts#sweptClean`), never here.
const sweepable = fixtureStories.filter((s) => !s.id.includes("/load-"));

// The rest's Stories whose sweep alone outlasts a rest shard's limit: swept in the stress run, at
// every position in all three modes, by a file of their own.
const LONG = new Set(["player/group-replays"]);

/**
 * The stress Stories, which are long enough to need a sweep of their own, and the rest; the load
 * Stories are left to their own apps' sweeps. `long` is the part of the rest whose reload sweep runs
 * in the stress run (`sweepShard("long", ...)`); every other check of the rest still runs it.
 */
export const slices = {
  stress: sweepable.filter((s) => s.id.includes("stress")),
  rest: sweepable.filter((s) => !s.id.includes("stress")),
  long: sweepable.filter((s) => LONG.has(s.id)),
};

/**
 * The items shard `shard` of `of` covers, so the shards take about the same work: the costliest
 * item first, each given to the shard with the least cost so far. Every item lands in exactly one
 * shard, and the choice is deterministic.
 */
export const shardOf = <T>(
  items: ReadonlyArray<T>,
  cost: (item: T) => number,
  shard: number,
  of: number,
) => {
  const load = Array.from({ length: of }, () => 0);
  const sized = items.map((item) => ({ item, cost: cost(item), owner: 0 }));

  for (const entry of sized.toSorted((a, b) => b.cost - a.cost)) {
    const least = load.indexOf(Math.min(...load));

    entry.owner = least;
    load[least] = (load[least] ?? 0) + entry.cost;
  }

  return sized.filter((entry) => entry.owner === shard).map((entry) => entry.item);
};

/** A Story's sweep cost: a run's work grows with its steps, and a sweep runs one at every position. */
export const sweepCost = (story: Scripted<string>) => (story.steps.length + 1) ** 2;

/** The three reload sweeps: a reload that restores held writes, lands them, or attaches nothing. */
export type SweepMode = "abort" | "land" | "unattached";

/**
 * One shard of the reload sweeps under the modes given, all three by default. The rest's shards
 * split its Stories by `sweepCost`. The stress shards each sweep every stress Story at every
 * `of`-th position, since one stress Story's sweep can outlast a shard's whole limit and its cost
 * by steps alone underrates it. Across the shards every Story runs at every position once per
 * mode.
 */
export const sweepShard = (
  scope: "rest" | "stress" | "long",
  shard: number,
  of: number,
  ms: number,
  modes: ReadonlyArray<SweepMode> = ["abort", "land", "unattached"],
) => {
  const mine = {
    rest: () =>
      shardOf(
        slices.rest.filter((s) => !slices.long.includes(s)),
        sweepCost,
        shard,
        of,
      ),
    stress: () => slices.stress,
    long: () => slices.long,
  }[scope]();

  const positions: Positions = scope === "stress" ? (at) => at % of === shard : every;

  const stories = {
    rest: "every fixture Story but the stress and long ones",
    stress: "every stress Story",
    long: `the long Stories (${[...LONG].join(", ")})`,
  }[scope];

  const titles: Record<SweepMode, string> = {
    abort: `a reload at every step of ${stories} breaks no rule`,
    land: `a reload that lands every held write unheard, at every step of ${stories}, breaks no rule`,
    unattached: `a reload that attaches nothing, at every step of ${stories}, breaks no rule`,
  };

  const runs: Record<SweepMode, () => ReturnType<typeof sweep>> = {
    abort: () => sweep(mine, true, "abort", positions),
    land: () => sweep(mine, true, "land", positions),
    unattached: () => sweep(mine, false, "abort", positions),
  };

  for (const mode of modes)
    it(
      titles[mode],
      async () => {
        const result = await runs[mode]();
        swept(result);

        // A long Story is swept whole here: one variant at every position, each run or skipped.
        if (scope === "long")
          expect(result.variants).toBe(
            slices.long.reduce((n, story) => n + story.steps.length + 1, 0),
          );
      },
      ms,
    );
};

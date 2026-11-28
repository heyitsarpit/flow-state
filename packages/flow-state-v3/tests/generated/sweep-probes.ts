import { Formatter } from "effect";
import { manifests } from "../../fixtures/index.ts";
import { Evidence, StepData, WorldWord } from "../../src/host/internals.ts";
import type { Samples, Step, StoryRun } from "../../src/host/testing/index.ts";

/**
 * The seeds the sequence rows pass: they read the sequences only, so `stopAt` is empty and no seed
 * drives the cells, which `tests/generated/pairs.ts` checks.
 */
export const seeds = Array.from({ length: 20 }, (_, n) => n + 1);

/**
 * Every pairs entry whose identities persist, with its Reach.
 */
export const persistedPairs = manifests.flatMap((m) => m.pairs).filter((p) => p.reach.persisted);

/**
 * A property that breaks nothing and notes whether any run it judges matches `test`: the rows read
 * what the sweep reached from the runs it judged, walking each run's own steps and evidence, never
 * a label the sweep reports about itself.
 */
export const probe = (test: (run: StoryRun) => boolean) => {
  const seen = { matched: false };

  return {
    seen,
    property: {
      rule: "Probe R0",
      broken: (run: StoryRun) => {
        seen.matched ||= test(run);

        return [];
      },
    },
  };
};

const isHold = (step: Step) =>
  StepData.$is("world")(step) &&
  step.words.some(
    (w) =>
      (WorldWord.$is("wire")(w) && w.word === "hold") ||
      (WorldWord.$is("storage")(w) && w.word === "hold"),
  );

const isRelease = (step: Step) =>
  StepData.$is("world")(step) &&
  step.words.some(
    (w) =>
      (WorldWord.$is("wire")(w) && (w.word === "release" || w.word === "lose")) ||
      (WorldWord.$is("storage")(w) && (w.word === "release" || w.word === "refuseHeld")),
  );

// The steps after the last hold with no release after it: what ran while something was out.
const whileHeld = (steps: ReadonlyArray<Step>) =>
  steps.reduce<{ readonly out: boolean; readonly during: ReadonlyArray<Step> }>(
    ({ out, during }, step) => {
      if (isHold(step)) return { out: true, during: [] };

      if (isRelease(step)) return { out: false, during: [] };

      return { out, during: out ? [...during, step] : during };
    },
    { out: false, during: [] },
  ).during;

const keyOf = (actor: { readonly machine: string; readonly name: string }) =>
  `${actor.machine}/${actor.name}`;

/**
 * Actors R21: an actor forgotten while a call or a batch is held.
 */
export const forgetWithHoldOut = (run: StoryRun) =>
  whileHeld(run.steps).some((s) => StepData.$is("dispose")(s) && s.how === "forget");

/**
 * Runtime life L5: two sends to one actor while the first's answer is held.
 */
export const sendsWhileHeld = (run: StoryRun) => {
  const sends = whileHeld(run.steps).flatMap((s) =>
    StepData.$is("send")(s) ? [keyOf(s.actor)] : [],
  );

  return sends.some((k, n) => sends.indexOf(k) !== n);
};

/**
 * Runtime life S6: a consumer and its provider disposed in the given order, the provider read from
 * the samples' own wiring.
 */
export const disposedInOrder =
  (samples: Samples, order: "child first" | "parent first") => (run: StoryRun) => {
    const disposed = run.steps.flatMap((s) => (StepData.$is("dispose")(s) ? [keyOf(s.actor)] : []));

    return samples.actors.some(({ actor, context }) =>
      [...context.values()]
        .flatMap((slots) => [...slots.values()])
        .some((provider) => {
          const child = disposed.indexOf(keyOf(actor));
          const parent = disposed.indexOf(keyOf(provider));

          return (
            child >= 0 && parent >= 0 && (order === "child first" ? child < parent : parent < child)
          );
        }),
    );
  };

/**
 * Changes I1: a host's first publication already shows its instances, so it started with its
 * children in one step.
 */
export const hostStartsWithChildren = (run: StoryRun) =>
  run.evidence.some(
    (e) => Evidence.$is("Published")(e) && e.why === "Begin" && e.instances.length > 0,
  );

/**
 * The most distinct lane keys the run minted Attempts under for one operation.
 */
export const keysPerOperation = (runs: ReadonlyArray<StoryRun>) => {
  const keys = new Map<string, Set<string>>();

  for (const run of runs)
    for (const e of run.evidence)
      if (Evidence.$is("Minted")(e))
        keys.set(
          e.operation,
          (keys.get(e.operation) ?? new Set()).add(Formatter.formatJson(e.key)),
        );

  return Math.max(0, ...[...keys.values()].map((k) => k.size));
};

import { Option } from "effect";
import type { Image, StoryRun, TabOpen } from "../../src/host/testing/index.ts";
import type { Rule } from "./rules.ts";

// The committed-prefix run rules (Records I4, I20): what the store holds is the image of one
// committed cut of one owner's history. Restore is the sequence sweep's lookup; the write-ahead
// clause is WriteAhead I15's rule.

const openOf = (tab: TabOpen) => `${tab.name} open ${tab.open}`;

// A boot report keeps a key when its reason says kept or dormant, whatever its code: Kept(Structure)
// and Kept(Name) report other codes than RecordKept, and every kept fate withholds the key.
const keeps = (reason: string) => reason.startsWith("kept") || reason.startsWith("dormant");

// A key's owner text, as the record keys name it.
const ownerText = (actor: { readonly machine: string; readonly name: string }) =>
  `${actor.machine}/${actor.name.replaceAll("%", "%25").replaceAll("/", "%2F").replaceAll("|", "%7C")}`;

// The record keys of each identity a step forgot, with the step: its forget removes them in a
// batch, the one way a kept key leaves besides the store's clear.
const forgotten = (run: StoryRun) =>
  run.steps.flatMap((step, n) =>
    step._tag === "dispose" && step.how === "forget"
      ? [`actor/${ownerText(step.actor)}`, `work/${ownerText(step.actor)}`].map(
          (key) => [key, n] as const,
        )
      : [],
  );

// The keys each open's boot kept, by open.
const keptByOpen = (run: StoryRun) => {
  const kept = new Map<string, Set<string>>();

  const reports = run.trace.events.flatMap(({ tab, record }) =>
    record._tag === "Runtime" &&
    record.evidence._tag === "Reported" &&
    keeps(record.evidence.reason)
      ? Option.toArray(record.evidence.record).map((key) => [openOf(tab), key] as const)
      : [],
  );

  for (const [open, key] of reports) kept.set(open, (kept.get(open) ?? new Set()).add(key));

  return kept;
};

/**
 * Records I4: a key an open's boot kept (or found dormant) is never written or removed by a landed
 * batch of that open; it leaves only by a forget: its identity's, which removes it in a batch, or
 * the Runtime's, the store's clear.
 */
export const keptBytesKept: Rule = {
  rule: "Records I4",
  breaches: (run) => {
    const kept = keptByOpen(run);
    const forgets = forgotten(run);

    return run.end.records.batches.flatMap((batch) => {
      const own =
        batch.status === "landed" ? (kept.get(openOf(batch.tab)) ?? new Set<string>()) : new Set();

      return (
        [
          ...batch.keys.filter((k) => own.has(k)).map((k) => ["writes", k] as const),
          ...batch.removes.filter((k) => own.has(k)).map((k) => ["removes", k] as const),
        ]
          .filter(([, key]) => !forgets.some(([gone, n]) => gone === key && n <= batch.step))
          // A legacy key (a lane or owed record of an older format) is removed by the work write
          // that replaces it.
          .filter(([, key]) => !(/^(lane|owed)\//u.test(key) && batch.removes.includes(key)))
          .map(
            ([how, key]) =>
              `Records I4: the batch of step ${batch.step} ${how} ${key}, which the boot of ${openOf(batch.tab)} kept`,
          )
      );
    });
  },
};

const sameRecords = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>) =>
  a.size === b.size && [...a].every(([key, text]) => b.get(key) === text);

// Whether a step leaves the store holding what no cut of the World wrote: another release's write
// or a damaged disk (a put or a mutation), or a dishonest word (a wipe, a death that lost what it
// acknowledged).
const foreign = (step: StoryRun["steps"][number]) =>
  (step._tag === "world" &&
    step.words.some(
      (w) =>
        w._tag === "stored" || w._tag === "mutated" || (w._tag === "storage" && w.word === "wipe"),
    )) ||
  ((step._tag === "reload" || step._tag === "closeTab") && step.lostAcked !== undefined);

// Whether an image is judged: only before the first foreign or dishonest word. Past it the store
// holds records no cut of this World wrote (another release's format, carried parts, legacy keys),
// which a capture rewrites only as their identities change.
const judged = (run: StoryRun) => {
  const first = run.steps.findIndex(foreign);

  return (image: Image) => first < 0 || image.step <= first;
};

/**
 * Records I20 (image): at every quiescent step the store holds the image of one cut the World
 * committed so far, or of none yet (an empty scope).
 */
export const storeIsAnImage: Rule = {
  rule: "Records I20 (image)",
  breaches: (run) => {
    const images = run.end.records.images;
    const honest = judged(run);

    return images.flatMap((at, n) => {
      const cuts = [new Map<string, string>(), ...images.slice(0, n + 1).map((i) => i.image)];

      return honest(at) && !cuts.some((cut) => sameRecords(cut, at.stored))
        ? [`Records I20 (image): at step ${at.step} the store holds the image of no committed cut`]
        : [];
    });
  },
};

/**
 * Records I20 (forget): a forget answered done leaves the scope empty, and no batch of its epoch
 * lands after it.
 */
export const forgetEndsEpoch: Rule = {
  rule: "Records I20 (forget)",
  breaches: (run) =>
    run.end.records.clears.flatMap((clear) =>
      Option.match(clear.answered, {
        onNone: () => [],
        onSome: (done) =>
          run.end.records.batches
            .filter(
              (b) =>
                b.status === "landed" &&
                Option.exists(b.answered, (at) => at > done) &&
                openOf(b.tab) === openOf(clear.tab),
            )
            .map(
              (b) =>
                `Records I20 (forget): the batch of step ${b.step} landed after the forget answered at step ${done}`,
            ),
      }),
    ),
};

// Whether a step starts progress again: a death that lost what the store acknowledged, or a wipe.
const dishonest = (step: StoryRun["steps"][number]) =>
  ((step._tag === "reload" || step._tag === "closeTab") && step.lostAcked !== undefined) ||
  (step._tag === "world" && step.words.some((w) => w._tag === "storage" && w.word === "wipe"));

/**
 * Records I20 (progress): over an honest store the cut the store holds never moves back: each
 * quiescent step's store is the image of a cut no earlier than the one before it held. A death that
 * lost acknowledged batches, or a wipe, starts it again.
 */
export const prefixMovesOn: Rule = {
  rule: "Records I20 (progress)",
  breaches: (run) => {
    const images = run.end.records.images;
    const resets = run.steps.flatMap((step, n) => (dishonest(step) ? [n] : []));
    let held = -1;

    return images.flatMap((at, n) => {
      const since = images[n - 1]?.step ?? 0;

      if (resets.some((r) => r >= since && r < at.step)) held = -1;
      const cut = images.slice(0, n + 1).findLastIndex((i) => sameRecords(i.image, at.stored));

      if (cut < 0) return [];
      const back = cut < held;
      held = Math.max(held, cut);

      return back
        ? [
            `Records I20 (progress): at step ${at.step} the store moved back to the cut of step ${images[cut]?.step ?? 0}`,
          ]
        : [];
    });
  },
};

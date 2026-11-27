import { Option, Result } from "effect";
import { runFrom, SubjectId, type View } from "../../src/host/internals.ts";
import {
  type Scripted,
  type Step,
  type StoryRun,
  StoryScriptFault,
  type StreamWord,
  type WorldWord,
} from "../../src/host/testing/index.ts";

// Why a reload variant may skip, and what it recorded before it did: the words a Story's world
// steps hold, the script faults a reload can cause, and the run up to the step that found nothing
// held, which the sweep judges like any other.

const SKIPPED = [/^nothing held at /u, / never used$/u, /^NotHolder: /u];

/**
 * Whether a failure summary is one a reload can cause: a word that finds nothing held, a hold
 * no call uses, or a lost lock's word for a tab that no longer holds it, since a reload of a tab
 * whose lock was lost takes the lock again.
 */
export const skippableProblem = (problem: string) =>
  problem.split("; ").every((p) => SKIPPED.some((s) => s.test(p)));

/**
 * Whether a run's script fault is one a reload can cause: a word that finds nothing held, a hold
 * no call uses, or a lost lock's word for a tab that no longer holds it, since a reload of a tab
 * whose lock was lost takes the lock again.
 */
export const skippable = (fault: StoryScriptFault) => skippableProblem(fault.problem);

/**
 * The slot a world word acts on: an endpoint by its server and name, or the store.
 */
export const slotOf = (word: WorldWord | StreamWord) =>
  word._tag === "wire" || word._tag === "cleanup"
    ? `${word.server.name}.${word.endpoint}`
    : "storage";

/**
 * Whether a word holds the next call or batch of its slot.
 */
export const opens = (word: WorldWord | StreamWord) =>
  (word._tag === "wire" || word._tag === "storage") && word.word === "hold";

/**
 * Whether a word answers its slot's oldest held call or batch.
 */
export const closes = (word: WorldWord | StreamWord) =>
  (word._tag === "wire" && (word.word === "release" || word.word === "lose")) ||
  (word._tag === "storage" && (word.word === "release" || word.word === "refuseHeld"));

/**
 * Whether a word waits for a later call or batch: a put changes the store at once and waits for
 * nothing.
 */
export const awaits = (word: WorldWord | StreamWord) =>
  word._tag !== "control" && word._tag !== "stored" && !closes(word);

/**
 * Every world word of a Story, each with the step it is in.
 */
export const wordsOf = (story: Scripted<string>) =>
  story.steps.flatMap((step, n) =>
    step._tag === "world" ? step.words.map((word) => ({ word, n })) : [],
  );

/**
 * Whether a skip's fault is one the reload at `at` explains: each word it names (one that found
 * nothing held, or one never used) acts on its slot at or after the reload, whose world the reload
 * changed; with nothing attached again, a word before it too; a lost lock's word after a reload
 * that took the lock again.
 */
export const explained = (
  story: Scripted<string>,
  at: number,
  problem: string,
  reattach: boolean,
) => {
  const words = wordsOf(story);
  const firstLost = words.find(({ word }) => word._tag === "lockLost")?.n ?? Infinity;

  // A fake names an endpoint by its slot's position and its name, the store as itself.
  const named = (slot: string, test: (word: WorldWord | StreamWord) => boolean) =>
    words.some(
      ({ word, n }) =>
        (n >= at || !reattach) &&
        (slot === "the store"
          ? word._tag === "storage"
          : "endpoint" in word && slot.endsWith(`.${word.endpoint}`)) &&
        test(word),
    );

  return problem.split("; ").every((part) => {
    const nothing = /^nothing held at (.+)$/u.exec(part)?.[1];

    if (nothing !== undefined) return named(nothing, closes);

    const unused =
      /^(?:storage )?(\w+)(?: at \w+)? on (\S+) never used$|^storage (\w+) never used$/u.exec(part);

    if (unused !== null)
      return named(unused[2] ?? "the store", (word) =>
        "word" in word ? word.word === (unused[1] ?? unused[3]) : word._tag === "cleanup",
      );

    return part.startsWith("NotHolder: ") && at > firstLost;
  });
};

// Whether a world step finds held what its releasing words act on: a word that finds nothing held
// is the fault a reload makes a variant skip at.
const findsHeld = (view: View, step: Step) =>
  step._tag !== "world" ||
  step.words.every(
    (word) =>
      !closes(word) ||
      (word._tag === "wire"
        ? view.held.some((h) => h.server === word.server && h.endpoint === word.endpoint)
        : view.inflight.length > 0),
  );

/**
 * The run a skipped variant recorded before its fault: its steps up to the first that finds
 * nothing held, with its unused words allowed. None when another skippable fault (a lost lock's
 * word) stops it first.
 */
export const recordedBefore = (story: Scripted<string>, steps: ReadonlyArray<Step>) => {
  let next = 0;

  const source = (view: View) => {
    const step = steps[next];

    if (step === undefined || !findsHeld(view, step)) return "done" as const;
    next += 1;

    return step;
  };

  return Result.match(
    Result.try(
      () =>
        runFrom(story[SubjectId], story.id, source, {
          seed: Option.none(),
          lenient: true,
          images: false,
        }).run,
    ),
    {
      onSuccess: (run) => Option.some<StoryRun>(run),
      onFailure: (fault) => {
        if (fault instanceof StoryScriptFault && skippable(fault)) return Option.none<StoryRun>();

        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- any other fault is the sweep's own defect
        throw fault;
      },
    },
  );
};

import { Option, Result } from "effect";
import {
  isStoryFault,
  runFrom,
  StepData,
  SubjectId,
  type View,
  WorldWord,
} from "../../src/host/internals.ts";
import type { Scripted, Step, StoryRun, StreamWord } from "../../src/host/testing/index.ts";

// Why a reload variant may skip, and what it recorded before it did: the words a Story's world
// steps hold, the script faults a reload can cause, and the run up to the step that found nothing
// held, which the sweep judges like any other.

const SKIPPED = [
  /^nothing held at /u,
  / never used$/u,
  /^NotHolder: /u,
  /^detach of .*, which the Story holds no use of$/u,
  / has no open connection$/u,
];

/**
 * Whether a failure summary is one a reload can cause: a word that finds nothing held (a detach
 * of a use a reload without reattach dropped among them), a hold
 * no call uses, a lost lock's word for a tab that no longer holds it, since a reload of a tab
 * whose lock was lost takes the lock again, or a stream word for a session the reload closed, as a
 * setup that saves nothing starts its actor again before the session opens.
 */
export const skippableProblem = (problem: string) =>
  problem.split("; ").every((p) => SKIPPED.some((s) => s.test(p)));

/**
 * Whether a run's script fault is one a reload can cause: a word that finds nothing held, a hold
 * no call uses, or a lost lock's word for a tab that no longer holds it, since a reload of a tab
 * whose lock was lost takes the lock again.
 */
export const skippable = (fault: { readonly problem: string }) => skippableProblem(fault.problem);

/**
 * The slot a world word acts on: an endpoint by its server and name, or the store.
 */
export const slotOf = (word: WorldWord | StreamWord) =>
  WorldWord.$is("wire")(word) || WorldWord.$is("cleanup")(word)
    ? `${word.server.name}.${word.endpoint}`
    : "storage";

/**
 * Whether a word holds the next call or batch of its slot.
 */
export const opens = (word: WorldWord | StreamWord) =>
  (WorldWord.$is("wire")(word) || WorldWord.$is("storage")(word)) && word.word === "hold";

/**
 * Whether a word answers its slot's oldest held call or batch.
 */
export const closes = (word: WorldWord | StreamWord) =>
  (WorldWord.$is("wire")(word) && (word.word === "release" || word.word === "lose")) ||
  (WorldWord.$is("storage")(word) && (word.word === "release" || word.word === "refuseHeld"));

/**
 * Whether a word waits for a later call or batch: a put changes the store at once and waits for
 * nothing.
 */
export const awaits = (word: WorldWord | StreamWord) =>
  !WorldWord.$is("control")(word) && !WorldWord.$is("stored")(word) && !closes(word);

/**
 * Every world word of a Story, each with the step it is in.
 */
export const wordsOf = (story: Scripted<string>) =>
  story.steps.flatMap((step, n) =>
    StepData.$is("world")(step) ? step.words.map((word) => ({ word, n })) : [],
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
  const firstLost = words.find(({ word }) => WorldWord.$is("lockLost")(word))?.n ?? Infinity;

  // A fake names an endpoint by its slot's position and its name, the store as itself.
  const named = (slot: string, test: (word: WorldWord | StreamWord) => boolean) =>
    words.some(
      ({ word, n }) =>
        (n >= at || !reattach) &&
        (slot === "the store"
          ? WorldWord.$is("storage")(word)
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
        "word" in word ? word.word === (unused[1] ?? unused[3]) : WorldWord.$is("cleanup")(word),
      );

    // A reload that attaches nothing again drops every use, so a later detach finds none.
    if (/^detach of .*, which the Story holds no use of$/u.test(part)) return !reattach;

    // A reload closes a stream's session, so a later word on that stream finds no connection.
    const stream = /^stream (\S+) .* has no open connection$/u.exec(part)?.[1];

    if (stream !== undefined)
      return words.some(({ word, n }) => n >= at && "streamId" in word && word.streamId === stream);

    return part.startsWith("NotHolder: ") && at > firstLost;
  });
};

// Whether a world step finds held what its releasing words act on: a word that finds nothing held
// is the fault a reload makes a variant skip at.
const findsHeld = (view: View, step: Step) =>
  !StepData.$is("world")(step) ||
  step.words.every(
    (word) =>
      !closes(word) ||
      (WorldWord.$is("wire")(word)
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
          frames: false,
          digestKey: new Uint8Array(32),
        }).run,
    ),
    {
      onSuccess: (run) => Option.some<StoryRun>(run),
      onFailure: (fault) => {
        if (isStoryFault(fault) && skippable(fault)) return Option.none<StoryRun>();

        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- any other fault is the sweep's own defect
        throw fault;
      },
    },
  );
};

import { Effect } from "effect";
import type { StoryRun } from "../../src/host/testing/index.ts";
import type { Runtime } from "../../src/index.ts";

/**
 * Each emit that breaks Changes I5 and R19: an emit is recorded after its own turn's Turn and
 * Published records, with no other Turn or Begin of that actor between; with no turn before it,
 * it is made up.
 */
export const emitBreaches = (run: StoryRun<string>) =>
  run.evidence.flatMap((e, at) => {
    if (e._tag !== "Emitted") return [];

    const before = run.evidence.slice(0, at);
    const turn = before.findLastIndex(
      (r) =>
        r._tag === "Turn" && r.actor.machine === e.actor.machine && r.actor.name === e.actor.name,
    );
    const published = before.findLastIndex(
      (r) =>
        r._tag === "Published" &&
        r.why === "Turn" &&
        r.actor.machine === e.actor.machine &&
        r.actor.name === e.actor.name,
    );
    const begun = before.findLastIndex(
      (r) =>
        r._tag === "Incarnated" &&
        r.actor.machine === e.actor.machine &&
        r.actor.name === e.actor.name,
    );

    return turn >= 0 && published > turn && begun < turn
      ? []
      : [`${e.actor.name} ${e.name} at ${String(at)}`];
  });

/**
 * Lets a Runtime's forked work run until `done` holds, a bounded number of yields, so a test waits
 * on what it observes and never on a clock.
 */
export const settled = async <R>(runtime: Runtime<R>, done: () => boolean) => {
  for (let tries = 0; tries < 1000 && !done(); tries += 1)
    // oxlint-disable-next-line no-await-in-loop -- each yield lets the Runtime's work run once
    await runtime.runPromise(Effect.yieldNow);

  return done();
};

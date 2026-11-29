import {
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Scheduler,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";
import { Host } from "../host.ts";

// A runaway guard on one settle's tasks: the most the suite and stress runs settle at once is
// 3,001 (a 1,000-call burst); 100,000 still stops a loop that never quiets within a second.
const TASK_LIMIT = 100_000;

// Restamps each sleep due by `at` to `at`, keeping their order: TestClock keeps its sleeps sorted
// latest first and wakes each at its own timestamp, while a page in the background wakes them all
// at its resume.
const stampedAt = (testClock: TestClock.TestClock, at: number) => {
  if (!Predicate.hasProperty(testClock, "sleeps") || !Array.isArray(testClock.sleeps)) return;

  // FLOW_STATE_ALLOW_UNKNOWN: TestClock's own sleep list, read by its shape.
  const sleeps: ReadonlyArray<unknown> = testClock.sleeps;

  for (const entry of sleeps)
    if (Predicate.hasProperty(entry, "timestamp") && Predicate.isNumber(entry.timestamp))
      if (entry.timestamp <= at) Reflect.set(entry, "timestamp", at);
};

// The earliest sleep TestClock holds, if any.
const earliest = (testClock: TestClock.TestClock) => {
  if (!Predicate.hasProperty(testClock, "sleeps") || !Array.isArray(testClock.sleeps))
    return Option.none<number>();

  // FLOW_STATE_ALLOW_UNKNOWN: TestClock's own sleep list, read by its shape.
  const sleeps: ReadonlyArray<unknown> = testClock.sleeps;

  const due = sleeps.flatMap((entry) =>
    Predicate.hasProperty(entry, "timestamp") && Predicate.isNumber(entry.timestamp)
      ? [entry.timestamp]
      : [],
  );

  return due.length === 0 ? Option.none<number>() : Option.some(Math.min(...due));
};

/**
 * One open of a tab's time and event loop: its own task list, drained by `settle`, and its own
 * TestClock, so time moves only when an effect adjusts it.
 *
 * **Details**
 *
 * Effect's MixedScheduler, with its host hook replaced by a push onto the task list, is wrapped by
 * TestClock's layer and given as the platform's Scheduler, which every fiber run on the platform
 * inherits. `perform` forks an effect on the platform, settles, and returns its exit if it ended.
 * A settle past 100,000 tasks calls `tooLong`. A dead tab is never drained or adjusted again.
 */
export const tabClock = (host: Host["Service"], now: number, tooLong: () => never) => {
  // The task list in order from `head`: a cancel marks its task, which the drain then skips, so
  // neither a cancel nor a drain scans the list.
  const tasks: Array<{ readonly run: () => void; cancelled: boolean }> = [];
  let head = 0;

  const loop = new Scheduler.MixedScheduler("async", (run) => {
    const task = { run, cancelled: false };
    tasks.push(task);

    return () => {
      task.cancelled = true;
    };
  });

  let ran = 0;

  const stepOne = () => {
    while (head < tasks.length) {
      const task = tasks[head];
      head += 1;

      if (head === tasks.length) {
        tasks.length = 0;
        head = 0;
      }

      if (task !== undefined && !task.cancelled) {
        if (ran >= TASK_LIMIT) tooLong();
        ran += 1;
        task.run();

        return true;
      }
    }

    return false;
  };

  // Runs the task list until it is empty; how many tasks ran.
  const settle = () => {
    ran = 0;

    while (stepOne()) {}

    return ran;
  };

  const mark = () => tasks.length;

  const settleSince = (since: number, keepGoing: () => boolean) => {
    ran = 0;

    for (let i = Math.max(head, since); keepGoing() && i < tasks.length; i += 1) {
      const task = tasks[i];

      if (task !== undefined && !task.cancelled) {
        if (ran >= TASK_LIMIT) tooLong();
        task.cancelled = true;
        ran += 1;
        task.run();
      }
    }
  };

  // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- a tab's clock lives as long as the tab; a dead tab is never closed, as a killed one is not
  const scope = Scope.makeUnsafe();

  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- a tab is built synchronously at the run's boundary
  const timing = Effect.runSync(
    Layer.buildWithScope(TestClock.layer({ warningDelay: Duration.infinity }), scope).pipe(
      Effect.provideService(Scheduler.Scheduler, loop),
    ),
  );

  const platform = Context.merge(Context.make(Host, host), timing);
  const scheduler = Context.get(platform, Scheduler.Scheduler);
  const clock = Context.get(platform, Clock.Clock);

  const perform = <A, E>(effect: Effect.Effect<A, E>) => {
    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the run drives the tab's Runtime from its boundary
    const fiber = Effect.runForkWith(platform)(effect, { scheduler });
    settle();

    // oxlint-disable-next-line lint-bomb/no-unsafe-fiber-methods -- the tab is idle, so the fiber has ended or waits on a later step
    return Option.fromUndefinedOr(fiber.pollUnsafe());
  };

  perform(TestClock.setTime(now));

  // A page back from the background at `at`: every sleep due by then wakes at that instant, in
  // the order it was due, then in the order it was armed.
  const resumeAt = (at: number) =>
    perform(
      TestClock.testClockWith((testClock) =>
        Effect.suspend(() => {
          stampedAt(testClock, at);

          return testClock.setTime(at);
        }),
      ),
    );

  // The instant of the open's next sleep, which a server's settling moves time to.
  const nextSleep = () =>
    Option.flatMap(
      perform(TestClock.testClockWith((testClock) => Effect.sync(() => earliest(testClock)))),
      (exit) => (Exit.isSuccess(exit) ? exit.value : Option.none()),
    );

  return {
    platform,
    nextSleep,
    settle,
    mark,
    settleSince,
    perform,
    resumeAt,
    now: () => clock.currentTimeMillisUnsafe(),
  };
};

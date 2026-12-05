import { Data, Option } from "effect";
import type { FakeErrorReason } from "./fake-world.ts";
import type { Trace } from "./trace-record.ts";

/**
 * A run's fault of its script, not of the app: it rejects `run()` before any verdict.
 */
export class StoryScriptFault extends Data.TaggedError("StoryScriptFault")<{
  readonly problem: string;
  readonly step: Option.Option<number>;
  readonly now: Option.Option<number>;
  readonly trace: Option.Option<Trace>;
}> {
  override get message() {
    return this.problem;
  }
}

/**
 * Why a Story word cannot act now: reasons a tab, actor or deadline cannot answer a step.
 */
export type InvalidCommandReason =
  | "ActorAbsent"
  | "AlreadyEntered"
  | "NotEntered"
  | "NothingHeld"
  | "NoDeadline"
  | "NoConnection"
  | "RuntimeDisposed"
  | "TabOpen"
  | "TabClosed"
  | "TabNotOpen"
  | "AlreadyHidden"
  | "AlreadyShown"
  | "NotHidden"
  | "AlreadyFrozen"
  | "NotFrozen"
  | "TabFrozen"
  | "DuplicateTab"
  | "NotHolder";

/**
 * Where a run stood when a named Story error rejected it: the step, the world's time and the trace
 * so far, each absent before the run reached it.
 */
type Where = {
  readonly problem: string;
  readonly step: Option.Option<number>;
  readonly now: Option.Option<number>;
  readonly trace: Option.Option<Trace>;
};

/**
 * A Story word that cannot act now, such as a release with nothing held or a detach with no use.
 */
export class StoryInvalidCommand extends Data.TaggedError("StoryInvalidCommand")<
  Where & { readonly reason: InvalidCommandReason }
> {
  override get message() {
    return this.problem;
  }
}

/**
 * A step names something the run does not have: a machine the app does not run, a server, endpoint
 * or control outside its world, or a settlement its step never reached.
 */
export class SubjectAbsent extends Data.TaggedError("SubjectAbsent")<Where> {
  override get message() {
    return this.problem;
  }
}

/**
 * A read that could name two things, such as a checkpoint at a settlement its step reached twice.
 */
export class AmbiguousRead extends Data.TaggedError("AmbiguousRead")<Where> {
  override get message() {
    return this.problem;
  }
}

/**
 * An advance by a negative, infinite or unparsable duration, or to an instant before now.
 */
export class InvalidDuration extends Data.TaggedError("InvalidDuration")<Where> {
  override get message() {
    return this.problem;
  }
}

/**
 * A broken fake: a route, input, handler, stream or answer the fake cannot serve.
 */
export class StoryFakeError extends Data.TaggedError("StoryFakeError")<
  Where & { readonly reason: FakeErrorReason }
> {
  override get message() {
    return this.problem;
  }
}

/**
 * Two fixtures provide one service, found before either is built.
 */
export class DuplicateFixture extends Data.TaggedError("DuplicateFixture")<
  Where & { readonly service: string }
> {
  override get message() {
    return this.problem;
  }
}

/**
 * Every error a run's script or fakes reject it with: the script fault and the named Story errors.
 */
export type StoryFault =
  | StoryScriptFault
  | StoryInvalidCommand
  | SubjectAbsent
  | AmbiguousRead
  | InvalidDuration
  | StoryFakeError
  | DuplicateFixture;

/**
 * Whether a thrown value is a fault of a run's script or fakes, never of its app.
 */
// FLOW_STATE_ALLOW_UNKNOWN: whatever a run threw.
// RETURN_TYPE: a type guard narrows the thrown value.
export const isStoryFault = (thrown: unknown): thrown is StoryFault =>
  thrown instanceof StoryScriptFault ||
  thrown instanceof StoryInvalidCommand ||
  thrown instanceof SubjectAbsent ||
  thrown instanceof AmbiguousRead ||
  thrown instanceof InvalidDuration ||
  thrown instanceof StoryFakeError ||
  thrown instanceof DuplicateFixture;

const nowhere = { step: Option.none(), now: Option.none(), trace: Option.none() };

/**
 * A fault placed where the run stood: its step, the world's time and the trace so far; one
 * already placed keeps its place.
 */
// RETURN_TYPE: the same fault family, placed.
export const placed = (
  fault: StoryFault,
  where: { readonly step: number; readonly now: number; readonly trace: () => Trace },
): StoryFault => {
  if (Option.isSome(fault.trace)) return fault;

  const at = {
    problem: fault.problem,
    step: Option.some(where.step),
    now: Option.some(where.now),
    trace: Option.some(where.trace()),
  };

  if (fault instanceof StoryInvalidCommand)
    return new StoryInvalidCommand({ ...at, reason: fault.reason });

  if (fault instanceof StoryFakeError) return new StoryFakeError({ ...at, reason: fault.reason });

  if (fault instanceof DuplicateFixture)
    return new DuplicateFixture({ ...at, service: fault.service });

  if (fault instanceof SubjectAbsent) return new SubjectAbsent(at);

  if (fault instanceof AmbiguousRead) return new AmbiguousRead(at);

  if (fault instanceof InvalidDuration) return new InvalidDuration(at);

  return new StoryScriptFault(at);
};

/**
 * Stops a run on a Story word that cannot act now, with StoryInvalidCommand.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const invalidCommand = (reason: InvalidCommandReason, problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new StoryInvalidCommand({ problem, reason, ...nowhere });
};

/**
 * Stops a run on a broken fake, with StoryFakeError.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const fakeFault = (reason: FakeErrorReason, problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new StoryFakeError({ problem, reason, ...nowhere });
};

/**
 * Stops a run on a step that names something the run does not have.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const subjectAbsent = (problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new SubjectAbsent({ problem, ...nowhere });
};

/**
 * Stops a run on a read that names two things.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const ambiguousRead = (problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new AmbiguousRead({ problem, ...nowhere });
};

/**
 * Stops a run on an invalid time.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const invalidDuration = (problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new InvalidDuration({ problem, ...nowhere });
};

/**
 * Stops a run whose fixtures provide one service twice, before either is built.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const duplicateFixture = (service: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new DuplicateFixture({ problem: `two fixtures provide ${service}`, service, ...nowhere });
};

/**
 * Stops a run on a fault of its script.
 */
// RETURN_TYPE: never, so callers can invoke `scriptFault` directly inside any expression branch.
export const scriptFault = (problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a script fault ends the run at once and rejects run(); it is never an app outcome
  throw new StoryScriptFault({
    problem,
    step: Option.none(),
    now: Option.none(),
    trace: Option.none(),
  });
};

export type { FakeErrorReason };

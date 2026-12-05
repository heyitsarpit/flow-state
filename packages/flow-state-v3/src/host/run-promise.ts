import { Effect, Exit, Option, Ref } from "effect";
import { endedBy, Verdict } from "../core/life.ts";
import { Input } from "../core/step.ts";
import { flowError, lifeRejection } from "../error.ts";
import { runFailure } from "./owners/failure.ts";
import { type Driver, provided } from "./driver.ts";

/**
 * A Runtime's `runPromise` over the app's services `R`, as the Runtime type states it: admitted as
 * the life's call row, then run in an Owner of its own inside the Runtime's work. The signal closes
 * that Owner, which interrupts the Effect and awaits it; the wait itself is never interrupted, so
 * the rejection keeps the whole Cause, a failed cleanup included.
 */
export const makeRunPromise = <R>(driver: Driver) => {
  // Each call's Owner is numbered in the order calls are admitted.
  const runs = Ref.makeUnsafe(0);

  const admitted = <A, E>(effect: Effect.Effect<A, E, R>, signal: Option.Option<AbortSignal>) =>
    Effect.gen(function* () {
      const verdict = driver.verdict(Input.Run());

      if (Verdict.$is("Reject")(verdict))
        return yield* Effect.fail(
          flowError([
            lifeRejection(verdict.code, "runPromise", "runPromise", endedBy(driver.world().life)),
          ]),
        );

      const services = provided(effect);
      const runNumber = yield* Ref.getAndUpdate(runs, (n) => n + 1);
      const call = driver.work.child(`run ${runNumber}`);

      // The one who ends this call hears its cleanup's failure; the whole Exit already keeps it.
      const end = () => call.stop(() => undefined);

      const exit = yield* Effect.callback<Exit.Exit<A, E>>((resume) => {
        let cancelled = false;

        // A signal aborted already ends the call before its Effect starts.
        if (Option.isSome(signal)) {
          if (signal.value.aborted) end();
          else signal.value.addEventListener("abort", end, { once: true });
        }

        call.forkWhole("run", services, (whole) => {
          if (Option.isSome(signal)) signal.value.removeEventListener("abort", end);

          if (!cancelled) resume(Effect.succeed(whole));
          end();
        });

        return Effect.sync(() => {
          cancelled = true;

          if (Option.isSome(signal)) signal.value.removeEventListener("abort", end);
          end();
        });
      });

      return yield* Exit.isSuccess(exit)
        ? Effect.succeed(exit.value)
        : // oxlint-disable-next-line flow-state/owners-only -- the run Owner already judged this Exit and handed it whole; the public Promise rejects with its Cause
          Effect.fail(runFailure(exit.cause));
    });

  return <A, E>(
    effect: Effect.Effect<A, E, R>,
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public option, as Effect.runPromise takes it: an omitted signal never aborts
    options: { readonly signal?: AbortSignal } = {},
  ) =>
    // The admitted Effect fails only with a FlowError, which the Promise rejects with.
    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain, flow-state/owners-only -- runPromise is the Runtime's public Promise boundary; the Effect itself runs in its run Owner
    Effect.runPromise(admitted(effect, Option.fromUndefinedOr(options.signal)));
};

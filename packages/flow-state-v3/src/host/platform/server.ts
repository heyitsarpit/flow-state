import { Cause, Duration, Effect, Exit, Option, Predicate, Result } from "effect";
import { flowError, invalid } from "../../error.ts";
import { attachInspector } from "../inspect-attach.ts";
import type { InspectorRecord } from "../inspect-sinks.ts";
import { captureOf, isSettled } from "../hydration-capture.ts";
import { configOf, internalsOf, type Runtime, type RuntimeSetup } from "../runtime.ts";
import type { App } from "../setup.ts";
import { randomBytes } from "./entropy.ts";

// A token per call: what a request is where no request cache memoizes.
const mint = () => [...randomBytes(16)].map((b) => b.toString(16).padStart(2, "0")).join("");

type TokenSource = { found: Option.Option<() => string> };

// The token source, found once: React's request cache where `react` resolves, so every capture of
// one server component render shares its token; else one per call. `react` is an optional peer,
// reached without a hard import.
// oxlint-disable-next-line lint-bomb/no-module-level-mutable-state -- one lookup per process: the request cache's memo is keyed by the one cached function
const tokens: TokenSource = { found: Option.none() };

const tokenOf = Effect.suspend(() =>
  Option.match(tokens.found, {
    onSome: Effect.succeed,
    onNone: () =>
      // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: an optional peer is reached by a dynamic import.
      Effect.tryPromise({ try: () => import("react"), catch: (cause) => String(cause) }).pipe(
        Effect.result,
        Effect.map((react) =>
          Result.match(react, {
            onSuccess: ({ cache }) => (Predicate.isFunction(cache) ? cache(mint) : mint),
            onFailure: () => mint,
          }),
        ),
        Effect.tap((found) =>
          Effect.sync(() => {
            // oxlint-disable-next-line lint-bomb/no-module-level-mutable-state -- the one lookup, kept for the process
            tokens.found = Option.some(found);
          }),
        ),
      ),
  }),
).pipe(Effect.map((token) => token()));

// Waits until the Runtime holds no work capture waits for, woken by each publication, or until
// `within` passes.
const settled = (runtime: Runtime, within: Duration.Duration) =>
  Effect.callback<void>((resume) => {
    const { driver, evidence } = internalsOf(runtime);

    const stop = evidence.onPublished(() => {
      if (isSettled(driver.world())) resume(Effect.void);
    });

    if (isSettled(driver.world())) resume(Effect.void);

    return Effect.sync(stop);
  }).pipe(Effect.timeoutOption(within));

const persistent = (app: string) =>
  flowError([
    { code: "DehydratePersistentSetup", path: ["dehydrate", "setup"], details: { name: app } },
  ]);

const badWithin = flowError([
  invalid(["dehydrate", "within"], "WrongKind", {
    name: "within",
    other: "a finite duration above zero",
  }),
]);

const asyncPrepare = flowError([
  invalid(["dehydrate", "prepare"], "WrongKind", {
    name: "prepare",
    other: "a synchronous function: its promise is never awaited",
  }),
]);

/**
 * One server render's capture, on the server's own platform: a fresh Runtime of `setup` is readied,
 * prepared once, settled within its bound, captured and disposed; the work's failure and the
 * cleanup's are both kept, and a capture whose cleanup failed gives no payload.
 */
export const captureRequest = <R, A extends App>(
  setup: RuntimeSetup<R, A, false>,
  prepare: (runtime: Runtime<R, A>) => void,
  options: {
    readonly within: Duration.Input;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: no sink unless given
    readonly inspector?: (record: InspectorRecord) => void;
  },
) =>
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- dehydrate's Promise door: a server render's program boundary
  Effect.runPromise(
    Effect.gen(function* () {
      const config = configOf(setup);

      if (config.persistence !== undefined) return yield* Effect.fail(persistent(config.app.id));

      const within = yield* Option.match(
        Option.filter(
          Duration.fromInput(options.within),
          (d) => Duration.isFinite(d) && Duration.toMillis(d) > 0,
        ),
        { onNone: () => Effect.fail(badWithin), onSome: Effect.succeed },
      );

      const token = yield* tokenOf;
      const runtime = setup.construct();

      if (options.inspector !== undefined) attachInspector(runtime, options.inspector);

      const work = Effect.gen(function* () {
        yield* runtime.ready();

        // A prepare typed to return nothing may still return a promise: refused, never awaited.
        const prepared = Result.try({ try: () => prepare(runtime), catch: (cause) => cause });

        if (Result.isFailure(prepared)) return yield* Effect.fail(prepared.failure);

        if (Predicate.isPromiseLike(prepared.success)) {
          // Refused, never awaited: its own rejection is caught here, so it is never unhandled.
          // oxlint-disable-next-line lint-bomb/no-unwrapped-promise-in-effect-core -- only caught, never awaited or converted
          void Promise.resolve(prepared.success).then(undefined, String);

          return yield* Effect.fail(asyncPrepare);
        }

        yield* settled(runtime, within);

        const { driver } = internalsOf(runtime);

        return captureOf(
          driver.world(),
          driver.machines,
          config.app,
          config.scope ?? "",
          token,
          driver.now(),
        );
      });

      const exit = yield* Effect.exit(work);
      const cleanup = yield* Effect.exit(runtime.dispose());

      if (Exit.isSuccess(exit) && Exit.isSuccess(cleanup)) return exit.value;

      return yield* Effect.failCause(
        Cause.combine(
          Exit.isFailure(exit) ? exit.cause : Cause.empty,
          Exit.isFailure(cleanup) ? cleanup.cause : Cause.empty,
        ),
      );
    }),
  );

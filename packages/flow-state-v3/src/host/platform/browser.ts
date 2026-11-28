import { Cause, Context, Effect, Option, Predicate } from "effect";
import { FlowError, flowErrorOf } from "../../error.ts";
import {
  ConnectionRestored,
  type Hiding,
  Host,
  PageResume,
  ScopeLock,
  type ScopeClaims,
} from "../host.ts";

// A fresh 128-bit seed per boot from the platform's entropy, as 32 hex digits, so no two boots
// mint equal Attempt ids.
const entropy = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
    n.toString(16).padStart(8, "0"),
  ).join("");

// A page's document, or none on a server, where nothing hides.
const page = () =>
  Predicate.hasProperty(globalThis, "document") ? Option.some(globalThis.document) : Option.none();

// The hidden listener hears a visibilitychange to hidden, which fires first, and a pagehide, which
// a page entering the bfcache or closing still fires; a visibilitychange to visible is not heard.
const pagehideTarget = (document: Document) => {
  if (
    Predicate.hasProperty(globalThis, "addEventListener") &&
    Predicate.isFunction(globalThis.addEventListener)
  )
    return Option.some(globalThis);

  if (document.defaultView !== null) return Option.some(document.defaultView);

  return Option.none();
};

const onHidden = (listener: (why: Hiding) => void) =>
  Option.match(page(), {
    onNone: () => () => undefined,
    onSome: (document) => {
      const heard = () => {
        if (document.visibilityState === "hidden") listener("hidden");
      };

      const left = () => listener("pagehide");
      const target = pagehideTarget(document);
      document.addEventListener("visibilitychange", heard);
      Option.map(target, (hostTarget) => hostTarget.addEventListener("pagehide", left));

      return () => {
        document.removeEventListener("visibilitychange", heard);
        Option.map(target, (hostTarget) => hostTarget.removeEventListener("pagehide", left));
      };
    },
  });

const onWindowEvent = (eventName: string) => (listener: () => void) =>
  Option.match(page(), {
    onNone: () => () => undefined,
    onSome: (document) =>
      Option.match(pagehideTarget(document), {
        onNone: () => () => undefined,
        onSome: (target) => {
          target.addEventListener(eventName, listener);

          return () => target.removeEventListener(eventName, listener);
        },
      }),
  });

const onPageshow = onWindowEvent("pageshow");
const onOnline = onWindowEvent("online");

// An error reported as the page reports an uncaught one; a server with no `reportError` logs it
// to the console's error stream instead, as a page with no listener shows one, so a report never
// throws into the Runtime's loop.
// FLOW_STATE_ALLOW_UNKNOWN: a report carries whatever failed, as `reportError` takes it.
const unhandled = (error: unknown) =>
  Predicate.hasProperty(globalThis, "reportError") && Predicate.isFunction(globalThis.reportError)
    ? globalThis.reportError(error)
    : console.error(error);

// The page's lock on a scope: `navigator.locks` with ifAvailable, held until the claim's Scope
// closes; with no `navigator.locks`, on a server where no page has tabs, or where the browser
// rejects the request (an opaque origin, a document not fully active), every open owns, and the
// store's fence decides.
const hasLocks = () =>
  Predicate.hasProperty(globalThis, "navigator") &&
  Predicate.isObject(globalThis.navigator.locks) &&
  Predicate.hasProperty(globalThis.navigator.locks, "request");

const scopeLock: ScopeClaims = {
  claim: (name) =>
    Option.isSome(page()) && hasLocks()
      ? Effect.acquireRelease(
          Effect.callback<{ readonly owned: boolean; readonly release: () => Effect.Effect<void> }>(
            (resume) => {
              let cancelled = false;
              let releaseLock: () => void = () => undefined;

              const lockDone = globalThis.navigator.locks
                .request(`flow-state/${name}`, { ifAvailable: true }, (lock) => {
                  if (cancelled) return Promise.resolve();

                  return new Promise<void>((release) => {
                    releaseLock = () => release();
                    resume(
                      Effect.succeed({
                        owned: lock !== null,
                        release: () => {
                          release();

                          return Effect.callback<void>((resume) => {
                            void lockDone.finally(() => resume(Effect.void));

                            return Effect.void;
                          });
                        },
                      }),
                    );
                  });
                })
                .catch(() => {
                  if (!cancelled)
                    resume(Effect.succeed({ owned: true, release: () => Effect.void }));
                });

              return Effect.sync(() => {
                cancelled = true;
                releaseLock();
              });
            },
          ),
          (held) => held.release(),
        ).pipe(Effect.map((held) => (held.owned ? "Owner" : "Second")))
      : Effect.succeed("Owner"),
};

const platformOf = (options: {
  readonly freezeValues: boolean;
  readonly workClock: Host["Service"]["workClock"];
}) =>
  Context.add(
    Context.add(
      Context.add(Context.make(ScopeLock, scopeLock), PageResume, onPageshow),
      ConnectionRestored,
      onOnline,
    ),
    Host,
    Host.of({
      hidden: () => Option.exists(page(), (document) => document.visibilityState === "hidden"),
      onHidden,
      sessionSeed: entropy(),
      digestKey: crypto.getRandomValues(new Uint8Array(32)),
      freezeValues: options.freezeValues,
      workClock: options.workClock,
      // A failure no caller can be handed is reported as an unhandled error is: one Flow named
      // already as itself, a cleanup that failed after dispose stopped waiting as a FlowError
      // keeping its whole Cause.
      report: (cause) =>
        unhandled(
          Cause.squash(cause) instanceof FlowError
            ? Cause.squash(cause)
            : flowErrorOf(
                [
                  {
                    code: "CleanupFailed",
                    path: ["dispose"],
                    details: { reason: "AfterDispose" },
                  },
                ],
                cause,
              ),
        ),
    }),
  );

/**
 * The real host's platform: with the IndexedDB adapter beside it, the only code that touches the
 * browser's own APIs.
 *
 * **Details**
 *
 * `Clock` and `Scheduler` are absent, so Effect's defaults apply (Date.now, a clamped timer,
 * MixedScheduler). Visibility is the page's: `hidden` reads `document.visibilityState`, and the
 * hidden listener hears a visibilitychange to hidden and a pagehide. On a server nothing hides.
 * The scope's lock is `navigator.locks`, where the browser has it.
 */
export const browserPlatform = () => platformOf({ freezeValues: false, workClock: Option.none() });

/**
 * The development browser platform: {@link browserPlatform} with immutable value freezing and a
 * monotonic work clock so `SlowWork` diagnostics fire outside test harnesses.
 *
 * **When to use**
 *
 * When booting a browser Runtime in development to detect slow turns and captures.
 */
export const devPlatform = () =>
  platformOf({ freezeValues: true, workClock: Option.some(() => performance.now()) });

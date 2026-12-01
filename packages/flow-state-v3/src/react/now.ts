import { Duration, Option } from "effect";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flowError, invalid, raise } from "../error.ts";
import { ticksOn } from "../host/react.ts";
import { renderObserverOf } from "../host/react-trace.ts";
import { capturedAtOf } from "../host/react-overlay.ts";
import { OverlayContext, useProviderEntry } from "./contexts.ts";
import { FrameContext } from "./frame.ts";

// useNow's ticks re-render it through its own state, so React's store needs no subscription.
const unsubscribed = () => () => undefined;

// The milliseconds of `every`, refused when it is no positive finite duration.
const everyOf = (every: Duration.Input) =>
  Option.getOrElse(
    Option.filter(
      Option.map(Duration.fromInput(every), Duration.toMillis),
      (ms) => Number.isFinite(ms) && ms > 0,
    ),
    () =>
      raise(
        flowError([invalid(["useNow"], "WrongKind", { about: "configuration", name: "every" })]),
      ),
  );

/**
 * The Runtime Clock's time in epoch milliseconds, read again every `every`; none while the first
 * view cannot know the time.
 *
 * **When to use**
 *
 * Wherever a view shows time (a countdown to a schedule's `dueAt`, "sent a minute ago"): read it
 * here rather than from `Date.now`, so Stories and frames control it. Render a placeholder for
 * none.
 *
 * **Details**
 *
 * In a server render and while the browser hydrates, it is the nearest `Hydrate` payload's capture
 * time, or none with no payload above, so the server's HTML and the browser's first render match.
 * After hydration, and in a render with no server render before it, it is the Runtime Clock. A
 * render schedules nothing; from the commit a tick on the Runtime Clock re-renders every `every`,
 * until unmount or the Runtime's disposal.
 */
/* oxlint-disable lint-bomb/no-nullish-function-contracts -- React public binding API: none in a server render and hydration with no payload above, as a lookup returns null */
// RETURN_TYPE: the Runtime Clock's epoch milliseconds, or none before the first view knows the time.
export function useNow(every: Duration.Input): number | null {
  const frame = useContext(FrameContext);

  if (frame !== null) return useSyncExternalStore(frame.subscribe, frame.now, frame.now);

  const entry = useProviderEntry("useNow");
  const { driver } = entry.internals;
  const period = everyOf(every);
  const server = Option.getOrNull(capturedAtOf(useContext(OverlayContext)));
  const [shown, setShown] = useState(() => ({ driver, now: driver.now() }));
  const slotRef = useRef<WeakKey>({});

  if (shown.driver !== driver) setShown({ driver, now: driver.now() });

  useLayoutEffect(() => {
    renderObserverOf(driver)?.recordNowRead(slotRef.current, shown.now);
  }, [driver, shown]);

  useEffect(
    () => ticksOn(entry, Duration.millis(period), () => setShown({ driver, now: driver.now() })),
    [entry, driver, period],
  );

  return useSyncExternalStore<number | null>(
    unsubscribed,
    () => shown.now,
    () => server,
  );
}
/* oxlint-enable lint-bomb/no-nullish-function-contracts */

import { Option } from "effect";
import type { CallResult } from "../core/step.ts";
import type { CallId } from "../core/world.ts";

/**
 * The calls a `pagehide` interrupted, parked until the page is shown again or leaves for good:
 * each call's ending waits here while the Runtime is open, the stream calls among them are
 * reopened on `pageshow`, and a page that never returns settles what ended.
 */
export const makePagehideCalls = (deps: {
  readonly settle: (call: CallId, result: CallResult) => void;
  readonly resumed: (calls: ReadonlyArray<CallId>) => void;
}) => {
  const streamCalls = new Set<CallId>();
  const parked = new Map<CallId, Option.Option<CallResult>>();
  const cleanups = new Set<string>();

  const drain = (clearCancelling: boolean) => {
    if (clearCancelling) {
      cleanups.clear();
      streamCalls.clear();
    }

    for (const [id, result] of Array.from(parked))
      if (Option.isSome(result)) {
        if (parked.delete(id)) deps.settle(id, result.value);
      } else if (clearCancelling) parked.delete(id);
  };

  return {
    drain,
    hide: (
      active: ReadonlyArray<readonly [string, CallId]>,
      isStream: (id: CallId) => boolean,
      cancel: (key: string) => void,
    ) => {
      for (const [key, id] of active) {
        cleanups.add(key);

        if (isStream(id)) streamCalls.add(id);

        if (!parked.has(id)) parked.set(id, Option.none());
        cancel(key);
      }
    },
    resume: () => {
      const resumed = Array.from(streamCalls);
      streamCalls.clear();

      if (resumed.length > 0) deps.resumed(resumed);
      drain(true);
    },
    ended: (key: string, id: CallId, result: CallResult, open: boolean) => {
      cleanups.delete(key);

      if (!parked.has(id)) return false;

      if (open) parked.set(id, Option.some(result));
      else if (parked.delete(id)) deps.settle(id, result);

      return true;
    },
    interrupted: (call: CallId) => {
      const ph = parked.get(call);

      if (ph === undefined) return false;
      parked.delete(call);

      if (Option.isNone(ph)) return false;
      deps.settle(call, ph.value);

      return true;
    },
    hasCleanups: () => cleanups.size > 0,
    isCancel: (key: string) => cleanups.has(key),
  };
};

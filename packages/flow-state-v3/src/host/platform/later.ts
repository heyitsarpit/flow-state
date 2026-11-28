/**
 * Runs `run` on a microtask: after the current turn and its publication have returned to the
 * host, never inside them. The inspector's sinks are delivered so.
 */
export const afterTurn = (run: () => void) => queueMicrotask(run);

import { Thread, threadMachineOf } from "./thread.ts";

/**
 * The chat thread in a later release, whose composer for the thread itself is reset by the value
 * "thread" rather than the empty one, so a composer saved by the earlier release is reset at the
 * boot. Everything else is the thread as it was.
 */
export const ResetThread = Thread;

/**
 * The later release's thread machine.
 */
export const ResetThreadMachine = threadMachineOf((replyTo) =>
  replyTo === "" ? "thread" : replyTo,
);

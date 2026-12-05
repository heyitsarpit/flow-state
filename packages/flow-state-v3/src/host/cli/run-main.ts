import { Context, Runtime } from "effect";

// The exit code each signal's interruption reports, by shell convention: 128 plus its number.
const SIGNALS = { SIGINT: 130, SIGTERM: 143 } as const;

/**
 * Runs the `flow` bin's program as the process's main fiber: SIGINT or SIGTERM interrupts it,
 * annotated with the signal's exit code, so its finalizers run first and the process then exits
 * 130 or 143. A failure exits with the code the default teardown gives; a success leaves the
 * process to end with the exit code the program set.
 */
export const runFlowMain = Runtime.makeRunMain(({ fiber, teardown }) => {
  const handlers = Object.entries(SIGNALS).map(([signal, code]) => {
    const interrupt = () =>
      fiber.interruptUnsafe(fiber.id, Context.make(Runtime.InterruptExitCode, code));

    process.on(signal, interrupt);

    return [signal, interrupt] as const;
  });

  fiber.addObserver((exit) => {
    for (const [signal, interrupt] of handlers) process.removeListener(signal, interrupt);

    teardown(exit, (code) => {
      if (code !== 0) process.exit(code);
    });
  });
});

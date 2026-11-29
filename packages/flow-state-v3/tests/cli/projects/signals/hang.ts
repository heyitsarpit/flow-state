import { Console, Effect } from "effect";
import { runFlowMain } from "../../../../src/host/cli/main.ts";

// A program that waits forever under the bin's runner: it says it is ready, and its cleanup says
// it ran, so a test can signal it and see the cleanup come before the exit.
runFlowMain(
  Effect.andThen(Console.log("ready"), Effect.never.pipe(Effect.ensuring(Console.log("cleaned")))),
);

#!/usr/bin/env node
// @effect-diagnostics unstableApiUsage:off -- the bin runs main on Node's services and NodeRuntime, which Effect marks unstable.
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { main } from "./main.ts";

// The `flow` bin: main over the process's arguments on Node's services, its code the process's.
NodeRuntime.runMain(
  main(process.argv.slice(2)).pipe(
    Effect.flatMap((code) =>
      Effect.sync(() => {
        process.exitCode = code;
      }),
    ),
    Effect.provide(NodeServices.layer),
  ),
);

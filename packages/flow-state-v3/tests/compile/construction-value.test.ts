import { Effect, Layer } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { FlowError, runtimeSetup } from "../../src/index.ts";

// Construction is a value (Types R11, I6; CommandLine O5): no authoring constructor raises for a
// finding, so a module of machines with findings loads; only starting a Runtime turns the app into
// something runnable, and it raises once, with every finding of every machine. The machines are
// the `errors` CLI project's, shared with `flow check`'s test.

// What starting a Runtime of an app raised, or nothing.
// FLOW_STATE_ALLOW_UNKNOWN: whatever the start threw.
const startRaised = (start: () => void) => {
  try {
    start();
  } catch (error) {
    return error;
  }

  return undefined;
};

describe("construction is a value (Types R11, I6)", () => {
  it("Types R11: a module whose machines have findings loads, and a Runtime start raises one FlowError with every finding", async () => {
    const { errors } = await import("../cli/projects/errors/app.ts");
    const runtime = runtimeSetup({ app: errors, services: Layer.empty }).construct();

    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- a test boots its Runtime once, at its edge
    const raised = startRaised(() => Effect.runSync(runtime.ready()));

    const found =
      raised instanceof FlowError
        ? raised.diagnostics.map((d) => [d.path[0], d.details["reason"] ?? d.code])
        : [];

    expect(found).toEqual(
      expect.arrayContaining([
        ["Errors/Lamp", "UnknownField"],
        ["Errors/Lamp", "UnknownState"],
        ["Errors/Fan", "PropWithoutDefault"],
        ["Errors/Clock", "DelayOutOfRange"],
      ]),
    );
  });

  it("Types R11: app() raises nothing for its own findings; a Runtime start raises one FlowError with the app's findings and its machines' together", async () => {
    const { twice } = await import("../cli/projects/twice/app.ts");
    const runtime = runtimeSetup({ app: twice, services: Layer.empty }).construct();

    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- a test boots its Runtime once, at its edge
    const raised = startRaised(() => Effect.runSync(runtime.ready()));

    const found =
      raised instanceof FlowError
        ? raised.diagnostics.map((d) => d.details["reason"] ?? d.code)
        : [];

    expect(found).toEqual(
      expect.arrayContaining(["MachineTwice", "DuplicateMachineId", "UnknownState"]),
    );
  });
});

import { Effect, Exit, Layer, Option, Schema, Cause } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { authApp } from "../../fixtures/sign-in/app.ts";
import { AuthApi } from "../../fixtures/sign-in/services.ts";
import { postedProblem, startupBanner } from "../../fixtures/sign-in/startup.ts";
import { Diagnostic, FlowError, render, runtimeSetup } from "../../src/index.ts";

// The sign-in page's own start-up banner and the problems another tab posts (Diagnostics R8:
// renderAll prints every Diagnostic of a FlowError in order; a Diagnostic is data a page can
// decode).

// The FlowError a start with a failing service rejects with.
const failedStart = async () => {
  const runtime = runtimeSetup({
    app: authApp,
    services: Layer.effect(AuthApi, Effect.fail("the auth service is down")),
  }).construct();

  const exit = await Effect.runPromiseExit(runtime.ready());

  return Exit.isFailure(exit)
    ? exit.cause.reasons.flatMap((r) =>
        Cause.isFailReason(r) && r.error instanceof FlowError ? [r.error] : [],
      )[0]
    : undefined;
};

describe("the sign-in page shows why it could not start (Diagnostics R8)", () => {
  it("Diagnostics R8: a start that fails shows each of its FlowError's diagnostics, in order, and nothing of its cause", async () => {
    const flow = await failedStart();
    const banner = flow === undefined ? "" : startupBanner(flow);

    expect(flow).toBeDefined();
    expect(banner.indexOf(flow === undefined ? "?" : render(flow.diagnostics[0]))).toBe(0);
    expect(banner).not.toContain("the auth service is down");
    expect(startupBanner(new Error("x"))).toBe("Sign-in could not start.");
  });

  it("Diagnostics R8: a problem another tab posts shows when it decodes as a Diagnostic, and is dropped otherwise", async () => {
    const flow = await failedStart();
    const first = flow?.diagnostics[0];
    const posted = first === undefined ? undefined : Schema.encodeSync(Diagnostic)(first);

    expect(first === undefined ? Option.none() : postedProblem(posted)).toEqual(
      first === undefined ? Option.some("?") : Option.some(render(first)),
    );
    expect(postedProblem({ code: "Nothing" })).toEqual(Option.none());
  });
});

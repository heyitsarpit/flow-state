import { describe, expect, it } from "vite-plus/test";
import { evidenceOf, Story } from "../../src/host/testing/index.ts";
import { runRules } from "../../fixtures/rules.ts";
import { Evidence } from "../../src/host/internals.ts";

// `Story.fragment` runs a trait or a subroutine alone in a stand-in host (Testing O1: enter, leave,
// public events and `hostEvents` sendable; notifications, `whenAbandoned`'s included, are callback
// records and exits are exit records). `runRules` joins with rules judged by Stories.

const threeDs = () => import("../../fixtures/shop/machines/three-d-secure.ts");

describe("Story.fragment (Testing O1)", () => {
  it("Testing O1: a subroutine alone enters at its default, hears its host events, and its exit is an exit record", async () => {
    const { ThreeDSecure } = await threeDs();

    const run = await Story.fragment(ThreeDSecure, { id: "shop/three-d-secure-alone", runRules })
      .enter({ intentId: "pi_1" })
      .send(ThreeDSecure.E.Shown())
      .checkpoint("waiting")
      .send(ThreeDSecure.E.Answered({ authId: "auth_1" }))
      .checkpoint("passed")
      .run();

    expect(evidenceOf(run, ThreeDSecure.exits.Passed).map((e) => e.exit)).toEqual(["Passed"]);
    expect(evidenceOf(run, ThreeDSecure.callbacks.onLeftOpen)).toEqual([]);
  });

  it("Testing O1: leaving a subroutine alone abandons it, and its `whenAbandoned` is one callback record", async () => {
    const { ThreeDSecure } = await threeDs();

    const run = await Story.fragment(ThreeDSecure, { id: "shop/three-d-secure-left", runRules })
      .enter({ intentId: "pi_1" })
      .send(ThreeDSecure.E.Help())
      .leave()
      .checkpoint("left")
      .run();

    expect(run.evidence.filter(Evidence.$is("Exited"))).toEqual([]);
    expect(evidenceOf(run, ThreeDSecure.callbacks.onLeftOpen).map((e) => e.callback)).toEqual([
      "onLeftOpen",
    ]);
  });
});

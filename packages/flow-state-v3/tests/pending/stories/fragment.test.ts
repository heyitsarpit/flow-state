import { describe, expect, it } from "vite-plus/test";
import { Story } from "../../../src/host/testing/index.ts";

// `Story.fragment` runs a trait or a subroutine alone in a stand-in host (Testing O1: enter, leave,
// public events and `hostEvents` sendable; notifications, `whenAbandoned`'s included, are callback
// records and exits are exit records). `runRules` joins with rules judged by Stories. The fixtures load
// inside each test, since `trait` and `subroutine` are not built.

const threeDs = () => import("../../../fixtures/shop/pending/three-d-secure.ts");

// The records a fragment Story's run shows for its exits and callbacks, by name.
const recordsOf = (evidence: ReadonlyArray<unknown>, kind: "exit" | "callback") =>
  evidence.flatMap((e) =>
    typeof e === "object" && e !== null && kind in e ? [(e as Record<string, unknown>)[kind]] : [],
  );

describe("Story.fragment (Testing O1)", () => {
  it.fails("Testing O1: a subroutine alone enters at its default, hears its host events, and its exit is an exit record", async () => {
    const { ThreeDSecure } = await threeDs();
    const run = await Story.fragment(ThreeDSecure, { id: "shop/three-d-secure-alone" })
      .enter({ intentId: "pi_1" })
      .send(ThreeDSecure.E.Shown())
      .checkpoint("waiting")
      .send(ThreeDSecure.E.Answered({ authId: "auth_1" }))
      .checkpoint("passed")
      .run();

    expect(recordsOf(run.evidence, "exit")).toEqual(["Passed"]);
    expect(recordsOf(run.evidence, "callback")).toEqual([]);
  });

  it.fails("Testing O1: leaving a subroutine alone abandons it, and its `whenAbandoned` is one callback record", async () => {
    const { ThreeDSecure } = await threeDs();
    const run = await Story.fragment(ThreeDSecure, { id: "shop/three-d-secure-left" })
      .enter({ intentId: "pi_1" })
      .send(ThreeDSecure.E.Help())
      .leave()
      .checkpoint("left")
      .run();

    expect(recordsOf(run.evidence, "exit")).toEqual([]);
    expect(recordsOf(run.evidence, "callback")).toEqual(["onLeftOpen"]);
  });
});

import { describe, expect, it } from "vite-plus/test";
import { acme } from "../../../fixtures/session/app.ts";
import { names } from "./report.ts";

// The request gate and the shape digest, over the session shell and the shop header (Hydration R5,
// R6; ServerRendering O4, O6). The Stories' modules throw until the Story words are built.

const session = () => import("../../../fixtures/session/pending/hydration.ts");

const shop = () => import("../../../fixtures/shop/pending/hydration.ts");

describe("isolation throws before anything applies (Hydration R6; ServerRendering O6)", () => {
  it("Hydration R6, I3: another account's header throws HydrationScopeMismatch", async () => {
    await expect((await session()).otherAccountHeader.run()).rejects.toThrow(
      /HydrationScopeMismatch/,
    );
  });

  it("Hydration R6, I3: a second request's payload before ready throws HydrationCrossRequest", async () => {
    await expect((await session()).twoRequestsBeforeReady.run()).rejects.toThrow(
      /HydrationCrossRequest/,
    );
  });

  it("Hydration R1, R6: two segments of one request apply together before ready", async () => {
    const run = await (await session()).twoSegmentsBeforeReady.run();

    expect(names(run, "HydrationCrossRequest")).toBe(false);
    expect(run.checkpoints.booted.read(acme)).toBeDefined();
    expect(run.checkpoints.adopted.inspection.lazyEntries).toEqual([
      { id: "Workspace/Billing", state: "Adopted" },
    ]);
  });

  it("Hydration R6: after ready, a navigation's payload of another request applies", async () => {
    const run = await (await session()).navigationAfterReady.run();

    expect(run.checkpoints.first.read(acme)?.memory.name).toBe("Acme Server");
    expect(names(run, "HydrationCrossRequest")).toBe(false);
  });
});

describe("the shape digest leaves out props and emits (Hydration R5; ServerRendering O3)", () => {
  it("Hydration R5: today's header applies to a build that only added a prop and an emit", async () => {
    const run = await (await shop()).headerTitled.run();

    expect(names(run, "HydrationIncompatible")).toBe(false);
    expect(run.checkpoints.applied.inspection.actors.map((a) => a.actor)).toEqual([
      "Shop/MiniCart/header",
    ]);
  });
});

describe("the shape digest (Hydration R5, R6; ServerRendering O3, O4)", () => {
  it("Hydration R5, R6: a payload of a build whose mini cart memory differs is HydrationIncompatible, applies nothing and the client reads its cart", async () => {
    const run = await (await shop()).headerIncompatible.run();

    expect(names(run, "HydrationIncompatible")).toBe(true);
    expect(run.checkpoints.refused.inspection.actors).toEqual([]);
  });
});

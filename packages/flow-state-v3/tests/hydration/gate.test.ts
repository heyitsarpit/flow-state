import { describe, expect, it } from "vite-plus/test";
import { Story } from "../../src/host/testing/index.ts";
import { runRules } from "../../fixtures/rules.ts";
import { acme, guestSession } from "../../fixtures/session/app.ts";
import { BillingFake, IdentityFake } from "../../fixtures/session/server/layer.ts";
import { workspaceBillingSetup } from "../../fixtures/session/stories/billing.ts";
import { names } from "./report.ts";
import * as sessionStories from "../../fixtures/session/stories/hydration.ts";
import * as shopStories from "../../fixtures/shop/stories/hydration.ts";

// The request gate and the shape digest, over the session shell and the shop header (Hydration R5,
// R6; ServerRendering O4, O6).

const shell = (id: string) =>
  Story.app(workspaceBillingSetup, { id, fixtures: [IdentityFake, BillingFake], runRules });

// Another account's header reaches this workspace's page: it throws and applies nothing.
const otherAccountHeader = shell("session/other-account-header")
  .hydrate(sessionStories.otherOrgHeader, "org")
  .checkpoint("refused");

// Two requests' headers reach a page before it is ready: the second throws.
const twoRequestsBeforeReady = shell("session/two-requests-before-ready")
  .hydrate(sessionStories.orgHeader, "org")
  .hydrate(sessionStories.billingPage, "billing")
  .checkpoint("refused");

describe("isolation throws before anything applies (Hydration R6; ServerRendering O6)", () => {
  it("Hydration R6, I3: another account's header throws HydrationScopeMismatch", async () => {
    await expect(otherAccountHeader.run()).rejects.toThrow(/HydrationScopeMismatch/);
  });

  it("Hydration R6, I3: a second request's payload before ready throws HydrationCrossRequest", async () => {
    await expect(twoRequestsBeforeReady.run()).rejects.toThrow(/HydrationCrossRequest/);
  });

  it("Hydration R1, R6: two segments of one request apply together before ready", async () => {
    const run = await sessionStories.twoSegmentsBeforeReady.run();

    expect(names(run, "HydrationCrossRequest")).toBe(false);
    expect(run.checkpoints.booted.read(acme)).toBeDefined();
    expect(run.checkpoints.adopted.inspection.lazyEntries).toEqual([
      { id: "Workspace/Billing", state: "Adopted" },
    ]);
  });

  it("Hydration R6: after ready, a navigation's payload of another request applies", async () => {
    const run = await sessionStories.navigationAfterReady.run();

    expect(run.checkpoints.first.read(acme)?.memory.name).toBe("Acme Server");
    expect(names(run, "HydrationCrossRequest")).toBe(false);
  });
});

describe("the shape digest leaves out props and emits (Hydration R5; ServerRendering O3)", () => {
  it("Hydration R5: today's header applies to a build that only added a prop and an emit", async () => {
    const run = await shopStories.headerTitled.run();

    expect(names(run, "HydrationIncompatible")).toBe(false);
    expect(run.checkpoints.applied.inspection.actors.map((a) => a.actor)).toEqual([
      "Shop/MiniCart/header",
    ]);
  });
});

describe("the shape digest (Hydration R5, R6; ServerRendering O3, O4)", () => {
  it("Hydration R5, R6: a payload of a build whose mini cart memory differs is HydrationIncompatible, applies nothing and the client reads its cart", async () => {
    const run = await shopStories.headerIncompatible.run();

    expect(names(run, "HydrationIncompatible")).toBe(true);
    expect(run.checkpoints.refused.inspection.actors).toEqual([]);
  });
});

describe("the first ensure takes a hydrate's hold over with its ref's wiring (Hydration R12)", () => {
  it("Hydration R12: the guest's session, held as the server wired it, is shown through the guest's ref and reads the server's org name", async () => {
    const run = await sessionStories.guestHeld.run();

    expect(run.checkpoints.taken.read(guestSession)?.context.org).toBe("Globex Server");
  });

  it("Hydration R12, R17 (Story of the wrong ending): the first ensure's own use outlives the hold it took over, so the guest's session is still shown, wired as its ref says, ten seconds later", async () => {
    const run = await sessionStories.guestKept.run();

    expect(run.checkpoints.kept.read(guestSession)?.context.org).toBe("Globex Server");
    expect(run.checkpoints.kept.read(guestSession)?.lifecycle).toBe("active");
  });
});

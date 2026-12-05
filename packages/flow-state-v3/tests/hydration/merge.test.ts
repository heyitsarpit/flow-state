import { describe, expect, it } from "vite-plus/test";
import { mainFlow, miniCart } from "../../fixtures/shop/app.ts";
import type { Cut } from "../../src/host/testing/index.ts";
import { names } from "./report.ts";
import * as shopStories from "../../fixtures/shop/stories/hydration.ts";

// The merge table's non-entity rows over client work, one Story per cell, in the shop's header
// and checkout (Hydration R3, R7-R10; ServerRendering O3, O5; Records R9, R17).

// The cart reads the client's own tab asked for; the server's carry its tab name.
const clientReads = (cut: Cut) =>
  cut.calls.filter((call) => call.endpoint === "cart" && call.tab.name !== "server").length;

const linesOf = (cut: Cut) => Object.keys(cut.read(miniCart)?.memory.lines ?? {});

// The cart lines the mini cart shows: its read's data, its predictions applied.
const shownLines = (cut: Cut) =>
  (cut.read(miniCart)?.operations.cart ?? []).flatMap((row) =>
    "data" in row ? Object.keys(row.data?.lines ?? {}) : [],
  );

describe("an actor or entry the client lacks installs (Hydration R7, R10; ServerRendering O5)", () => {
  it("Hydration R7: the header opens with the server's line and reads nothing, the cart being fresh", async () => {
    const run = await shopStories.hydratedHeader.run();

    expect(linesOf(run.checkpoints.hydrated)).toEqual(["l1"]);
    expect(clientReads(run.checkpoints.hydrated)).toBe(0);
  });

  it("Hydration R3: the add the server answered is not sent again from the client", async () => {
    const run = await shopStories.hydratedHeader.run();

    expect(run.checkpoints.hydrated.calls.filter((c) => c.endpoint === "addLine")).toHaveLength(1);
  });

  it("Hydration R3, R7: a header captured with its read missing reads the cart on the client", async () => {
    const run = await shopStories.hydratedUnsettled.run();

    expect(clientReads(run.checkpoints.hydrated)).toBe(1);
  });
});

describe("the client's work wins (Hydration R7; ServerRendering O5)", () => {
  it("Hydration R7, I4: a quick add on the wire keeps its shown line over the server's empty cart", async () => {
    const run = await shopStories.headerOverPendingAdd.run();

    expect(shownLines(run.checkpoints.navigated)).toContain("l2");
    expect(linesOf(run.checkpoints.answered)).toContain("l2");
  });

  it("Hydration R7, I4: a read in flight keeps the client's read: no second read, and its answer lands", async () => {
    const run = await shopStories.headerOverReadInFlight.run();

    expect(clientReads(run.checkpoints.landed)).toBe(1);
  });

  it("Hydration R7: the live mini cart the shopper closed stays closed", async () => {
    const run = await shopStories.headerLiveWins.run();

    expect(run.checkpoints.navigated.read(miniCart)?.state).toBe("CLOSED");
  });

  it("Hydration R17 (Story of the wrong ending): the live mini cart that won is not held: its one use is the Story's own ensure", async () => {
    const run = await shopStories.headerLiveWins.run();

    expect(
      run.checkpoints.navigated.inspection.actors
        .filter((a) => String(a.actor) === "Shop/MiniCart/header")
        .map((a) => a.uses),
    ).toEqual([["story"]]);
  });

  it("Hydration R7: equal age keeps the client's empty cart over the server's cart with a line", async () => {
    const run = await shopStories.headerEqualAge.run();

    expect(linesOf(run.checkpoints.navigated)).toEqual([]);
  });

  it("Hydration R7, R10: the server's younger cart replaces the client's older read, which the live mini cart then shows, with no second client read", async () => {
    const run = await shopStories.headerYoungerServer.run();

    expect(linesOf(run.checkpoints.navigated)).toEqual(["l1"]);
    expect(clientReads(run.checkpoints.navigated)).toBe(1);
  });

  it("Hydration R7, R8: a saved draft beats the server's blank checkout at reload, whatever it holds", async () => {
    const run = await shopStories.draftOverServer.run();

    expect(run.checkpoints.reloaded.read(mainFlow)?.memory.form?.line1).toBe("12 Elm Street");
  });
});

describe("a payload applied later than it was captured (Hydration R7, R12; ServerRendering O5)", () => {
  it("Hydration R7: a prefetched payload older than the client's cart read keeps the client's cart and its new line", async () => {
    const run = await shopStories.headerOlderPayload.run();

    expect(linesOf(run.checkpoints.added)).toContain("l2");
    expect(linesOf(run.checkpoints.navigated)).toEqual(linesOf(run.checkpoints.added));
  });
});

describe("a payload applied twice changes nothing (Hydration R9; ServerRendering O5)", () => {
  it("Hydration R9, I5: the second application leaves the cut and evidence as the first", async () => {
    const run = await shopStories.headerTwice.run();

    expect(run.checkpoints.twice.read(miniCart)).toEqual(run.checkpoints.once.read(miniCart));
    expect(run.checkpoints.twice.inspection.resources).toEqual(
      run.checkpoints.once.inspection.resources,
    );
  });
});

describe("a commit in flight at capture (Hydration R3; ServerRendering O3)", () => {
  it("Hydration R3: the client is told DehydrateCommitInFlight and never sends the add", async () => {
    const run = await shopStories.hydratedAddInFlight.run();

    expect(names(run, "DehydrateCommitInFlight")).toBe(true);
    expect(
      run.checkpoints.hydrated.calls.filter(
        (c) => c.endpoint === "addLine" && c.tab.name !== "server",
      ),
    ).toHaveLength(0);
  });

  it("Hydration R2: settling past the bound reports DehydrateUnsettled", async () => {
    const run = await shopStories.hydratedUnsettled.run();

    expect(names(run, "DehydrateUnsettled")).toBe(true);
  });
});

describe("a hydrate holds what it inserted until the first ensure (Hydration R12; ServerRendering O5)", () => {
  it("Hydration R12: the server's closed mini cart, shown ten seconds after the page opened on it, is still closed", async () => {
    const run = await shopStories.closedHeaderHeld.run();

    expect(run.checkpoints.later.read(miniCart)?.state).toBe("CLOSED");
  });

  it("Hydration R12: so is one a navigation brought, shown ten seconds later", async () => {
    const run = await shopStories.closedHeaderNavigated.run();

    expect(run.checkpoints.later.read(miniCart)?.state).toBe("CLOSED");
  });
});

describe("a hydrate's hold ends as a mounted boundary's does (Hydration R12)", () => {
  it("Hydration R12: a held mini cart disposed before the Story shows it is made afresh, open, by the next show", async () => {
    const run = await shopStories.closedHeaderDisposed.run();

    expect(run.checkpoints.again.read(miniCart)?.state).toBe("SHOWN");
    expect(run.checkpoints.kept.read(miniCart)?.lifecycle).toBe("active");
  });

  it("Hydration R12: a payload waiting with a reloaded open's boot holds what it inserts once the boot is over", async () => {
    const run = await shopStories.closedHeaderBooting.run();

    expect(run.checkpoints.later.read(miniCart)?.state).toBe("CLOSED");
  });
});

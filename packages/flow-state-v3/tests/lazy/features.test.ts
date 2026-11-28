import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { explainerOpened } from "../../fixtures/wizard/stories/explainer.ts";
import { coverExplainer } from "../../fixtures/wizard/machines/explainer.ts";
import { lazyDetailOpened, secondCard } from "../../fixtures/kanban/stories/lazy-detail.ts";
import type { StoryRun } from "../../src/host/testing/index.ts";
import { entriesOf } from "./entries.ts";

// The wizard's explainer and the tracker's card panel as lazy entries (the catalog's step 15;
// Host R20; Records R9; LazyFeatures O2, O3, O4's Story clause).

const notAdopted = (run: StoryRun) =>
  run.evidence.flatMap((e) =>
    Evidence.$is("SendTargetAbsent")(e) && e.reason === "NotAdopted" ? [e.event] : [],
  );

describe("the wizard's explainer (Host R20; Records R9; LazyFeatures O2, O3)", () => {
  it("Host R20: a page turn sent before the explainer is opened drops NotAdopted and opens nothing", async () => {
    const run = await explainerOpened.run();

    expect(notAdopted(run)).toEqual(["Next"]);
    expect(entriesOf(run.checkpoints.before.inspection)["Wizard/Explainer"]).toBe("Inactive");
    expect(run.checkpoints.before.read(coverExplainer)).toBeUndefined();
  });

  it("Records R9; LazyFeatures O3: after a reload the explainer is unopened again and, opened, is on the page the reader left", async () => {
    const run = await explainerOpened.run();

    expect(run.checkpoints.reading.read(coverExplainer)?.memory.page).toBe(1);
    expect(entriesOf(run.checkpoints.reloaded.inspection)["Wizard/Explainer"]).toBe("Inactive");
    expect(run.checkpoints.reopened.read(coverExplainer)?.memory.page).toBe(1);
  });
});

describe("the tracker's card panel (Host R20; LazyFeatures O2)", () => {
  it("Host R20: the menu asked before any panel opened drops NotAdopted; opened, the panel's menu opens and lists the roadmap's columns", async () => {
    const run = await lazyDetailOpened.run();
    const menu = run.checkpoints.menu.read(secondCard);

    expect(notAdopted(run)).toEqual(["OpenMenu"]);
    expect(entriesOf(run.checkpoints.board.inspection)["Kanban/CardDetail"]).toBe("Inactive");
    expect(menu?.state).toBe("MENU");
    expect((menu?.context.columns ?? []).length > 0).toBe(true);
  });
});

describe("Stories never call load (LazyFeatures O4's Story clause; Host R20, I37)", () => {
  it("Host I37: a Story over a lazy app adopts only through its own ensure, and the entry is Adopted from then on", async () => {
    const run = await explainerOpened.run();

    expect(entriesOf(run.checkpoints.reading.inspection)["Wizard/Explainer"]).toBe("Adopted");
  });
});

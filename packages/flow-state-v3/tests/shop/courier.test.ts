import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { CheckoutFlow } from "../../fixtures/shop/machines/checkout-flow.ts";
import { turnsOf } from "../../src/host/testing/index.ts";
import { played } from "../rules/played.ts";
import { sweptClean } from "../fragments.ts";

// The address form asks its host whether a line may be typed (a guard port, `Flow.guard`); a host
// that leaves it unfilled takes every line. Expected results: Machines O1 (ports are required
// unless wrapped in Flow.optional; an optional guard allows; a part's refusal refuses its whole
// turn), O4, Testing O1 (a fragment Story's `guards(answers)` stand-in, default allow). No source:
// no upstream test has a fragment that asks its host.

const stories = () => import("../../fixtures/shop/stories/courier.ts");

const flowOf = async () => (await import("../../fixtures/shop/courier-app.ts")).couriered;

describe("the courier's longest line (Machines O1, O4)", () => {
  it("Machines O1, O4: the checkout takes a line its courier prints and refuses one a character longer: the whole typing turn is refused, and the form keeps its line", async () => {
    const { courierLine, LINE_35 } = await stories();
    const run = await played(courierLine);
    const flow = await flowOf();

    const typed = turnsOf(run, CheckoutFlow.E.AddressTyped);

    expect(run.checkpoints.taken.read(flow)?.memory.form).toEqual(
      expect.objectContaining({ line1: LINE_35, edits: 1 }),
    );
    expect(run.checkpoints.refused.read(flow)?.memory.form).toEqual(
      expect.objectContaining({ line1: LINE_35, edits: 1 }),
    );
    expect(typed).toHaveLength(1);
    expect(run.evidence.filter(Evidence.$is("Issue"))).not.toEqual([]);
  });

  it("Machines O1, O4: the filling reads the checkout's own memory: with express chosen, a line the standard courier took is refused and a 30-character one taken", async () => {
    const { courierExpress, LINE_30, LINE_35 } = await stories();
    const run = await played(courierExpress);
    const flow = await flowOf();

    expect(run.checkpoints.refused.read(flow)?.memory.form).toEqual(
      expect.objectContaining({ line1: LINE_35 }),
    );
    expect(run.checkpoints.taken.read(flow)?.memory.form).toEqual(
      expect.objectContaining({ line1: LINE_30 }),
    );
    // The 35-character line under express is a refused turn: the first and the 30-character
    // lines are the only typing turns, and the refusal is an Issue.
    expect(turnsOf(run, CheckoutFlow.E.AddressTyped)).toHaveLength(2);
    expect(run.evidence.filter(Evidence.$is("Issue"))).not.toEqual([]);
  });

  it("Machines O1, Testing O1: the form alone takes every line; with the stand-in host saying no it takes none", async () => {
    const { formAlone, LINE_36 } = await stories();
    const run = await formAlone.run();

    expect(run.checkpoints.taken.memory).toEqual(
      expect.objectContaining({ line1: LINE_36, edits: 1 }),
    );
    expect(run.checkpoints.refused.memory).toEqual(
      expect.objectContaining({ line1: LINE_36, edits: 1 }),
    );
  });

  it("Changes I14: a reload at sampled steps of the courier Stories breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).courierStories));
  });
});

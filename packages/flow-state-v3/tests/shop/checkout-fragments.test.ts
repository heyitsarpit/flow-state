import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import type { Cut } from "../../src/host/testing/index.ts";
import { LIMITS, playedFragments, sweptClean, under } from "../fragments.ts";

// Fragments in the shop's checkout: `AddressForm`, a trait on the ADDRESS node, and `ThreeDSecure`,
// a subroutine state. Expected results are Machines O1 and O2 (a subroutine is left by an exit, or
// abandoned by a transition that exits it; an exit is a finish), the Changes Spec's End table (Exit
// runs nothing; Left runs `whenAbandoned` inside the turn) and R5 (a reload fires no
// `whenAbandoned`).

const stories = () => import("../../fixtures/shop/stories/fragments.ts");

const flowAt = async (cut: Cut) =>
  cut.read((await import("../../fixtures/shop/grown-app.ts")).flow);

describe("the address form, a node trait (Changes R13, R16; Machines O1)", () => {
  it("Changes R13: the form lives while its node is on the chain, its input read from the host at its start", async () => {
    const run = await playedFragments((await stories()).addressDraft);

    expect((await flowAt(run.checkpoints.typing))?.memory.form).toEqual({
      line1: "12 Canal St",
      edits: 2,
    });
  });

  it("Changes R16: leaving the node ends the form (Left) and its `whenAbandoned` hands the typed line back in the same turn", async () => {
    const run = await playedFragments((await stories()).addressDraft);
    const left = await flowAt(run.checkpoints.left);

    expect(left?.state).toBe("BROWSING");
    expect(left?.memory.form).toBeUndefined();
    expect(left?.memory.draft).toBe("12 Canal St");
  });

  it("Changes Instances: entering the node again starts a new form with fresh memory, its input the draft handed back", async () => {
    const run = await playedFragments((await stories()).addressDraft);

    expect((await flowAt(run.checkpoints.resumed))?.memory.form).toEqual({
      line1: "12 Canal St",
      edits: 0,
    });
  });

  it("Changes Instances: an ended form's own memory is what its `whenAbandoned` mapper reads, beside the host's own write in the same turn", async () => {
    const run = await playedFragments((await stories()).addressDraft);
    const entered = await flowAt(run.checkpoints.entered);

    expect(entered?.state).toBe("SHIPPING.METHOD");
    expect(entered?.memory.line1).toBe("12 Canal Street");
    expect(entered?.memory.draft).toBe("12 Canal Street, Flat 2");
  });
});

describe("the bank's check, a subroutine (Machines O1, O2; Changes R16, I8)", () => {
  it("Machines O2: a subroutine state is entered at its default, its slice shown under the state's name", async () => {
    const run = await playedFragments((await stories()).challengePassed);
    const open = await flowAt(run.checkpoints.open);

    expect(under(open?.state ?? "", "CHALLENGE")).toBe(true);
    expect(open?.memory.CHALLENGE).toMatchObject({ intentId: "pi_1", helpOpened: 0 });
  });

  it("Machines O2: an exit is a finish: the host's exit filling moves it, and no `whenAbandoned` runs", async () => {
    const run = await playedFragments((await stories()).challengePassed);
    const passed = await flowAt(run.checkpoints.passed);

    expect(passed?.state).toBe("PAY");
    expect(passed?.memory.authId).toBe("auth_1");
    expect(passed?.memory.notice).toBe("");
    expect(passed?.memory.CHALLENGE).toBeUndefined();
  });

  it("Machines O2: a decline by the subroutine's exit is a finish, its payload in the host's filling", async () => {
    const run = await playedFragments((await stories()).challengeDeclined);
    const declined = await flowAt(run.checkpoints.declined);

    expect(declined?.state).toBe("PAY");
    expect(declined?.memory.notice).toBe("Your bank declined (insufficient_funds).");
  });

  it("Changes R16: a subroutine left by the host's own transition is abandoned, and told once in that turn", async () => {
    const run = await playedFragments((await stories()).challengeBack);
    const left = await flowAt(run.checkpoints.left);

    expect(left?.state).toBe("PAY");
    expect(left?.memory.notice).toBe("The bank's check for pi_1 was left open.");
    expect(left?.memory.CHALLENGE).toBeUndefined();
  });

  it("Machines O2: an exit taken from the subroutine's own schedule is a finish too", async () => {
    const run = await playedFragments((await stories()).challengeTimedOut);
    const out = await flowAt(run.checkpoints["timed out"]);

    expect(out?.state).toBe("PAY");
    expect(out?.memory.notice).toBe("The bank's check timed out.");
  });

  it("Changes R16: an emptied cart takes the checkout back to browsing, abandoning the open check, told once", async () => {
    const run = await playedFragments((await stories()).challengeCartEmptied);
    const emptied = await flowAt(run.checkpoints.emptied);

    expect(emptied?.state).toBe("BROWSING");
    expect(emptied?.memory.notice).toBe("The bank's check for pi_1 was left open.");
  });

  it("Changes R5, I14: a reload mid-check keeps the subroutine's slice and state, and fires no `whenAbandoned`", async () => {
    const run = await playedFragments((await stories()).challengeReloaded);
    const help = await flowAt(run.checkpoints.help);
    const reloaded = await flowAt(run.checkpoints.reloaded);

    expect(reloaded?.state).toBe(help?.state);
    expect(reloaded?.memory.CHALLENGE).toEqual(help?.memory.CHALLENGE);
    expect(reloaded?.memory.notice).toBe("");
    expect((await flowAt(run.checkpoints["closed help"]))?.memory.CHALLENGE).toMatchObject({
      helpOpened: 1,
    });
  });

  it(
    "Changes I14: a reload at sampled steps of the checkout fragments Stories breaks no run rule",
    async () => {
      await sweptClean(Object.values((await stories()).checkedStories));
    },
    LIMITS.fragmentSweep,
  );
});

describe("a payment on the wire when the tab closes (Changes R16; Restore R3)", () => {
  it("Changes R16: closing the tab fires no listed cancel; the card form's payment lands and its ending is heard on the next open, unknown Restored, never cancelled", async () => {
    const run = await playedFragments((await stories()).paymentTabClosed);

    const ended = run.evidence.flatMap((e) =>
      Evidence.$is("Ended")(e) && e.operation === "card.pay" ? [`${e.channel} ${e.reason}`] : [],
    );

    expect((await flowAt(run.checkpoints.paying))?.memory.card).toMatchObject({
      outcome: "paying",
    });
    expect(ended).toEqual(["unknown Restored"]);
    expect((await flowAt(run.checkpoints.reopened))?.memory.card).toMatchObject({
      intentId: "pi-main",
      outcome: "unsure",
    });
  });
});

describe("a payment on the wire when the Runtime is disposed (Changes R16, Runtime disposal)", () => {
  it("Changes R16: a Runtime's disposal is the process ending: it applies no cancel the card form lists, so the payment is not cancelled", async () => {
    const run = await playedFragments((await stories()).paymentRuntimeDisposed);

    expect(
      run.evidence.flatMap((e) =>
        Evidence.$is("Ended")(e) && e.operation === "card.pay" ? [`${e.channel} ${e.reason}`] : [],
      ),
    ).toEqual([]);
    expect(run.checkpoints.paying.calls.map((c) => c.endpoint)).toContain("confirm");
  });
});

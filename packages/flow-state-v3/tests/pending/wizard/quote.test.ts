import { describe, expect, it } from "vite-plus/test";
import type { Cut } from "../../../src/host/testing/index.ts";
import { playedFragments, sweptClean } from "../fragments.ts";

// Subroutines in the wizard's `Quote`: `Driver` placed at two depths (DETAILS.MAIN_DRIVER and
// EXTRAS.NAMED.SECOND_DRIVER) and `Vehicle`, a leaf subroutine. Expected results are Machines O1
// and O2 (entered at its default; left by an exit, or abandoned by a transition that exits it;
// an optional callback ignores) and the Changes Spec's End table and R5. The fixture loads inside
// each test, since `subroutine` is not built.

const stories = () => import("../../../fixtures/wizard/pending/stories.ts");

const adaAt = async (cut: Cut) => cut.read((await stories()).ada);

describe("a subroutine at two depths (Machines O1, O2; Changes R13)", () => {
  it.fails("Machines O2: the main driver's step runs its own states and leaves by its exit into the car", async () => {
    const run = await playedFragments((await stories()).quoteUsual);
    const claims = await adaAt(run.checkpoints["main claims"]);
    const car = await adaAt(run.checkpoints.car);

    expect(claims?.state).toMatch(/^DETAILS\.MAIN_DRIVER/u);
    expect(claims?.memory.MAIN_DRIVER).toMatchObject({ licence: "LOVEL-815" });
    expect(car?.state).toBe("CAR");
    expect(car?.memory.car).toBeNull();
    expect(car?.memory.main).toEqual({ licence: "LOVEL-815", claims: 1 });
    expect(car?.memory.MAIN_DRIVER).toBeUndefined();
  });

  it.fails("Machines O1: the same subroutine placed three levels deep runs alone there, its slice under its own state's name", async () => {
    const run = await playedFragments((await stories()).quoteUsual);
    const second = await adaAt(run.checkpoints["second driver"]);
    const cover = await adaAt(run.checkpoints.cover);

    expect(second?.state).toMatch(/^EXTRAS\.NAMED\.SECOND_DRIVER/u);
    expect(second?.memory.SECOND_DRIVER).toMatchObject({ licence: "" });
    expect(cover?.state).toBe("EXTRAS.NAMED.COVER");
    expect(cover?.memory.second).toEqual({ licence: "BYRON-788", claims: 0 });
    expect(cover?.memory.car).toEqual({ make: "Volvo", year: 2019 });
  });

  it.fails("Machines O2: history through a nested compound returns to the step left, not into a finished subroutine", async () => {
    const run = await playedFragments((await stories()).quoteUsual);

    expect((await adaAt(run.checkpoints["back to extras"]))?.state).toBe("EXTRAS.NAMED.COVER");
  });
});

describe("a subroutine abandoned or skipped (Changes R16, I8; Machines O1)", () => {
  it.fails("Changes R16: Back from the driver's claims abandons the step, and it hands its licence back once, in that turn", async () => {
    const run = await playedFragments((await stories()).quoteBackMidDriver);
    const holder = await adaAt(run.checkpoints["holder again"]);

    expect(holder?.state).toBe("DETAILS.HOLDER");
    expect(holder?.memory.licenceDraft).toBe("LOVEL-815");
    expect(holder?.memory.MAIN_DRIVER).toBeUndefined();
  });

  it.fails("Changes Instances: entering the step again starts a new driver at its default, its input the licence handed back", async () => {
    const run = await playedFragments((await stories()).quoteBackMidDriver);

    expect((await adaAt(run.checkpoints["driver again"]))?.memory.MAIN_DRIVER).toMatchObject({
      licence: "LOVEL-815",
    });
  });

  it.fails("Machines O2: a skip by the driver's own exit hands nothing back, though a licence was typed; the second placement leaves its optional callback unfilled", async () => {
    const run = await playedFragments((await stories()).quoteSecondSkipped);
    const cover = await adaAt(run.checkpoints.cover);

    expect(cover?.state).toBe("EXTRAS.NAMED.COVER");
    expect(cover?.memory.second).toBeNull();
    expect(cover?.memory.licenceDraft).toBe("");
  });
});

describe("a subroutine across reloads (Changes R5, I14; S9 at the deepest)", () => {
  it.fails("Changes I14: a reload at the deepest subroutine screen keeps its state and slice, and the quote goes on from it", async () => {
    const run = await playedFragments((await stories()).quoteReloadedDeep);
    const deepest = await adaAt(run.checkpoints.deepest);

    expect(await adaAt(run.checkpoints.reloaded)).toMatchObject({
      state: deepest?.state,
      memory: { SECOND_DRIVER: deepest?.memory.SECOND_DRIVER, licenceDraft: "" },
    });
    expect((await adaAt(run.checkpoints.cover))?.memory.second).toEqual({
      licence: "BYRON-788",
      claims: 2,
    });
  });

  it.fails("Changes I14: a reload at every step of the quote Stories breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).quoteStories));
  });
});

describe("turns a subroutine refuses (Changes W3, W7)", () => {
  it.fails("Changes W3: the host's own move and the subroutine's exit in one turn are two changers, so the turn is refused whole, with one issue", async () => {
    const run = await playedFragments((await stories()).quoteTwoMoves);
    const refused = await adaAt(run.checkpoints.refused);

    expect(refused?.state).toMatch(/^DETAILS\.MAIN_DRIVER/u);
    expect(refused?.memory.MAIN_DRIVER).toMatchObject({ licence: "" });
    expect(refused?.issues).toHaveLength(1);
  });

  it.fails("Changes W7: a `whenAbandoned` mapper that throws refuses the leaving turn whole: the step stays, nothing is handed back, one issue", async () => {
    const run = await playedFragments((await stories()).quoteUnreadableLicence);
    const refused = await adaAt(run.checkpoints.refused);

    expect(refused?.state).toMatch(/^DETAILS\.MAIN_DRIVER/u);
    expect(refused?.memory.MAIN_DRIVER).toMatchObject({ licence: "LOVEL?815" });
    expect(refused?.memory.licenceDraft).toBe("");
    expect(refused?.issues).toHaveLength(1);
  });
});

import { describe, expect, it } from "vite-plus/test";
import type { Cut } from "../../../src/host/testing/index.ts";
import { played } from "../../rules/played.ts";
import { sweptClean } from "../fragments.ts";

// Transfers' extra check, the `StepUp` subroutine in `TransferForm` (not persisted). Expected
// results: Machines O1, O2 (entered at its state; left by an exit or abandoned by a host
// transition), Records (a form not persisted starts again after a reload).

const stories = () => import("../../../fixtures/transfers/pending/stories.ts");

const formAt = async (cut: Cut) =>
  cut.read((await import("../../../fixtures/transfers/pending/app.ts")).checkedForm);

describe("the extra check (Machines O1, O2; Changes R16)", () => {
  it.fails("Machines O2: a large ready transfer goes into the check; a refused code stays in it, an accepted one exits verified", async () => {
    const run = await played((await stories()).stepUpVerified);

    expect((await formAt(run.checkpoints.checking))?.state).toMatch(/^STEP_UP/u);
    expect((await formAt(run.checkpoints.confirmed))?.state).toBe("CONFIRMED");
    expect((await formAt(run.checkpoints.confirmed))?.memory.STEP_UP).toBeUndefined();
  });

  it.fails("Machines O2: three refused codes take the check's failing exit, its payload in the host's filling", async () => {
    const run = await played((await stories()).stepUpFailed);
    const failed = await formAt(run.checkpoints.failed);

    expect(failed?.state).toBe("EDITING");
    expect(failed?.memory.notice).toBe("the check failed after 3 codes");
  });

  it.fails("Machines O2: a change of account mid-check is the form's own transition, abandoning the check; the form is not persisted, so a reload starts it again", async () => {
    const run = await played((await stories()).stepUpAbandoned);

    expect((await formAt(run.checkpoints.abandoned))?.state).toBe("EDITING");
    expect((await formAt(run.checkpoints.abandoned))?.memory.STEP_UP).toBeUndefined();
    expect((await formAt(run.checkpoints.reloaded))?.state).toBe("EDITING");
  });

  it.fails("Changes I14: a reload at every step of the extra-check Stories breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).stepUpStories));
  });
});

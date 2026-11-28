import { describe, expect, it } from "vite-plus/test";
import { plan } from "../../fixtures/draft/app.ts";
import { saveQuota } from "../../fixtures/draft/stories/storage.ts";

// Step 13 in the draft editor (Persistence O3, O6; Host R19): a full store never throws into the
// editor and never loses the text it holds.

describe("a full store and the editor (Persistence O3, O6)", () => {
  it("Persistence O6 (Story of the wrong ending): a save refused for quota is not sent, the editor keeps its text and says so; the next edit is saved", async () => {
    const run = await saveQuota.run();
    const full = run.checkpoints.full.read(plan);

    // Wrong ending: the text gone from the editor, or a save sent unsaved.
    expect(full?.memory.body).toBe("second draft");
    expect(full?.memory.notice.startsWith("not saved")).toBe(true);
    expect(run.checkpoints.saved.read(plan)?.memory.notice).toBe("saved");
  });
});

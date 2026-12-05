import { describe, expect, it } from "vite-plus/test";
import {
  editedPreferences,
  preferencesEditedOver,
  preferencesSaved,
} from "../../fixtures/kanban/stories/preferences-release.ts";
import { reportsWithReasons } from "../restore/opens.ts";
import { played } from "../rules/played.ts";

// The member's preferences across a second release that reorders a field, renames one and adds
// one. Expected results: Records R7's reference table, memory row (reordered fields read as saved,
// a field the build lacks is dropped and reported FieldDropped, one the record lacks starts at its
// initial) and I14.

const PREFERENCES = "actor/Kanban/Preferences/main";

describe("preferences across a definition edit (Records R7)", () => {
  it("Records R7: the reordered count reads as saved, the renamed length is dropped and reported and starts at its initial, and reduced motion starts off", async () => {
    const first = await played(preferencesSaved);
    const run = await played(preferencesEditedOver(first.checkpoints.saved.records.stored));

    expect(run.checkpoints.restored.read(editedPreferences)?.memory).toEqual({
      visibleToasts: 2,
      toastSeconds: 5,
      reducedMotion: false,
    });
    expect(
      reportsWithReasons(run, 2)
        .filter((r) => r.code === "FieldDropped" && r.record === PREFERENCES)
        .map((r) => r.reason.includes("toastMs")),
    ).toEqual([true]);
    expect(run.checkpoints.reduced.read(editedPreferences)?.memory.reducedMotion).toBe(true);
  });
});

import { describe, expect, it } from "vite-plus/test";
import { playedFragments } from "../fragments.ts";
import { Option } from "effect";
import type { Cut } from "../../src/host/testing/index.ts";

// A raise from a trait into its own `.each` copies: `Composer`'s StopAll into its uploads (Changes
// R15, W10). The fixture loads inside each test, since `trait` is not built.

const stories = () => import("../../fixtures/chat/stories/fragments.ts");

const uploadsAt = async (cut: Cut) =>
  cut.read((await import("../../fixtures/chat/grown-app.ts")).general)?.memory.composer?.uploads;

describe("a raise from a trait into its copies (Changes R15, W10)", () => {
  it("Changes R15: StopAll raised by the composer reaches each of its upload copies once, and each stops its upload on the wire", async () => {
    const run = await playedFragments((await stories()).composerStopAll);

    expect(
      ((await uploadsAt(run.checkpoints.stopped)) ?? []).map((u) => [u.key, u.stopped]),
    ).toEqual([
      ["photo", true],
      ["menu", true],
      ["map", true],
    ]);

    const lanes = run.checkpoints.stopped.unsettled
      .flatMap((u) => u.lanes)
      .filter((l) => l.operation.endsWith("upload"));

    const keys = lanes.map((l) => Option.getOrElse(l.key, () => ""));

    expect(keys).toHaveLength(3);
    expect(["map", "menu", "photo"].every((ref) => keys.some((k) => k.includes(ref)))).toBe(true);
    expect(lanes.every((l) => l.state === "Held")).toBe(true);
  });
});

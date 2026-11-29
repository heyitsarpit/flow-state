import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { showThenWait } from "../../../fixtures/kanban/pending/story-words.ts";
import { StoryFrame } from "../../../src/host/testing/index.ts";
import { played } from "../../rules/played.ts";

// The testing route's built declarations and StoryFrame (Stories R15, R27; Package O1).

const declarations = () =>
  readFileSync(new URL("../../../dist/host/testing/index.d.mts", import.meta.url), "utf8");

describe("the flow-state/testing route (Stories R15)", () => {
  it("Stories R15: the built route declares Story, Fake, propertyTest, domainPropertyOptions, StoryFrame and the named errors", () => {
    const text = declarations();

    for (const name of [
      "Story",
      "Fake",
      "propertyTest",
      "domainPropertyOptions",
      "StoryFrame",
      "StoryInvalidCommand",
      "StoryFakeError",
      "SubjectAbsent",
      "AmbiguousRead",
      "InvalidDuration",
      "DuplicateFixture",
    ])
      expect(text).toContain(name);
  });
});

describe("StoryFrame (Stories R27, I32)", () => {
  it("Stories R27: rendering a frame of a run starts nothing and does not throw", async () => {
    const run = await played(showThenWait());
    const [frame] = run.frames;

    expect(frame).toBeDefined();
    expect(() => (frame === undefined ? undefined : StoryFrame({ frame }))).not.toThrow();
  });
});

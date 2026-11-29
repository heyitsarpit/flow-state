import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

// The testing route's built declarations and StoryFrame (Stories R15, R27; Package O1).

const declarations = () =>
  readFileSync(new URL("../../dist/host/testing/index.d.mts", import.meta.url), "utf8");

describe("the flow-state/testing route (Stories R15)", () => {
  it("Stories R15: the built route declares Story, Fake, propertyTest, StoryFrame and the named errors", () => {
    const text = declarations();

    for (const name of [
      "Story",
      "Fake",
      "propertyTest",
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

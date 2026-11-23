import { describe, expect, it } from "vite-plus/test";
import { DocumentMachine } from "../../fixtures/draft/machines/document.ts";
import { documentStory } from "../../fixtures/draft/stories/document.ts";
import { checked } from "../rules/rules.ts";

// A document opened as a local actor, a preview the author never keeps: a local identity never
// has a record (WriteAhead I3; Records R8, I12).

describe("a local document (WriteAhead I3; Records R8, I12)", () => {
  it("WriteAhead I3: a document created as a local actor writes no record of its own", async () => {
    const run = checked(
      await documentStory("draft/local-preview")
        .create(DocumentMachine, { input: { id: "preview" } })
        .checkpoint("created")
        .run(),
    );

    const keys = [...run.checkpoints.created.records.stored.keys()];

    expect(keys.filter((key) => key.includes("preview") || key.includes("/~"))).toEqual([]);
  });
});

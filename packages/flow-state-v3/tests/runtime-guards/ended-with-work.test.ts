import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { plan } from "../../fixtures/draft/app.ts";
import { Document, DocumentMachine } from "../../fixtures/draft/machines/document.ts";
import { Docs } from "../../fixtures/draft/server/docs.ts";
import { documentStory } from "../../fixtures/draft/stories/document.ts";
import type { StoryRun } from "../../src/host/testing/index.ts";
import { actorRef } from "../../src/index.ts";

// EndedWithWork (Host R23, I41): two documents opened while their loads are held, both left, past
// the grace. Expected results: both end, each read is stopped, and one EndedWithWork names the
// document machine's read, not one per document. A document whose load landed before it was left
// ends with nothing out and is not warned of.

// The EndedWithWork records of a run, as the evidence's fields read.
const Warned = Schema.Struct({
  _tag: Schema.Literal("EndedWithWork"),
  work: Schema.String,
  operation: Schema.String,
});

const warnings = (run: StoryRun<string>) =>
  run.evidence.flatMap((e) => Option.toArray(Schema.decodeUnknownOption(Warned)(e)));

const finished = (run: StoryRun<string>) => run.evidence.filter(Evidence.$is("Finished")).length;

const notes = actorRef(DocumentMachine, { id: "doc-2" });

describe("an actor whose end stops live work (Host R23, I41)", () => {
  it("Host R23, I41: two documents left while loading end at the grace with one EndedWithWork for the document read", async () => {
    const run = await documentStory("draft/closed-while-loading")
      .ensure(notes)
      .world(Docs.document.hold(), Docs.document.hold())
      .send(plan, Document.E.Open())
      .send(notes, Document.E.Open())
      .detach(plan)
      .detach(notes)
      .advance("1 second")
      .checkpoint("ended")
      .run();

    expect(finished(run)).toBe(2);
    expect(warnings(run).map((e) => [e.work, e.operation])).toEqual([["read", "document"]]);
  });

  it("Host R23 (must not): a document whose load landed before it was left ends with no warning", async () => {
    const run = await documentStory("draft/closed-after-loading")
      .send(plan, Document.E.Open())
      .detach(plan)
      .advance("1 second")
      .checkpoint("ended")
      .run();

    expect(finished(run)).toBe(1);
    expect(warnings(run)).toEqual([]);
  });
});

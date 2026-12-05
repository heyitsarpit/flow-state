import { samplesOf } from "../../../src/host/testing/index.ts";
import { sectioned } from "../grown-app.ts";
import { Document } from "../machines/document.ts";
import { Docs } from "../server/docs.ts";
import { Images } from "../server/images.ts";
import { sectionsStory } from "./fragments.ts";

/**
 * What an author does with a document's sections, for generated runs: sections added (an empty
 * id among them), images of size 0 and 2^53 attached, replaced and removed, a section deleted,
 * and the document closed and opened.
 */
export const sectionsSamples = samplesOf({
  id: "draft-sections",
  story: sectionsStory("draft-sections/samples"),
  names: { setup: "sectionsSetup", fixtures: ["DocsFake", "ImagesFake"] },
  actors: { sectioned },
  servers: { Docs, Images },
  failures: [],
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(sectioned, Document.E.Open())
      .send(sectioned, Document.E.AddSection({ id: "s1", heading: "Goals" }))
      .send(sectioned, Document.E.AddSection({ id: "", heading: "" }))
      .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i1", size: 0 }))
      .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 2 ** 53 }))
      .send(sectioned, Document.E.DetachImage({ section: "s1" }))
      .send(sectioned, Document.E.RemoveSection({ id: "s1" }))
      .send(sectioned, Document.E.Close()),
});

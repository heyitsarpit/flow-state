import { Story } from "../../../src/host/testing/index.ts";
import { Images } from "../server/images.ts";
import { DocsFake, ImagesFake } from "../server/layer.ts";
import { sectioned, sectionsSetup } from "../grown-app.ts";
import { Document } from "../machines/document.ts";

/**
 * The grown draft app over its documents fake: every sections Story starts here.
 */
export const sectionsStory = (id: string) =>
  Story.app(sectionsSetup, { id, fixtures: [DocsFake, ImagesFake] });

/**
 * The plan open with three sections, an image going up in the second.
 */
export const withImage = (id: string) =>
  sectionsStory(id)
    .ensure(sectioned)
    .send(sectioned, Document.E.Open())
    .send(sectioned, Document.E.AddSection({ id: "goals", heading: "Goals" }))
    .send(sectioned, Document.E.AddSection({ id: "risks", heading: "Risks" }))
    .send(sectioned, Document.E.AddSection({ id: "dates", heading: "Dates" }))
    .world(Images.put.hold())
    .send(sectioned, Document.E.AttachImage({ section: "risks", image: "chart-1", size: 2048 }));

/**
 * The image is replaced while the first is on the wire, so the first is stopped; the second lands.
 */
export const imageReplaced = withImage("draft/image-replaced")
  .checkpoint("uploading")
  .world(Images.put.hold())
  .send(sectioned, Document.E.AttachImage({ section: "risks", image: "chart-2", size: 4096 }))
  .checkpoint("replaced");

/**
 * The section is deleted while its image is on the wire: the section ends, its image with it, and
 * the upload is stopped.
 */
export const sectionDeleted = withImage("draft/section-deleted")
  .send(sectioned, Document.E.RemoveSection({ id: "risks" }))
  .checkpoint("deleted");

/**
 * The document is closed while the image is on the wire and opened again: the sections wait as they
 * were, the image's upload with them, and come back.
 */
export const sectionsClosed = withImage("draft/sections-closed")
  .send(sectioned, Document.E.Close())
  .checkpoint("closed")
  .reload()
  .checkpoint("reloaded")
  .send(sectioned, Document.E.Open())
  .checkpoint("open again");

/**
 * The document's actor is disposed while the image is on the wire: the upload's cancel is listed
 * but kept from the actor's disposal, so the put goes on.
 */
export const imageDocumentDisposed = withImage("draft/image-document-disposed")
  .dispose(sectioned)
  .checkpoint("disposed");

/**
 * Every sections Story, by name.
 */
/**
 * Two sections take one image at once: each section's upload is its own, so neither cancels the
 * other, and both land.
 */
export const imageShared = sectionsStory("draft/image-shared")
  .ensure(sectioned)
  .send(sectioned, Document.E.Open())
  .send(sectioned, Document.E.AddSection({ id: "goals", heading: "Goals" }))
  .send(sectioned, Document.E.AddSection({ id: "risks", heading: "Risks" }))
  .world(Images.put.hold())
  .send(sectioned, Document.E.AttachImage({ section: "goals", image: "logo", size: 512 }))
  .world(Images.put.hold())
  .send(sectioned, Document.E.AttachImage({ section: "risks", image: "logo", size: 512 }))
  .checkpoint("both uploading")
  .world(Images.put.release(), Images.put.release())
  .checkpoint("both landed");

export const sectionsStories = {
  imageShared,
  imageReplaced,
  sectionDeleted,
  sectionsClosed,
  imageDocumentDisposed,
};

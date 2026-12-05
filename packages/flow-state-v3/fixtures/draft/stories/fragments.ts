import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Images } from "../server/images.ts";
import { DocsFake, ImagesFake } from "../server/layer.ts";
import { sectioned, sectionsSetup } from "../grown-app.ts";
import { Document } from "../machines/document.ts";

/**
 * The grown draft app over its documents fake: every sections Story starts here.
 */
export const sectionsStory = (id: string) =>
  Story.app(sectionsSetup, { id, fixtures: [DocsFake, ImagesFake], runRules });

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

/**
 * Every sections Story, by name.
 */
export const sectionsStories = {
  imageShared,
  imageReplaced,
  sectionDeleted,
  sectionsClosed,
  imageDocumentDisposed,
};

const oneImage = (id: string) =>
  sectionsStory(id)
    .ensure(sectioned)
    .send(sectioned, Document.E.Open())
    .send(sectioned, Document.E.AddSection({ id: "s1", heading: "Goals" }))
    .world(Images.put.hold())
    .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 1 }));

const addedAgain = (story: ReturnType<typeof oneImage>) =>
  story
    .send(sectioned, Document.E.RemoveSection({ id: "s1" }))
    .send(sectioned, Document.E.AddSection({ id: "s1", heading: "Goals" }))
    .send(sectioned, Document.E.Open())
    .world(Images.put.hold())
    .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 1 }))
    .checkpoint("added again");

/**
 * The document is closed with the image on the wire and the page reloads, so the put waits unsure
 * for its section; the section is removed, which releases the put, then added again with the same
 * image. The new section's upload hears nothing of the released one. Wrong ending: the new section
 * shows the first put's unsure.
 */
export const removedAfterReload = addedAgain(
  oneImage("draft/removed-after-reload").send(sectioned, Document.E.Close()).reload(),
);

/**
 * As above with no reload: the closed section's put loses its answer, so it waits unsure for its
 * section, and the removal releases it.
 */
export const removedAfterLoss = addedAgain(
  oneImage("draft/removed-after-loss").send(sectioned, Document.E.Close()).world(Images.put.lose()),
);

/**
 * The image is detached while its put is on the wire, which releases the put, and attached again:
 * the released put's interrupted answer is never heard, and the second put goes up. Wrong ending:
 * the section shows the first put's unsure.
 */
export const reattached = oneImage("draft/reattached")
  .send(sectioned, Document.E.DetachImage({ section: "s1" }))
  .checkpoint("detached")
  .world(Images.put.hold())
  .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 1 }))
  .checkpoint("added again");

/**
 * The store fails to load, so the page runs with nothing saved: a section's image put is never
 * sent, and the section shows why. Wrong ending: the document's root hears it and the section
 * shows nothing.
 */
export const imageNotPersisted = sectionsStory("draft/image-not-persisted")
  .world(Fake.storage.refuseLoad())
  .reload()
  .ensure(sectioned)
  .send(sectioned, Document.E.Open())
  .send(sectioned, Document.E.AddSection({ id: "s1", heading: "Goals" }))
  .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 1 }))
  .checkpoint("not sent");

/**
 * The store refuses the batch that would acknowledge a section's image put, so the put is never
 * sent, and the section shows why. Wrong ending: the document's root hears it and the section
 * shows nothing.
 */
export const imageStorageRefused = sectionsStory("draft/image-storage-refused")
  .ensure(sectioned)
  .send(sectioned, Document.E.Open())
  .send(sectioned, Document.E.AddSection({ id: "s1", heading: "Goals" }))
  .world(Fake.storage.refuse())
  .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 1 }))
  .checkpoint("not sent");

/**
 * The image is attached while storage holds its acknowledgement, detached, which releases the put
 * not yet sent, and attached again; the page reloads with the batches landing. The work record
 * holds the section's puts under the section, so the document starts again, and the section hears
 * only the second put, unsure across the reload. Wrong ending: it hears the released one.
 */
export const reattachedUnacknowledged = sectionsStory("draft/reattached-unacknowledged")
  .ensure(sectioned)
  .send(sectioned, Document.E.Open())
  .send(sectioned, Document.E.AddSection({ id: "s1", heading: "Goals" }))
  .world(Fake.storage.hold())
  .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 1 }))
  .send(sectioned, Document.E.DetachImage({ section: "s1" }))
  .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 1 }))
  .reload({ inflight: "land" })
  .ensure(sectioned)
  .checkpoint("reloaded");

/**
 * The document is closed with the image on the wire and the put's answer is lost, so it waits
 * unsure for its section; opening again thaws the section, which hears it.
 */
export const lostWhileClosed = oneImage("draft/lost-while-closed")
  .send(sectioned, Document.E.Close())
  .world(Images.put.lose())
  .send(sectioned, Document.E.Open())
  .checkpoint("open again");

/**
 * As above, with a reload while the document is closed: the lost answer's row is saved under the
 * section and read back there, so the section hears it when it opens again. Wrong ending: the
 * document's root hears it at the boot and the section shows nothing.
 */
export const lostWhileClosedReloaded = oneImage("draft/lost-while-closed-reloaded")
  .send(sectioned, Document.E.Close())
  .world(Images.put.lose())
  .reload()
  .ensure(sectioned)
  .send(sectioned, Document.E.Open())
  .checkpoint("open again");

/**
 * As above, then the section is removed after the reload, which releases its put, and the store
 * refuses that batch; the page reloads, so the boot rolls back to the last landed state: the
 * document starts again with its section, which hears the put unsure. Wrong ending: the section
 * is gone or hears nothing, as if the refused release had landed.
 */
export const releaseRolledBack = oneImage("draft/release-rolled-back")
  .send(sectioned, Document.E.Close())
  .world(Images.put.lose())
  .reload()
  .ensure(sectioned)
  .world(Fake.storage.refuse())
  .send(sectioned, Document.E.RemoveSection({ id: "s1" }))
  .checkpoint("removed")
  .reload()
  .ensure(sectioned)
  .send(sectioned, Document.E.Open())
  .checkpoint("open again");

/**
 * The image's put is stopped while storage holds its acknowledgement and put again, so the stopped
 * put waits beside its lane, owed, under the section; the page reloads with the batches landing,
 * and the document starts again with its section, which hears the put unsure. Wrong ending: the
 * waiting put is saved with no subject, so the document is withheld.
 */
export const stoppedThenPutAgain = sectionsStory("draft/stopped-then-put-again")
  .ensure(sectioned)
  .send(sectioned, Document.E.Open())
  .send(sectioned, Document.E.AddSection({ id: "s1", heading: "Goals" }))
  .world(Fake.storage.hold())
  .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 1 }))
  .send(sectioned, Document.E.StopImage({ section: "s1" }))
  .send(sectioned, Document.E.ReuploadImage({ section: "s1" }))
  .reload({ inflight: "land" })
  .ensure(sectioned)
  .checkpoint("reloaded");

/**
 * As above, then the section is removed and added again before the reload: the removal releases
 * the stopped put waiting beside the lane with the second, so the section added again, with the
 * same image after the reload, hears nothing of either. Wrong ending: the stopped put is still owed to the section's place, and the
 * new section shows it unsure.
 */
export const stoppedThenRemoved = sectionsStory("draft/stopped-then-removed")
  .ensure(sectioned)
  .send(sectioned, Document.E.Open())
  .send(sectioned, Document.E.AddSection({ id: "s1", heading: "Goals" }))
  .world(Fake.storage.hold())
  .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 1 }))
  .send(sectioned, Document.E.StopImage({ section: "s1" }))
  .send(sectioned, Document.E.ReuploadImage({ section: "s1" }))
  .send(sectioned, Document.E.RemoveSection({ id: "s1" }))
  .send(sectioned, Document.E.AddSection({ id: "s1", heading: "Goals" }))
  .reload({ inflight: "land" })
  .ensure(sectioned)
  .send(sectioned, Document.E.Open())
  .world(Images.put.hold())
  .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 1 }))
  .checkpoint("added again");

/**
 * The document is closed with the image on the wire, the put lands, and the page reloads: the
 * stored answer, with no lane left, is saved under the section and read back there, so the section
 * hears it when it opens again. Wrong ending: the document's root hears it at the boot and the
 * section has no link.
 */
export const storedWhileClosedReloaded = oneImage("draft/stored-while-closed-reloaded")
  .send(sectioned, Document.E.Close())
  .world(Images.put.release())
  .reload()
  .ensure(sectioned)
  .send(sectioned, Document.E.Open())
  .checkpoint("open again");

/**
 * The images service answers a put with a garbled link, so reading it throws: the section's
 * hearing is refused, tried once more and kept, with an issue. Removing the section releases its
 * upload, which lets the kept answer go and its issue with it.
 */
export const keptThenRemoved = sectionsStory("draft/kept-then-removed")
  .ensure(sectioned)
  .send(sectioned, Document.E.Open())
  .send(sectioned, Document.E.AddSection({ id: "s1", heading: "Goals" }))
  .world(Images.links({ working: false }))
  .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i2", size: 1 }))
  .checkpoint("kept")
  .send(sectioned, Document.E.RemoveSection({ id: "s1" }))
  .checkpoint("removed");

/**
 * The sections Stories whose section, or image, is ended and placed again, closed and opened, or
 * whose put is never sent.
 */
export const sectionsAgainStories = {
  removedAfterReload,
  keptThenRemoved,
  lostWhileClosed,
  lostWhileClosedReloaded,
  releaseRolledBack,
  storedWhileClosedReloaded,
  removedAfterLoss,
  reattached,
  imageNotPersisted,
  imageStorageRefused,
  reattachedUnacknowledged,
  stoppedThenPutAgain,
  stoppedThenRemoved,
};

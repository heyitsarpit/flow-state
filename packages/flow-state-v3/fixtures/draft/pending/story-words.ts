import { actorRef } from "../../../src/index.ts";
import { sectioned } from "../grown-app.ts";
import { Document, DocumentMachine } from "../machines/document.ts";
import { Docs } from "../server/docs.ts";
import { sectionsStory } from "../stories/fragments.ts";

// A document's saves named by a checkpoint at their settlement (Stories R24; catalog step 17).

const opened = (id: string) =>
  sectionsStory(id).ensure(sectioned).send(sectioned, Document.E.Open());

/**
 * One edit's save held, then released: the checkpoint names the publication of its settlement.
 */
export const savedAt = () =>
  opened("draft/saved-at")
    .world(Docs.save.hold())
    .send(sectioned, Document.E.Edit({ body: "first" }))
    .world(Docs.save.release())
    .checkpoint("saved", { at: { settled: Document.O.save } });

// A second document, saved on its own lane.
const second = actorRef(DocumentMachine, { id: "doc-2" });

/**
 * Two documents' saves held, both released in one step: a checkpoint at "the" save's settlement
 * could name either.
 */
export const savedTwiceAt = () =>
  opened("draft/saved-twice-at")
    .ensure(second)
    .send(second, Document.E.Open())
    .world(Docs.save.hold({ times: 2 }))
    .send(sectioned, Document.E.Edit({ body: "first" }))
    .send(second, Document.E.Edit({ body: "second" }))
    .world(Docs.save.release(), Docs.save.release())
    .checkpoint("saved", { at: { settled: Document.O.save } });

/**
 * A step that saves nothing: no settlement to name.
 */
export const nothingSavedAt = () =>
  opened("draft/nothing-saved-at").checkpoint("saved", {
    at: { settled: Document.O.save },
  });

/**
 * The save held while another tab edits the document, then released: it fails Conflict, and the
 * conflict asks for the document again. A checkpoint at the save's settlement reads the notice with
 * that refetch not yet sent.
 */
export const conflictedAt = () =>
  opened("draft/conflicted-at")
    .world(Docs.save.hold())
    .send(sectioned, Document.E.Edit({ body: "mine" }))
    .world(Docs.edit({ id: "doc-1", body: "theirs" }))
    .world(Docs.save.release())
    .checkpoint("conflicted", { at: { settled: Document.O.save } })
    .checkpoint("step end");

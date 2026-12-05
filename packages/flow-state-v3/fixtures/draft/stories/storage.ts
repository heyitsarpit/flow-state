import { Fake } from "../../../src/host/testing/index.ts";
import { plan } from "../app.ts";
import { Document } from "../machines/document.ts";
import { documentStory } from "./document.ts";

/**
 * The store is full when an edit is saved: the save is not sent, the editor says so and keeps the
 * text; the next edit, once space is freed, is saved.
 */
export const saveQuota = documentStory("draft/save-quota")
  .send(plan, Document.E.Open())
  .world(Fake.storage.refuse({ reason: "quota" }))
  .send(plan, Document.E.Edit({ body: "second draft" }))
  .checkpoint("full")
  .advance("5 seconds")
  .send(plan, Document.E.Edit({ body: "third draft" }))
  .checkpoint("saved");

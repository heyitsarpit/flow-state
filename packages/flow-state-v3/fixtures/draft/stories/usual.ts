import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { draftSetup, library } from "../app.ts";
import { Library } from "../machines/library.ts";
import { Docs } from "../server/docs.ts";
import { DocsFake, ImagesFake } from "../server/layer.ts";

/**
 * The draft app over its port fake, with the library ensured.
 */
export const draftStory = (id: string) =>
  Story.app(draftSetup, { id, fixtures: [DocsFake, ImagesFake] }).ensure(library);

const showPlan = Library.E.Show({ id: "doc-1" });

/**
 * The plan is shown, so its read is saved on the device; the page reloads and the plan is shown
 * again at once, which reads it again, the saved copy being stale.
 */
export const savedEntry = draftStory("draft/saved-entry")
  .send(library, showPlan)
  .checkpoint("loaded")
  .reload()
  .checkpoint("reloaded")
  .send(library, showPlan)
  .checkpoint("asked");

/**
 * The plan is shown and kept shown past a day; a reload finds its saved copy older than `gcTime`
 * and drops it.
 */
export const savedEntryExpired = draftStory("draft/saved-entry-expired")
  .send(library, showPlan)
  .checkpoint("loaded")
  .advance("25 hours")
  .reload({ reattach: false })
  .checkpoint("reloaded");

/**
 * The plan's outline is read with it: saved on the device but kept no time, so a reload never
 * shows it.
 */
export const outlineKeptNoTime = draftStory("draft/outline-kept-no-time")
  .send(library, showPlan)
  .checkpoint("loaded")
  .reload({ reattach: false })
  .checkpoint("reloaded");

const showOther = Library.E.Show({ id: "doc-9" });

const edited = Docs.edit({ id: "doc-1", body: "# Goals\nsecond draft" });

/**
 * The stress run the draft samples print from seed 36: shows of two documents over held, dropped
 * and lost reads whose cleanups die, a forgotten library, reloads that land held writes or refuse
 * the store's load, and an offline spell.
 */
export const seededStress = Story.app(draftSetup, {
  id: "draft/stress-36",
  fixtures: [DocsFake, ImagesFake],
})
  .world(Docs.outline.hold(), Docs.outline.cleanup("dies"))
  .ensure(library)
  .world(Fake.storage.hold())
  .send(library, Library.E.Show({ id: "doc-1" }))
  .world(Docs.outline.hold())
  .send(library, Library.E.Show({ id: "doc-1" }))
  .hide()
  .world(Docs.edit({ id: "doc-1", body: "# Goals\nsecond draft" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .world(Docs.document.hold())
  .world(Docs.outline.release())
  .send(library, Library.E.Show({ id: "doc-1" }))
  .show()
  .send(library, Library.E.Show({ id: "doc-9" }))
  .world(Docs.outline.hold(), Docs.outline.cleanup("dies"))
  .reload({ reattach: false })
  .hide()
  .send(library, Library.E.Show({ id: "doc-1" }))
  .world(Docs.document.drop())
  .world(Docs.outline.hold(), Docs.outline.cleanup("dies"))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .world(Docs.outline.release())
  .send(library, Library.E.Show({ id: "doc-9" }))
  .world(Docs.document.hold(), Docs.document.cleanup("dies"))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .world(Fake.storage.hold())
  .show()
  .send(library, Library.E.Show({ id: "doc-9" }))
  .world(Docs.outline.hold())
  .send(library, Library.E.Show({ id: "doc-1" }))
  .world(Docs.document.release())
  .world(Fake.network.offline())
  .hide()
  .dispose(library, { how: "forget" })
  .world(Docs.edit({ id: "doc-1", body: "# Goals\nsecond draft" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .freeze()
  .resume()
  .disposeRuntime()
  .reload({ inflight: "land" })
  .advance("7 millis")
  .send(library, Library.E.Show({ id: "doc-9" }))
  .advance("20 millis")
  .send(library, Library.E.Show({ id: "doc-9" }))
  .advance("3 millis")
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .advance("16 millis")
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .advance("5 millis")
  .send(library, Library.E.Show({ id: "doc-9" }))
  .advance("2 millis")
  .send(library, Library.E.Show({ id: "doc-9" }))
  .advance("17 millis")
  .send(library, Library.E.Show({ id: "doc-1" }))
  .hide()
  .send(library, Library.E.Show({ id: "doc-1" }))
  .advance("18 millis")
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .world(Fake.storage.refuseLoad())
  .reload({ reattach: false })
  .advance("4 millis")
  .send(library, Library.E.Show({ id: "doc-1" }))
  .advance("10 millis")
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .hide()
  .show()
  .send(library, Library.E.Show({ id: "doc-9" }))
  .hide()
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .advance("20 millis")
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .show()
  .send(library, Library.E.Show({ id: "doc-1" }))
  .advance("15 millis")
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .advance("8 millis")
  .send(library, Library.E.Show({ id: "doc-9" }))
  .hide()
  .advance("7 millis")
  .send(library, Library.E.Show({ id: "doc-9" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .send(library, Library.E.Show({ id: "doc-1" }))
  .advance("12 millis")
  .world(Docs.outline.lose())
  .advance("3 millis")
  .show()
  .advance("15 millis")
  .hide()
  .advance("56458 millis")
  .world(Fake.network.online())
  .advance("2 minutes")
  .world(Docs.outline.release())
  .world(Docs.document.release())
  .world(Docs.outline.release())
  .advance("2 minutes")
  .advance("2 minutes");

/**
 * Every library Story, by name.
 */
export const stories = { savedEntry, savedEntryExpired, outlineKeptNoTime, seededStress };

/**
 * What the author and the documents service can do around the library, for generated runs: show
 * the plan or a document nobody wrote; a collaborator edits the plan.
 */
export const samples = samplesOf({
  id: "draft",
  story: Story.app(draftSetup, { id: "draft/samples", fixtures: [DocsFake, ImagesFake] }),
  names: { setup: "draftSetup", fixtures: ["DocsFake", "ImagesFake"] },
  actors: { library },
  servers: { Docs },
  failures: [],
  landedFailures: [],
  values: {},
  controls: [edited],
  steps: (story) => story.send(library, showPlan).send(library, showOther),
});

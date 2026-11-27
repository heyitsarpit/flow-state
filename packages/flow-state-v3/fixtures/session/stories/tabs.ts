import { Fake, Story, Tab } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { RuntimeDefaults } from "../../../src/index.ts";
import { acme, workspaceQuietSetup } from "../app.ts";
import { Org } from "../machines/org.ts";
import { IdentityFake } from "../server/layer.ts";

const second = Tab("second");

/**
 * The organisation is open in one tab when the user opens the app in a second: the second boots
 * without persistence, so its rename is never saved, while the first tab's rename is, at the
 * interval.
 */
export const workspaceSecondTab = Story.app(workspaceQuietSetup, {
  id: "session/second-tab",
  fixtures: [IdentityFake],
  runRules,
})
  .ensure(acme)
  .openTab(second, (t) => t.ensure(acme).send(acme, Org.E.Rename({ name: "From the second tab" })))
  .advance(RuntimeDefaults.captureInterval)
  .inTab(second, (t) => t.checkpoint("second renamed"))
  .send(acme, Org.E.Rename({ name: "Acme" }))
  .advance(RuntimeDefaults.captureInterval)
  .checkpoint("first renamed");

const third = Tab("third");

/**
 * Three tabs of the workspace where the browser has no `navigator.locks`: each opener claims the
 * scope in turn, so the last one owns and the first two stand down; once it closes nobody owns,
 * until the second tab reloads.
 */
export const threeOpenersNoLocks = Story.app(workspaceQuietSetup, {
  id: "session/three-openers-no-locks",
  fixtures: [IdentityFake],
  world: [Fake.locks.absent()],
  runRules,
})
  .ensure(acme)
  .openTab(second, (t) => t.ensure(acme))
  .openTab(third, (t) => t.ensure(acme).send(acme, Org.E.Rename({ name: "From the third" })))
  .send(acme, Org.E.Rename({ name: "From the first" }))
  .inTab(second, (t) => t.send(acme, Org.E.Rename({ name: "From the second" })))
  .hide()
  .hide(second)
  .hide(third)
  .checkpoint("third owns")
  .closeTab(third)
  .show()
  .send(acme, Org.E.Rename({ name: "Nobody owns" }))
  .hide()
  .checkpoint("nobody owns")
  .reload(second)
  .inTab(second, (t) => t.ensure(acme).send(acme, Org.E.Rename({ name: "Second owns" })))
  .hide(second)
  .inTab(second, (t) => t.checkpoint("second owns"));

/**
 * The tab Stories, for the manifest.
 */
export const tabStories = { workspaceSecondTab, threeOpenersNoLocks };

import { Story } from "../../../src/host/testing/index.ts";
import { RuntimeDefaults } from "../../../src/index.ts";
import { acme, workspaceQuietSetup } from "../app.ts";
import { Org } from "../machines/org.ts";
import { IdentityFake } from "../server/layer.ts";

/**
 * The organisation is open in one tab when the user opens the app in a second: the second boots
 * without persistence, so its rename is never saved, while the first tab's rename is, at the
 * interval.
 */
export const workspaceSecondTab = Story.app(workspaceQuietSetup, {
  id: "session/second-tab",
  fixtures: [IdentityFake],
  tabs: ["second"],
})
  .ensure(acme)
  .openTab("second", (t) =>
    t
      .ensure(acme)
      .send(acme, Org.E.Rename({ name: "From the second tab" }))
      .advance(RuntimeDefaults.captureInterval)
      .checkpoint("second renamed", "second"),
  )
  .send(acme, Org.E.Rename({ name: "Acme" }))
  .advance(RuntimeDefaults.captureInterval)
  .checkpoint("first renamed");

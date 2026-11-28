import { app, runtimeSetup } from "../../../src/index.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { BookingMachine } from "../machines/booking.ts";
import { coverExplainer, Explainer } from "../machines/explainer.ts";

/**
 * The wizard with its cover explainer loaded on demand.
 */
export const wizardExplained = app({
  id: "wizard",
  machines: {
    booking: BookingMachine,
    explainer: {
      id: "Wizard/Explainer",
      load: () => import("../machines/explainer.ts").then((m) => m.ExplainerMachine),
    },
  },
});

/**
 * The explained wizard's real setup: persisted, each capture written at once.
 */
export const wizardExplainedSetup = runtimeSetup({
  app: wizardExplained,
  services: layerIndexedDb(),
  scope: "wizard",
  persistence: { captureMs: 0 },
});

/**
 * A page turn reaches the explainer before the reader opens it; the reader opens it, turns a page,
 * and reloads; the explainer is unopened until the reader opens it again, on the page they left.
 */
export const explainerOpened = Story.app(wizardExplainedSetup, {
  id: "wizard/explainer-opened",
  fixtures: [],
  runRules,
})
  .send(coverExplainer, Explainer.E.Next())
  .checkpoint("before")
  .ensure(coverExplainer)
  .send(coverExplainer, Explainer.E.Next())
  .checkpoint("reading")
  .reload({ reattach: false })
  .checkpoint("reloaded")
  .ensure(coverExplainer)
  .checkpoint("reopened");

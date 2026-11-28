import { Layer } from "effect";
import { app, runtimeSetup } from "../../../src/index.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story, Tab } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { BillingLive } from "../adapters/billing.ts";
import { IdentityLive } from "../adapters/identity.ts";
import { acme, globex } from "../app.ts";
import { acmeBilling, Billing } from "../machines/billing.ts";
import { Org, OrgMachine } from "../machines/org.ts";
import { SessionMachine } from "../machines/session.ts";
import { BillingServer } from "../server/billing.ts";
import { BillingFake, IdentityFake } from "../server/layer.ts";

/**
 * The workspace with billing as a feature loaded on demand: its code stays out of the first
 * bundle until a page holding its machine opens it.
 */
export const workspaceBilling = app({
  id: "workspace",
  machines: {
    org: OrgMachine,
    session: { machine: SessionMachine, context: { org: acme } },
    billing: {
      id: "Workspace/Billing",
      load: () => import("../machines/billing.ts").then((m) => m.BillingMachine),
      context: { orgName: acme },
    },
  },
});

/**
 * The billing workspace's real setup: identity and billing over HTTP, persisted, each capture
 * written at once. Billing's service is provided though billing is not yet adopted.
 */
export const workspaceBillingSetup = runtimeSetup({
  app: workspaceBilling,
  services: Layer.mergeAll(
    IdentityLive("https://id.example"),
    BillingLive("https://billing.example"),
    layerIndexedDb(),
  ),
  scope: "workspace",
  persistence: { captureMs: 0 },
});

const billingStory = (id: string) =>
  Story.app(workspaceBillingSetup, { id, fixtures: [IdentityFake, BillingFake], runRules });

/**
 * The user opens billing and moves to the team plan, but the tab closes before the billing
 * service answers. The next tab boots with billing unopened: another org is renamed and saved, a
 * send reaches billing before it is opened, then the user opens billing again; a last reload
 * opens it once more.
 */
export const billingDormant = billingStory("session/billing-dormant")
  .ensure(acmeBilling)
  .world(BillingServer.updatePlan.hold())
  .send(acmeBilling, Billing.E.ChangePlan({ plan: "team" }))
  .checkpoint("sent")
  .reload({ reattach: false })
  .checkpoint("booted")
  .ensure(globex)
  .send(globex, Org.E.Rename({ name: "Globex" }))
  .checkpoint("captured")
  .send(acmeBilling, Billing.E.ChangePlan({ plan: "enterprise" }))
  .checkpoint("dropped")
  .ensure(acmeBilling)
  .checkpoint("adopted")
  .reload({ reattach: false })
  .ensure(acmeBilling)
  .checkpoint("reopened");

/**
 * Another org is renamed and saved beside billing; the next tab boots with both unopened, opens
 * billing, then opens the other org, which comes back as it was saved.
 */
export const billingBesideRestored = billingStory("session/billing-beside-restored")
  .ensure(globex)
  .send(globex, Org.E.Rename({ name: "Globex" }))
  .ensure(acmeBilling)
  .reload({ reattach: false })
  .ensure(acmeBilling)
  .checkpoint("adopted")
  .ensure(globex)
  .checkpoint("globex");

/**
 * Billing was opened and saved; while it is unopened in the next tab, the org is renamed. Opening
 * billing then reads the org's current name.
 */
export const billingRenamedWhileDormant = billingStory("session/billing-renamed-while-dormant")
  .ensure(acmeBilling)
  .reload({ reattach: false })
  .ensure(acme)
  .send(acme, Org.E.Rename({ name: "Acme Inc" }))
  .ensure(acmeBilling)
  .checkpoint("adopted");

/**
 * Billing is opened and then disposed; a plan change sent to it afterwards is judged as any
 * machine's, since disposing a feature's actors does not unload the feature.
 */
export const billingClosedStaysAdopted = billingStory("session/billing-closed-stays-adopted")
  .ensure(acmeBilling)
  .dispose(acmeBilling)
  .send(acmeBilling, Billing.E.ChangePlan({ plan: "team" }))
  .checkpoint("sent");

const second = Tab("second");

/**
 * A slow read: the shopper's first tab is still writing when a second tab opens. There, before
 * the store answers, the billing page sends a plan change and then opens; once the load answers,
 * the page's open goes first, so its own change is delivered, not dropped.
 */
export const billingBootingTab = Story.app(workspaceBillingSetup, {
  id: "session/billing-booting-tab",
  fixtures: [IdentityFake, BillingFake],
  world: [Fake.locks.absent()],
  runRules,
})
  .ensure(acme)
  .world(Fake.storage.hold())
  .send(acme, Org.E.Rename({ name: "Acme" }))
  .openTab(second, (t) =>
    t
      .send(acmeBilling, Billing.E.ChangePlan({ plan: "team" }))
      .ensure(acmeBilling)
      .checkpoint("queued"),
  )
  .world(Fake.storage.release())
  .inTab(second, (t) => t.checkpoint("booted"));

/**
 * Billing was opened and saved; a later release changed what its saved plan holds, so the saved
 * record no longer reads. The tab boots with billing unopened, then opens it.
 */
export const billingUnreadable = billingStory("session/billing-unreadable")
  .ensure(acmeBilling)
  .send(acmeBilling, Billing.E.ChangePlan({ plan: "team" }))
  .world(Fake.storage.mutate("swapType"))
  .reload({ reattach: false })
  .checkpoint("booted")
  .ensure(acmeBilling)
  .checkpoint("fresh");

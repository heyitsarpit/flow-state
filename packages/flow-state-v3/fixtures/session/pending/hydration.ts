import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { acme } from "../app.ts";
import { acmeBilling, Billing } from "../machines/billing.ts";
import { Org } from "../machines/org.ts";
import { BillingServer } from "../server/billing.ts";
import { BillingFake, IdentityFake } from "../server/layer.ts";
import { workspaceBillingSetup } from "../stories/billing.ts";
import { otherShellServerSetup, shellServerSetup } from "./servers.ts";

const fixtures = [IdentityFake, BillingFake];

const shell = (id: string) => Story.app(workspaceBillingSetup, { id, fixtures, runRules });

/**
 * The server renders the billing page: preparing with billing's ref adopts it on the server, and
 * the user's plan change lands there.
 */
export const billingPage = Story.app(shellServerSetup, {
  id: "session/server-billing",
  fixtures,
  runRules,
})
  .ensure(acmeBilling)
  .send(acmeBilling, Billing.E.ChangePlan({ plan: "team" }))
  .dehydrate("billing", { within: "2 seconds" });

/**
 * The server renders the org's header, renamed there.
 */
export const orgHeader = Story.app(shellServerSetup, {
  id: "session/server-org",
  fixtures,
  runRules,
})
  .ensure(acme)
  .send(acme, Org.E.Rename({ name: "Acme Server" }))
  .dehydrate("org", { within: "2 seconds" });

/**
 * The same header rendered for another account.
 */
export const otherOrgHeader = Story.app(otherShellServerSetup, {
  id: "session/server-other-org",
  fixtures,
  runRules,
})
  .ensure(acme)
  .dehydrate("org", { within: "2 seconds" });

/**
 * A page opens on the billing page's payload: billing stays unopened and its transferred plan
 * waits; a send to it drops; opening billing adopts it with the server's plan.
 */
export const hydratedBilling = shell("session/hydrated-billing")
  .hydrate(billingPage, "billing")
  .checkpoint("hydrated")
  .send(acmeBilling, Billing.E.ChangePlan({ plan: "enterprise" }))
  .checkpoint("dropped")
  .ensure(acmeBilling)
  .checkpoint("adopted");

/**
 * The user changed the plan in an earlier visit and the change was saved; the page reloads onto
 * the server's billing payload: opening billing keeps the saved plan.
 */
export const savedBillingWins = shell("session/saved-billing-wins")
  .ensure(acmeBilling)
  .send(acmeBilling, Billing.E.ChangePlan({ plan: "enterprise" }))
  .checkpoint("saved")
  .reload({ reattach: false })
  .hydrate(billingPage, "billing")
  .ensure(acmeBilling)
  .checkpoint("adopted");

/**
 * Another account's header reaches this workspace's page: it throws and applies nothing.
 */
export const otherAccountHeader = shell("session/other-account-header")
  .hydrate(otherOrgHeader, "org")
  .checkpoint("refused");

/**
 * Two requests' headers reach a page before it is ready: the second throws.
 */
export const twoRequestsBeforeReady = shell("session/two-requests-before-ready")
  .hydrate(orgHeader, "org")
  .hydrate(billingPage, "billing")
  .checkpoint("refused");

/**
 * After the page is ready, a navigation brings another request's payload: it applies.
 */
export const navigationAfterReady = shell("session/navigation-after-ready")
  .hydrate(orgHeader, "org")
  .ensure(acme)
  .checkpoint("first")
  .hydrate(billingPage, "billing")
  .checkpoint("navigated");

/**
 * The org was renamed on the client before a navigation brings billing, which read the server's
 * name: the live org wins, and billing hears the client's name once when it is opened.
 */
export const clientRenameThenHydrate = shell("session/client-rename-then-hydrate")
  .ensure(acme)
  .send(acme, Org.E.Rename({ name: "Acme Client" }))
  .hydrate(billingPage, "billing")
  .ensure(acmeBilling)
  .checkpoint("adopted");

/**
 * The billing service holds the server's plan change past the bound: the change is reported on the
 * client and never sent from there.
 */
export const billingChangeInFlight = shell("session/billing-change-in-flight")
  .world(BillingServer.updatePlan.hold())
  .hydrate(billingPage, "billing")
  .ensure(acmeBilling)
  .checkpoint("adopted");

/**
 * One request renders the org's layout and the billing page as two segments.
 */
export const layoutAndPage = Story.app(shellServerSetup, {
  id: "session/server-layout-and-page",
  fixtures,
  runRules,
})
  .ensure(acme)
  .dehydrate("layout", { within: "2 seconds" })
  .ensure(acmeBilling)
  .dehydrate("page", { within: "2 seconds" });

/**
 * A first load receives both segments of one request before it is ready: both apply.
 */
export const twoSegmentsBeforeReady = shell("session/two-segments-before-ready")
  .hydrate(layoutAndPage, "layout")
  .hydrate(layoutAndPage, "page")
  .checkpoint("booted")
  .ensure(acmeBilling)
  .checkpoint("adopted");

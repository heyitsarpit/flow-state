import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { acme, globex, guestSession } from "../app.ts";
import { acmeBilling, Billing } from "../machines/billing.ts";
import { Org } from "../machines/org.ts";
import { BillingFake, IdentityFake } from "../server/layer.ts";
import { workspaceBillingSetup } from "./billing.ts";
import { otherShellServerSetup, shellServerSetup } from "../servers.ts";

const fixtures = [IdentityFake, BillingFake];

const shell = (id: string) => Story.app(workspaceBillingSetup, { id, fixtures, runRules });

/**
 * The server renders the billing page: preparing with billing's ref adopts it on the server. The
 * user's plan change is declined there, since a server saves nothing and billing is persisted, so
 * billing shows the server's notice.
 */
export const billingPage = Story.app(shellServerSetup, {
  id: "session/server-billing",
  fixtures,
  runRules,
})
  .ensure(acmeBilling)
  .send(acmeBilling, Billing.E.ChangePlan({ plan: "team" }))
  .checkpoint("server")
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
 * The server's plan change was declined there: nothing of it is sent from the client either.
 */
export const billingChangeInFlight = shell("session/billing-change-in-flight")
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

/**
 * The server renders the guest's session, wired to the other org, which it renamed.
 */
export const guestHeader = Story.app(shellServerSetup, {
  id: "session/server-guest",
  fixtures,
  runRules,
})
  .ensure(guestSession)
  .send(globex, Org.E.Rename({ name: "Globex Server" }))
  .dehydrate("guest", { within: "2 seconds" });

/**
 * A page opens on the guest's session; the Story's first show of it, through the guest's ref and
 * its wiring, takes the hydrate's hold over and reads the server's org name.
 */
export const guestHeld = shell("session/guest-held")
  .hydrate(guestHeader, "guest")
  .ensure(guestSession)
  .checkpoint("taken");

/**
 * The guest's session, taken over by the Story's first show of it, stays shown ten seconds later
 * with the server's org name: the show's own use outlives the hold it took over.
 */
export const guestKept = shell("session/guest-kept")
  .hydrate(guestHeader, "guest")
  .ensure(guestSession)
  .advance("10 seconds")
  .checkpoint("kept");

/**
 * The session's server-data Stories that end well, as the manifest lists them.
 */
export const hydrationStories = {
  billingPage,
  orgHeader,
  otherOrgHeader,
  hydratedBilling,
  savedBillingWins,
  navigationAfterReady,
  clientRenameThenHydrate,
  billingChangeInFlight,
  layoutAndPage,
  twoSegmentsBeforeReady,
  guestHeader,
  guestHeld,
  guestKept,
};

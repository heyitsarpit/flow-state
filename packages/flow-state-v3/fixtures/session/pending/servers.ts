import { Layer } from "effect";
import { app, runtimeSetup } from "../../../src/index.ts";
import { BillingLive } from "../adapters/billing.ts";
import { IdentityLive } from "../adapters/identity.ts";
import { OrgMachine } from "../machines/org.ts";
import { workspaceBilling } from "../stories/billing.ts";

/**
 * The workspace shell as the server renders it for the signed-in workspace: identity and billing,
 * saving nothing.
 */
export const shellServerSetup = runtimeSetup({
  app: workspaceBilling,
  services: Layer.merge(IdentityLive("https://id.example"), BillingLive("https://billing.example")),
  scope: "workspace",
});

/**
 * The same shell rendered for another account's workspace.
 */
export const otherShellServerSetup = runtimeSetup({
  app: workspaceBilling,
  services: Layer.merge(IdentityLive("https://id.example"), BillingLive("https://billing.example")),
  scope: "other-workspace",
});

/**
 * The org header alone as the server renders it: no service, no persistence.
 */
export const orgServerSetup = runtimeSetup({
  app: app({ id: "workspace", machines: { org: OrgMachine } }),
  scope: "workspace",
});

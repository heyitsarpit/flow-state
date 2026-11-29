import { Effect, Layer, Option } from "effect";
import { BillingLive } from "../../../fixtures/session/adapters/billing.ts";
import { IdentityLive } from "../../../fixtures/session/adapters/identity.ts";
import { acme } from "../../../fixtures/session/app.ts";
import { OrgMachine } from "../../../fixtures/session/machines/org.ts";
import { SessionMachine } from "../../../fixtures/session/machines/session.ts";
import * as sessionStories from "../../../fixtures/session/stories/hydration.ts";
import { MiniCartMachine } from "../../../fixtures/shop/machines/mini-cart.ts";
import { CartViewApi, type Lines } from "../../../fixtures/shop/services.ts";
import * as shopStories from "../../../fixtures/shop/stories/hydration.ts";
import { headerServerSetup } from "../../../fixtures/shop/servers.ts";
import { dehydrate, type Hydration } from "../../../src/host/server.ts";
import { app } from "../../../src/index.ts";
import { clientOf } from "./dom.ts";

// The apps the boundary's reds render: the shop's header and the workspace shell with billing
// loaded on demand, each as the browser builds it, and the payloads their server Stories capture.

// The payload a server Story stored under `label`.
const required = (payloads: Readonly<Record<string, Hydration>>, label: string) =>
  Option.getOrThrowWith(
    Option.fromUndefinedOr(payloads[label]),
    () => new Error(`the server Story stored no payload ${label}`),
  );

/**
 * The header's app in the browser: the mini cart over a cart read port that answers `lines`.
 */
export const headerClient = (lines: typeof Lines.Type) =>
  clientOf(
    app({ id: "shop", machines: { miniCart: MiniCartMachine } }),
    Layer.succeed(CartViewApi, {
      cart: () => Effect.succeed({ lines }),
      quickAdd: () => Effect.void,
    }),
    "shop",
  );

/**
 * The workspace shell in the browser, counting the loads of billing's code.
 */
export const shellClient = () => {
  const loads = { count: 0 };

  const client = clientOf(
    app({
      id: "workspace",
      machines: {
        org: OrgMachine,
        session: { machine: SessionMachine, context: { org: acme } },
        billing: {
          id: "Workspace/Billing",
          load: () => {
            loads.count += 1;

            return import("../../../fixtures/session/machines/billing.ts").then(
              (m) => m.BillingMachine,
            );
          },
          context: { orgName: acme },
        },
      },
    }),
    Layer.merge(IdentityLive("https://id.example"), BillingLive("https://billing.example")),
    "workspace",
  );

  return { ...client, loads };
};

/**
 * The header the server rendered after the shopper closed the mini cart.
 */
export const closedHeader = async () =>
  required((await shopStories.closedHeader.run()).payloads, "header");

/**
 * The billing page the server rendered: billing adopted there, its plan change declined.
 */
export const billingPage = async () =>
  required((await sessionStories.billingPage.run()).payloads, "billing");

/**
 * The guest's session the server rendered, wired to the other org, which it renamed.
 */
export const guestHeader = async () =>
  required((await sessionStories.guestHeader.run()).payloads, "guest");

/**
 * The layout and the billing page of one request, as two payloads.
 */
export const layoutAndPage = async () => {
  const { payloads } = await sessionStories.layoutAndPage.run();

  return {
    layout: required(payloads, "layout"),
    page: required(payloads, "page"),
  };
};

/**
 * A header the server rendered without the mini cart: a payload that carries no actor.
 */
export const emptyHeader = () =>
  dehydrate(headerServerSetup, () => undefined, { within: "1 second" });

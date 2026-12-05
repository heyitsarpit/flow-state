import { Deferred, Effect, Layer, Option } from "effect";
import { BillingLive } from "../../../fixtures/session/adapters/billing.ts";
import { IdentityLive } from "../../../fixtures/session/adapters/identity.ts";
import { acme } from "../../../fixtures/session/app.ts";
import { Org, OrgMachine } from "../../../fixtures/session/machines/org.ts";
import { shellServerSetup } from "../../../fixtures/session/servers.ts";
import { SessionMachine } from "../../../fixtures/session/machines/session.ts";
import * as sessionStories from "../../../fixtures/session/stories/hydration.ts";
import { MiniCartMachine } from "../../../fixtures/shop/machines/mini-cart.ts";
import { CartViewApi, type Lines } from "../../../fixtures/shop/services.ts";
import * as shopStories from "../../../fixtures/shop/stories/hydration.ts";
import { headerServerSetup } from "../../../fixtures/shop/servers.ts";
import { dehydrate, type Hydration } from "../../../src/host/server.ts";
import type { layerMemory } from "../../../src/host/persistence.ts";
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
 * The header's app in the browser whose quick adds wait until `answer`, so one stays on the wire.
 */
export const stalledHeaderClient = () => {
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test builds its gate at its own boundary
  const gate = Effect.runSync(Deferred.make<void>());

  const client = clientOf(
    app({ id: "shop", machines: { miniCart: MiniCartMachine } }),
    Layer.succeed(CartViewApi, {
      cart: () => Effect.succeed({ lines: {} }),
      quickAdd: () => Deferred.await(gate),
    }),
    "shop",
  );

  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test answers at its own boundary
  return { ...client, answer: () => Effect.runSync(Deferred.succeed(gate, undefined)) };
};

// The workspace shell's app as the browser builds it, and the count of the loads of billing's code.
const shellApp = () => {
  const loads = { count: 0 };

  const shell = app({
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
  });

  return { shell, loads };
};

const shellServices = Layer.merge(
  IdentityLive("https://id.example"),
  BillingLive("https://billing.example"),
);

/**
 * The workspace shell in the browser, counting the loads of billing's code.
 */
export const shellClient = () => {
  const { shell, loads } = shellApp();

  return { ...clientOf(shell, shellServices, "workspace"), loads };
};

/**
 * The workspace shell in the browser, persisted to `store`: a second client over the same store
 * loads what the first saved.
 */
export const savedShellClient = (store: ReturnType<typeof layerMemory>) =>
  clientOf(shellApp().shell, Layer.merge(shellServices, store), "workspace", true);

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
 * A header the server rendered without the mini cart: a payload that carries no actor.
 */
export const emptyHeader = () =>
  dehydrate(headerServerSetup, () => undefined, { within: "1 second" });

/**
 * The header the server rendered while the shopper's add was still on the wire: the server Story
 * run as the source of a page whose world holds the add.
 */
export const headerAddInFlight = async () =>
  required((await shopStories.hydratedAddInFlight.run()).payloads, "header");

/**
 * The org header the server rendered, renamed there.
 */
export const orgHeader = async () =>
  required((await sessionStories.orgHeader.run()).payloads, "org");

/**
 * The org header captured for a page by the shell's server, the org renamed `name` there.
 */
export const orgNamed = (name: string) =>
  dehydrate(
    shellServerSetup,
    (runtime) => {
      runtime.ensureActor(acme).send(Org.E.Rename({ name }));
    },
    { within: "1 second" },
  );

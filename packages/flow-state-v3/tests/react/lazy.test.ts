import { Deferred, Effect, Layer, Option, Result } from "effect";
import * as React from "react";
import { act, Suspense } from "react";
import { describe, expect, it } from "vite-plus/test";
import { BillingLive } from "../../fixtures/session/adapters/billing.ts";
import { IdentityLive } from "../../fixtures/session/adapters/identity.ts";
import { acme } from "../../fixtures/session/app.ts";
import { BillingPage, PlanBadge } from "../../fixtures/session/billing-view.tsx";
import { acmeBilling, Billing } from "../../fixtures/session/machines/billing.ts";
import { OrgMachine } from "../../fixtures/session/machines/org.ts";
import { SessionMachine } from "../../fixtures/session/machines/session.ts";
import { BillingApi } from "../../fixtures/session/services.ts";
import { workspaceBilling } from "../../fixtures/session/stories/billing.ts";
import { inspect } from "../../src/host/inspect.ts";
import { applyHydration } from "../../src/host/internals.ts";
import { dehydrate } from "../../src/host/server.ts";
import { actorRef, app, machine, runtimeSetup } from "../../src/index.ts";
import { renderInDom } from "./dom.ts";
import { entriesOf } from "../lazy/entries.ts";
import { Caught, codeOf, provided } from "./harness.ts";

// Hooks and lazy features (LazyFeatures O1, O2, O4; React O2, O5; Host R20, R15): the session
// workspace's billing, a feature loaded on demand, under the header's plan badge (a lookup) and
// the billing page (an ensure).

const counted = () => {
  const loads = { count: 0 };

  const runtime = runtimeSetup({
    app: app({
      id: "workspace",
      machines: {
        org: OrgMachine,
        session: { machine: SessionMachine, context: { org: acme } },
        billing: {
          id: "Workspace/Billing",
          load: () => {
            loads.count += 1;

            return import("../../fixtures/session/machines/billing.ts").then(
              (m) => m.BillingMachine,
            );
          },
          context: { orgName: acme },
        },
      },
    }),
    services: Layer.merge(
      IdentityLive("https://id.example"),
      BillingLive("https://billing.example"),
    ),
    scope: "workspace",
  }).construct();

  return { runtime, loads };
};

const billingActors = (runtime: ReturnType<typeof counted>["runtime"]) =>
  inspect(runtime)
    .actors.map((a) => String(a.actor))
    .filter((a) => a.startsWith("Workspace/Billing"));

// The workspace shell as a server renders it, over a billing service that takes every plan.
const teamPlanServer = runtimeSetup({
  app: workspaceBilling,
  services: Layer.merge(
    IdentityLive("https://id.example"),
    Layer.succeed(
      BillingApi,
      BillingApi.of({ updatePlan: ({ org, plan }) => Effect.succeed({ org, plan }) }),
    ),
  ),
  scope: "workspace",
});

const billingState = (runtime: ReturnType<typeof counted>["runtime"]) =>
  entriesOf(inspect(runtime))["Workspace/Billing"];

describe("hooks never load and only a holding hook adopts (LazyFeatures O1, O2; Host R20)", () => {
  it("LazyFeatures O2: the plan badge's lookup, its view and render leave billing Inactive and load nothing", async () => {
    const { runtime, loads } = counted();
    await Effect.runPromise(runtime.ready());
    const caught: Array<unknown> = [];

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(
          Caught,
          { onError: (e: unknown) => void caught.push(e) },
          React.createElement(PlanBadge),
        ),
      ),
    );

    try {
      expect(caught.map(codeOf)).toEqual([]);
      expect(view.container.querySelector("[data-plan]")?.getAttribute("data-plan")).toBe("none");
      expect(billingState(runtime)).toBe("Inactive");
      expect(loads.count).toBe(0);
    } finally {
      await view.unmount();
    }
  });

  it("LazyFeatures O1, O2: the billing page's ensure adopts billing at its commit with the machine its ref carries, calling no load", async () => {
    const { runtime, loads } = counted();
    await Effect.runPromise(runtime.ready());
    const caught: Array<unknown> = [];

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(
          Caught,
          { onError: (e: unknown) => void caught.push(e) },
          React.createElement(BillingPage),
        ),
      ),
    );

    try {
      expect(caught.map(codeOf)).toEqual([]);
      expect(billingState(runtime)).toBe("Adopted");
      expect(view.container.querySelector("section")?.getAttribute("data-plan")).toBe("free");
      expect(loads.count).toBe(0);
    } finally {
      await view.unmount();
    }
  });

  it("LazyFeatures O2 (Story of the wrong ending): a billing page whose first render is suspended with its sibling adopts nothing until it commits, then adopts at the commit", async () => {
    const { runtime, loads } = counted();
    await Effect.runPromise(runtime.ready());
    const gate = Effect.runSync(Deferred.make<void>());
    const caught: Array<unknown> = [];

    const Gate = () => {
      if (!Effect.runSync(Deferred.isDone(gate))) throw Effect.runPromise(Deferred.await(gate));

      return null;
    };

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(
          Caught,
          { onError: (e: unknown) => void caught.push(e) },
          React.createElement(
            Suspense,
            { fallback: React.createElement("p", { "data-waiting": "yes" }) },
            React.createElement(BillingPage),
            React.createElement(Gate),
          ),
        ),
      ),
    );

    try {
      expect(caught.map(codeOf)).toEqual([]);
      expect(billingState(runtime)).toBe("Inactive");

      await act(async () => {
        Effect.runSync(Deferred.succeed(gate, undefined));
        await Effect.runPromise(Deferred.await(gate));
      });

      expect(caught.map(codeOf)).toEqual([]);
      expect(billingState(runtime)).toBe("Adopted");
      expect(loads.count).toBe(0);
    } finally {
      await view.unmount();
    }
  });

  it("LazyFeatures O2; React O5: a billing page whose adoption fails EntryMismatch gets that FlowError at its boundary, and no billing actor of its machine exists", async () => {
    const { runtime } = counted();
    await Effect.runPromise(runtime.ready());
    // A second copy of billing's module, loaded first: it binds the id.
    const BillingCopy = machine(Billing, ({ S }) => ({ default: S.SHOWN }));
    runtime.ensureActor(actorRef(BillingCopy, { org: "acme" }));
    const caught: Array<unknown> = [];

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(
          Caught,
          { onError: (e: unknown) => void caught.push(e) },
          React.createElement(BillingPage),
        ),
      ),
    );

    try {
      expect(caught.map(codeOf)).toEqual([{ code: "EntryMismatch", reasons: [""] }]);
      expect(billingActors(runtime)).toHaveLength(1);
      // The id stays bound to the copy: its ref ensures, the page's ref is refused.
      expect(
        Result.isSuccess(
          Result.try(() => runtime.ensureActor(actorRef(BillingCopy, { org: "acme" }))),
        ),
      ).toBe(true);
      expect(Result.try({ try: () => runtime.ensureActor(acmeBilling), catch: codeOf })).toEqual(
        Result.fail({ code: "EntryMismatch", reasons: [""] }),
      );
    } finally {
      await view.unmount();
    }
  });
});

describe("before adoption a hook reads the server's view (LazyFeatures O4; Host R15)", () => {
  it("LazyFeatures O4: after hydration the plan badge shows the server's billing while billing stays Inactive; opening it later reads the same billing", async () => {
    const { runtime } = counted();

    // A server has no persistence, so its plan change is never sent and billing's notice says so:
    // the badge cannot pass by reading billing's defaults (plan free, no notice).
    const payload = await dehydrate(
      teamPlanServer,
      (server) => {
        server.ensureActor(acmeBilling).send(Billing.E.ChangePlan({ plan: "team" }));
      },
      { within: "2 seconds" },
    );

    applyHydration(runtime, payload);
    await Effect.runPromise(runtime.ready());
    const view = await renderInDom(provided(runtime, React.createElement(PlanBadge)));

    try {
      const badge = view.container.querySelector("[data-plan]");
      const shown = [badge?.getAttribute("data-plan"), badge?.getAttribute("data-notice")];

      expect(shown).toEqual(["free", "NoPersistence"]);
      expect(billingState(runtime)).toBe("Inactive");
      const opened = runtime.ensureActor(acmeBilling).getSnapshot();

      expect(
        Option.getOrElse(
          Option.map(opened, (s) => [s.memory.plan, s.memory.notice]),
          () => [],
        ),
      ).toEqual(shown);
    } finally {
      await view.unmount();
    }
  });
});

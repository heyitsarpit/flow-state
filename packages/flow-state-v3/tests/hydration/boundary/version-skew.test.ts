import * as React from "react";
import { describe, expect, it } from "vite-plus/test";
import { acme } from "../../../fixtures/session/app.ts";
import { OrgName } from "../../../fixtures/session/workspace-page.tsx";
import { orgServerSetup } from "../../../fixtures/session/servers.ts";
import { PricesAsOf } from "../../../fixtures/shop/header-view.tsx";
import { Org } from "../../../fixtures/session/machines/org.ts";
import { inspect } from "../../../src/host/inspect.ts";
import { Evidence, onEvidence } from "../../../src/host/internals.ts";
import { dehydrate, type Hydration } from "../../../src/host/server.ts";
import { Hydrate, useActorByRef, useView } from "../../../src/react/index.ts";
import { renderInDom } from "../../react/dom.ts";
import { provided } from "../../react/harness.ts";
import { orgNamed, savedShellClient, shellClient } from "./apps.ts";
import { layerMemory } from "../../../src/host/persistence.ts";
import { hydrateInDom, serverHtml } from "./dom.ts";

// What an overlay shows when the client's build is not the server's (Hydration R15): a payload whose
// pieces still decode matches the server, then the refusal hands the subtree to the client's own
// data; one that does not decode carries nothing and throws nothing. And each hook's server
// snapshot is one value across calls for one render's inputs (React warns on a new one).

const reportsOf = (seen: ReadonlyArray<Evidence>, code: string) =>
  seen.filter((e) => Evidence.$is("Reported")(e) && e.code === code);

// The org header captured by a build that runs the org alone: its digest is not the shell's.
const otherBuild = () =>
  dehydrate(
    orgServerSetup,
    (runtime) => {
      runtime.ensureActor(acme).send(Org.E.Rename({ name: "Acme Skew" }));
    },
    { within: "1 second" },
  );

// A browser whose store already holds the org under its own name, "Acme Client".
const clientWithOrg = async () => {
  const store = layerMemory();
  const first = savedShellClient(store);
  await first.ready();
  first.runtime.ensureActor(acme).send(Org.E.Rename({ name: "Acme Client" }));
  await first.adjust("1 second");
  await first.close();

  return savedShellClient(store);
};

// The org's whole memory, selected as a fresh object each call.
function OrgCard() {
  const org = useActorByRef(acme, {});
  const card = useView(org, (s) => ({ name: s.memory.name }));

  return React.createElement("p", { "data-card": card.name }, card.name);
}

describe("version skew (Hydration R15)", () => {
  it("Hydration R15 (Story of the wrong ending): another build's payload whose pieces decode hydrates as the server rendered, then shows the client's own org, never the refused copy", async () => {
    const payload = await otherBuild();
    const server = shellClient();

    const tree = (runtime: typeof server.runtime) =>
      provided(runtime, React.createElement(Hydrate, { payload }, React.createElement(OrgName)));

    const html = serverHtml(tree(server.runtime));

    expect(html).toContain('data-org="Acme Skew"');

    const client = await clientWithOrg();
    await client.ready();
    const seen: Array<Evidence> = [];
    onEvidence(client.runtime, (e) => seen.push(e));

    const view = await hydrateInDom(html, tree(client.runtime));

    try {
      expect(view.recovered).toEqual([]);
      expect(view.kept()).toBe(true);
      await view.settle();
      expect(view.container.querySelector("[data-org]")?.getAttribute("data-org")).toBe(
        "Acme Client",
      );
      expect(reportsOf(seen, "HydrationIncompatible")).toHaveLength(1);
      expect(inspect(client.runtime).hydration.payloads).toEqual([]);
    } finally {
      await view.unmount();
      await client.close();
      await server.close();
    }
  });

  it("Hydration R15: a payload that does not decode carries nothing: the server renders the placeholders without throwing, and the client its own data with one report", async () => {
    // A payload of a build whose envelope this build cannot read.
    const forged = { app: "workspace", version: 9 };
    const server = shellClient();

    const tree = (runtime: typeof server.runtime, payload: Hydration) =>
      provided(
        runtime,
        React.createElement(
          Hydrate,
          { payload },
          React.createElement(OrgName),
          React.createElement(PricesAsOf),
        ),
      );

    // @ts-expect-error Hydration R15: a payload another build wrote is not this build's Hydration
    const html = serverHtml(tree(server.runtime, forged));

    expect(html).toContain('data-org=""');
    expect(html).toContain('data-as-of="none"');

    const client = await clientWithOrg();
    await client.ready();
    const seen: Array<Evidence> = [];
    onEvidence(client.runtime, (e) => seen.push(e));
    await client.adjust("1 minute");
    // @ts-expect-error Hydration R15: a payload another build wrote is not this build's Hydration
    const view = await renderInDom(tree(client.runtime, forged));

    try {
      expect(view.container.querySelector("[data-as-of]")?.getAttribute("data-as-of")).toBe(
        "60000",
      );
      expect(view.container.querySelector("[data-org]")?.getAttribute("data-org")).toBe(
        "Acme Client",
      );
      expect(reportsOf(seen, "HydrationMalformed")).toHaveLength(1);
    } finally {
      await view.unmount();
      await client.close();
      await server.close();
    }
  });
});

describe("a hook's server snapshot is stable (Hydration R16)", () => {
  it("Hydration R16: a selector that builds a fresh object hydrates with no warning and no mismatch", async () => {
    const payload = await orgNamed("Acme Card");

    const server = shellClient();

    const tree = (runtime: typeof server.runtime) =>
      provided(runtime, React.createElement(Hydrate, { payload }, React.createElement(OrgCard)));

    const html = serverHtml(tree(server.runtime));

    expect(html).toContain('data-card="Acme Card"');

    const client = shellClient();
    await client.ready();
    const view = await hydrateInDom(html, tree(client.runtime));

    try {
      expect(view.recovered).toEqual([]);
      expect(view.kept()).toBe(true);
    } finally {
      await view.unmount();
      await client.close();
      await server.close();
    }
  });
});

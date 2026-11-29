import { Formatter } from "effect";
import * as React from "react";
import { describe, expect, it } from "vite-plus/test";
import { CartButton, StoreHeader } from "../../../fixtures/shop/pending/header-view.tsx";
import { inspect, type RuntimeCut } from "../../../src/host/inspect.ts";
import { applyHydration } from "../../../src/host/internals.ts";
import { renderInDom } from "../../react/dom.ts";
import { provided } from "../../react/harness.ts";
import { billingPage, closedHeader, headerClient, shellClient } from "./apps.ts";

// Hydration provenance in the cut (Hydration R18; Inspection O1): each applied payload with its
// capture time, the actors it inserted and those still held, and each staged lazy piece.

// The cut's `hydration` member as text; its type lands with the build (tests/types/inspection).
const provenanceOf = (cut: RuntimeCut) =>
  Formatter.formatJson(Object.entries(cut).find(([member]) => member === "hydration")?.[1] ?? null);

describe("hydration provenance (Hydration R18; Inspection O1)", () => {
  it("Hydration R18 (Story of the wrong ending): the header's payload lists the mini cart as inserted and held, then not held once its button shows it", async () => {
    const payload = await closedHeader();
    const client = headerClient({});
    await client.ready();

    const view = await renderInDom(
      provided(client.runtime, React.createElement(StoreHeader, { payload }, null)),
    );

    try {
      const shown = provenanceOf(inspect(client.runtime));

      expect(/"id":"[0-9a-f]{64}"/u.test(shown)).toBe(true);
      expect(shown).toContain(`"capturedAt":${String(payload.capturedAt)}`);
      expect(shown).toContain('"inserted":["Shop/MiniCart/header"]');
      expect(shown).toContain('"held":["Shop/MiniCart/header"]');

      await view.rerender(
        provided(
          client.runtime,
          React.createElement(StoreHeader, { payload }, React.createElement(CartButton)),
        ),
      );

      expect(provenanceOf(inspect(client.runtime))).toContain('"held":[]');
    } finally {
      await view.unmount();
      client.close();
    }
  });

  it("Hydration R18: billing's piece, staged until a holding call, is listed with its capture time", async () => {
    const payload = await billingPage();
    const client = shellClient();
    applyHydration(client.runtime, payload);
    await client.ready();

    try {
      const shown = provenanceOf(inspect(client.runtime));

      expect(/"staged":\[\{[^\]]*"key":"actor\/Workspace\/Billing\//u.test(shown)).toBe(true);
      expect(shown).toContain(`"capturedAt":${String(payload.capturedAt)}`);
    } finally {
      client.close();
    }
  });
});

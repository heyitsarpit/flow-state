import { Option, Result, Schema } from "effect";
import * as React from "react";
import { describe, expect, it } from "vite-plus/test";
import { miniCart } from "../../../fixtures/shop/app.ts";
import { CartButton, StoreHeader } from "../../../fixtures/shop/pending/header-view.tsx";
import { inspect, type RuntimeCut } from "../../../src/host/inspect.ts";
import { applyHydration, payloadIdOf } from "../../../src/host/internals.ts";
import { renderInDom } from "../../react/dom.ts";
import { provided } from "../../react/harness.ts";
import { billingPage, closedHeader, headerClient, shellClient } from "./apps.ts";

// Hydration provenance in the cut (Hydration R18; Inspection O1): each applied payload with its
// id and capture time, the actors it inserted that still live and those still held, and each
// staged lazy piece.

const Provenance = Schema.Struct({
  payloads: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      capturedAt: Schema.Number,
      inserted: Schema.Array(Schema.String),
      held: Schema.Array(Schema.String),
    }),
  ),
  staged: Schema.Array(Schema.Struct({ key: Schema.String, capturedAt: Schema.Number })),
});

// The cut's `hydration` member, decoded; its type lands with the build (tests/types/inspection).
const provenanceOf = (cut: RuntimeCut) =>
  Schema.decodeUnknownOption(Provenance)(
    Object.entries(cut).find(([member]) => member === "hydration")?.[1],
  );

const CART = "Shop/MiniCart/header";

describe("hydration provenance (Hydration R18; Inspection O1)", () => {
  it("Hydration R18 (Story of the wrong ending): the header's payload, by its own id and capture time, lists the mini cart inserted and held, then inserted and not held once its button shows it", async () => {
    const payload = await closedHeader();
    const id = Result.getOrThrow(payloadIdOf(payload));
    const client = headerClient({});
    await client.ready();

    const header = (button: boolean) =>
      provided(
        client.runtime,
        React.createElement(
          StoreHeader,
          { payload },
          button ? React.createElement(CartButton) : null,
        ),
      );

    const view = await renderInDom(header(false));

    try {
      expect(provenanceOf(inspect(client.runtime))).toEqual(
        Option.some({
          payloads: [{ id, capturedAt: payload.capturedAt, inserted: [CART], held: [CART] }],
          staged: [],
        }),
      );

      await view.rerender(header(true));

      expect(provenanceOf(inspect(client.runtime))).toEqual(
        Option.some({
          payloads: [{ id, capturedAt: payload.capturedAt, inserted: [CART], held: [] }],
          staged: [],
        }),
      );
    } finally {
      await view.unmount();
      await client.close();
    }
  });

  it("Hydration R17, R18: a held mini cart that ends leaves the payload's inserted and held", async () => {
    const payload = await closedHeader();
    const id = Result.getOrThrow(payloadIdOf(payload));
    const client = headerClient({});
    await client.ready();

    const view = await renderInDom(
      provided(client.runtime, React.createElement(StoreHeader, { payload }, null)),
    );

    try {
      client.runtime.disposeActor(miniCart);
      await client.adjust("1 second");

      expect(provenanceOf(inspect(client.runtime))).toEqual(
        Option.some({
          payloads: [{ id, capturedAt: payload.capturedAt, inserted: [], held: [] }],
          staged: [],
        }),
      );
    } finally {
      await view.unmount();
      await client.close();
    }
  });

  it("Hydration R18: billing's piece, staged until a holding call, is listed in staged with the payload's capture time", async () => {
    const payload = await billingPage();
    const client = shellClient();
    applyHydration(client.runtime, payload);
    await client.ready();

    try {
      const staged = Option.map(provenanceOf(inspect(client.runtime)), (p) => p.staged);

      expect(Option.map(staged, (rows) => rows.map((row) => row.capturedAt))).toEqual(
        Option.some([payload.capturedAt]),
      );
      expect(
        Option.map(staged, (rows) =>
          rows.every((row) => row.key.startsWith("actor/Workspace/Billing/")),
        ),
      ).toEqual(Option.some(true));
    } finally {
      await client.close();
    }
  });
});

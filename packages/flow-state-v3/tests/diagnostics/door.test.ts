import assert from "node:assert/strict";
import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Diagnostic, FlowError, renderAll } from "../../src/index.ts";
import { loose } from "../../src/test/loose.ts";

const FORMATS = ["text", "terse", "json"] as const;

const asJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Diagnostic)));

// A door's refused input (Diagnostics O4): a Diagnostic keeps only what its code names, so the
// value a door refused is in neither its data nor any rendering of it.

describe("a door's refusal (Diagnostics O4)", () => {
  it("Diagnostics O4: raw input a door refused is not shown, in the data or the text", async () => {
    const { Pay } = await import("../../fixtures/services/shop/machines/pay.ts");
    let refused: unknown;

    try {
      // A card number where the Schema wants a payment method id: the door refuses it.
      Pay.E.PayRequested(loose({ paymentMethodId: 4242_4242_4242_4242 }));
    } catch (error) {
      refused = error;
    }

    assert.ok(refused instanceof FlowError);

    const shown = FORMATS.map((f) => renderAll(refused, f)).join("\n");

    expect(shown).not.toContain("4242424242424242");
    expect(asJson(refused.diagnostics)).not.toContain("4242424242424242");
  });
});

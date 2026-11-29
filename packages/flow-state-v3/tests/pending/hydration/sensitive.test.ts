import { Formatter, Schema, SchemaTransformation } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { fieldsOf, holdsSensitive } from "../../../src/host/internals.ts";
import { dehydrate } from "../../../src/host/server.ts";
import {
  CARD_NUMBER,
  CARDHOLDER,
  cardShopSetup,
  checkoutCard,
  enteredCard,
} from "../../../fixtures/shop/inspection.ts";

// Every sensitive value stays out of a payload, whatever its Schema's shape (Hydration R4;
// Inspection R10): the test the omission rests on, then the payloads themselves.

const nursery = () => import("../../../fixtures/home/pending/nursery.ts");

// A PIN typed as text and decoded to a number: the mark sits on the encoded side.
const PinFromText = Schema.String.annotate({ sensitive: true }).pipe(
  Schema.decodeTo(Schema.Number, SchemaTransformation.numberFromString),
);

// A saved card as a class, its PIN marked.
class SavedPin extends Schema.Class<SavedPin>("SavedPin")({
  pin: Schema.String.annotate({ sensitive: true }),
}) {}

describe("the sensitive test sees every mark (Hydration R4; Inspection R10)", () => {
  it("Hydration R4: a mark on a transform's encoded side makes its holder sensitive", () => {
    expect(holdsSensitive(Schema.Struct({ pin: PinFromText }).ast)).toBe(true);
  });

  it("Hydration R4: a class's marked field is a sensitive field", () => {
    expect(fieldsOf(SavedPin, ["pin"])).toEqual([{ name: "pin", sensitive: true }]);
  });
});

describe("no sensitive value enters a payload (Hydration R4, I2; ServerRendering O3)", () => {
  it("Hydration R4, I2: a card typed as Schema.Redacted never reaches the payload, raw or digested", async () => {
    const payload = await dehydrate(
      cardShopSetup,
      (runtime) => {
        runtime.ensureActor(checkoutCard).send(enteredCard);
      },
      { within: "2 seconds" },
    );

    expect(Formatter.formatJson(payload)).not.toContain(CARD_NUMBER);
    expect(Formatter.formatJson(payload)).not.toContain(CARDHOLDER);
    expect(Formatter.formatJson(payload)).not.toContain("hmac:");
  });

  it("Hydration R4: a latest row whose value is sensitive transfers no last value, though the server heard it", async () => {
    const { nursery: card, nurseryPage } = await nursery();
    const run = await nurseryPage.run();
    const payload = Formatter.formatJson(run.payloads["nursery"]);

    expect(run.checkpoints.server.read(card)?.memory.heard).toBeGreaterThan(0);
    expect(payload).toContain("Home/Nursery");
    expect(payload).not.toContain("21.5");
  });
});

import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { mainCart, mainShopper } from "../../../fixtures/shop/app.ts";
import { Cart } from "../../../fixtures/shop/machines/cart.ts";
import { Shopper } from "../../../fixtures/shop/machines/shopper.ts";
import { storeStory } from "../../../fixtures/shop/stories/usual.ts";
import { Fake } from "../../../src/host/testing/index.ts";
import { reports, reportsWithReasons } from "../../restore/opens.ts";

// A saved copy lacking an input field (Records R23, I22): a cart of two lines whose saved copy of
// l1 lacks `variantId`, as a build whose line kept no variant left it. Expected results: that copy
// is dropped and started again from the cart's input filler, so it reads `v1`; l2 and the cart's
// lines read as saved; the record reports RestoreMissingInput once per boot, naming the copy and
// the field. A copy lacking `cleared`, which has an initial, starts at it with no report.

const CART = 'actor/Shop/Cart/{"owner":"main"}';

const JsonText = Schema.fromJsonString(Schema.Json);

const asList = Schema.decodeUnknownOption(Schema.Array(Schema.Json));

const asObject = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json));

// The record with `field` removed from the saved memory of the copy whose `lineId` is `line`.
const lacking = (text: string, line: string, field: string) => {
  // RETURN_TYPE: recursive: each level of the JSON is walked the same way.
  const strip = (json: Schema.Json): Schema.Json =>
    Option.match(asList(json), {
      onSome: (list) => list.map(strip),
      onNone: () =>
        Option.match(asObject(json), {
          onNone: () => json,
          onSome: (object) => {
            const memory = Option.filter(
              Option.flatMap(Option.fromUndefinedOr(object["memory"]), asObject),
              (m) => m["lineId"] === line,
            );

            const own = Option.match(memory, {
              onNone: () => object,
              onSome: (m) => ({
                ...object,
                memory: Object.fromEntries(Object.entries(m).filter(([k]) => k !== field)),
              }),
            });

            return Object.fromEntries(Object.entries(own).map(([k, v]) => [k, strip(v)]));
          },
        }),
    });

  return Schema.encodeSync(JsonText)(strip(Schema.decodeUnknownSync(JsonText)(text)));
};

const twoLines = storeStory("shop/two-lines")
  .ensure(mainCart)
  .send(mainShopper, Shopper.E.SignIn({ name: "ada" }))
  .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .send(mainCart, Cart.E.Add({ lineId: "l2", variantId: "v2" }))
  .checkpoint("lined");

const restoredLacking = async (id: string, field: string) => {
  const first = await twoLines.run();
  const stored = first.checkpoints.lined.records.stored;
  const saved = stored.get(CART) ?? "";

  return storeStory(id)
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .world(Fake.storage.put(CART, lacking(saved, "l1", field)))
    .reload({ reattach: false })
    .ensure(mainCart)
    .checkpoint("restored")
    .reload()
    .checkpoint("again")
    .run();
};

type Line = {
  readonly key: string;
  readonly lineId: string;
  readonly variantId: unknown;
  readonly cleared: unknown;
};

describe("a saved copy lacking an input field (Records R23, I22)", () => {
  it("Records R23, I22: the copy of l1 saved without its variant is started again from the cart and reads v1, beside l2 as saved", async () => {
    const run = await restoredLacking("shop/line-missing-input", "variantId");
    const cart = run.checkpoints.restored.read(mainCart);
    const lines: ReadonlyArray<Line> = cart?.memory.cartLines ?? [];

    expect(lines.map((l) => [l.key, l.variantId])).toEqual([
      ["l1", "v1"],
      ["l2", "v2"],
    ]);
    expect(cart?.memory.lines).toEqual({
      l1: { quantity: 1, variantId: "v1" },
      l2: { quantity: 1, variantId: "v2" },
    });
  });

  it("Records R23: the cart reports RestoreMissingInput once at the boot, naming the copy and the field, and not at the boot after it is saved again", async () => {
    const run = await restoredLacking("shop/line-missing-input-told", "variantId");
    const told = reportsWithReasons(run, 2).filter((r) => String(r.code) === "RestoreMissingInput");

    expect(told.map((r) => r.record)).toEqual([CART]);
    expect(told[0]?.reason).toContain("l1");
    expect(told[0]?.reason).toContain("variantId");
    expect(reports(run, 3).filter((r) => r.startsWith("RestoreMissingInput"))).toEqual([]);
  });

  it("Records R23 (must not): a copy saved without `cleared`, which has an initial, starts at it and nothing is reported", async () => {
    const run = await restoredLacking("shop/line-missing-initial", "cleared");

    const lines: ReadonlyArray<Line> =
      run.checkpoints.restored.read(mainCart)?.memory.cartLines ?? [];

    expect(lines.map((l) => [l.key, l.variantId, l.cleared])).toEqual([
      ["l1", "v1", false],
      ["l2", "v2", false],
    ]);
    expect(reports(run, 2).filter((r) => r.startsWith("RestoreMissingInput"))).toEqual([]);
  });
});

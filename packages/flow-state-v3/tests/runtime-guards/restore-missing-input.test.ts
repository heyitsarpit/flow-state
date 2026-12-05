import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { mainCart, mainShopper } from "../../fixtures/shop/app.ts";
import { Cart } from "../../fixtures/shop/machines/cart.ts";
import { Shopper } from "../../fixtures/shop/machines/shopper.ts";
import { storeStory } from "../../fixtures/shop/stories/usual.ts";
import { sectioned } from "../../fixtures/draft/grown-app.ts";
import { uploadNotice } from "../../fixtures/draft/machines/image-upload.ts";
import { sectionsStory, withImage } from "../../fixtures/draft/stories/fragments.ts";
import { Fake } from "../../src/host/testing/index.ts";
import { heard, reports, reportsWithReasons } from "../restore/opens.ts";

// A saved copy lacking an input field (Records R23, I22): a cart of two lines whose saved copy of
// l1 lacks `variantId`, as a build whose line kept no variant left it. Expected results: that copy
// is dropped and started again from the cart's input filler, so it reads `v1`; l2 and the cart's
// lines read as saved; the record reports RestoreMissingInput once per boot, naming the copy and
// the field. A copy lacking `cleared`, which has an initial, starts at it with no report.

const CART = 'actor/Shop/Cart/{"owner":"main"}';

const JsonText = Schema.fromJsonString(Schema.Json);

const asList = Schema.decodeUnknownOption(Schema.Array(Schema.Json));

const asObject = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json));

// The record with `field` removed from the saved memory of each copy whose `key` field is `value`.
const lacking = (text: string, value: string, field: string, key = "lineId") => {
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
              (m) => m[key] === value,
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

// A copy holding work (Records R23, R16): the plan's Risks section uploads chart-1, the put on
// the wire, and the saved picture copy lacks `size`, as a build whose upload kept no size left
// it. Expected results: the picture copy is started again at the same address and hears the put's
// unknown Restored once; the put is not carried unheard. Started anew, the copy runs its entry's
// upload again, so it ends stored.
const imageOut = withImage("draft/image-missing-input").checkpoint("out");

const DOCUMENT = 'actor/Draft/Document/{"id":"doc-1"}';
const DOCUMENT_WORK = 'work/Draft/Document/{"id":"doc-1"}';

describe("a saved copy lacking an input field while its upload is out (Records R23, R16)", () => {
  it("Records R23, R16: the restarted picture copy hears the put's unknown Restored once, nothing is carried, and the copy is told RestoreMissingInput", async () => {
    const first = await imageOut.run();
    const stored = first.checkpoints.out.records.stored;
    const saved = stored.get(DOCUMENT) ?? "";

    const run = await sectionsStory("draft/image-missing-input-restored")
      .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
      .world(Fake.storage.put(DOCUMENT, lacking(saved, "chart-1", "size", "image")))
      .reload({ reattach: false })
      .ensure(sectioned)
      .checkpoint("restored")
      .run();

    expect([stored.has(DOCUMENT), stored.has(DOCUMENT_WORK)]).toEqual([true, true]);
    expect(heard(run, 2, "parts.picture.putImage").filter((e) => e === "Unsure")).toHaveLength(1);
    expect(reports(run, 2).filter((r) => r.startsWith("ObligationCarried"))).toEqual([]);
    expect(reports(run, 2).filter((r) => r === `RestoreMissingInput ${DOCUMENT}`)).toHaveLength(1);

    const risks = run.checkpoints.restored
      .read(sectioned)
      ?.memory.parts.find((p: { key: string }) => p.key === "risks");

    expect(risks?.picture?.size).toBe(2048);
    expect(risks?.picture?.notice).toBe(uploadNotice.stored);
  });
});

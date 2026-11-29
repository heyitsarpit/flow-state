import { describe, expect, it } from "vite-plus/test";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../../fixtures/rules.ts";
import { miniCart, miniCartSetup } from "../../../fixtures/shop/app.ts";
import { Carts } from "../../../fixtures/shop/server/carts.ts";
import { CartViewFake } from "../../../fixtures/shop/server/layer.ts";
import { headerServerSetup } from "../../../fixtures/shop/pending/servers.ts";

// The Story words for server data refuse a bad script before the run (Hydration R12; Testing O7).

const server = (id: string) =>
  Story.app(headerServerSetup, { id, fixtures: [CartViewFake], runRules }).ensure(miniCart);

const client = (id: string) => Story.app(miniCartSetup, { id, fixtures: [CartViewFake], runRules });

describe("a bad hydration script rejects before the run (Hydration R12; Testing O7)", () => {
  it("Hydration R12: a hydrate naming a label its source never dehydrates rejects before any step", async () => {
    const source = server("shop/server-no-label").dehydrate("header", { within: "1 second" });

    await expect(client("shop/missing-label").hydrate(source, "footer").run()).rejects.toThrow();
  });

  it("Hydration R12: a source that sets world rejects before any step", async () => {
    const source = server("shop/server-sets-world")
      .world(Carts.cart.hold())
      .dehydrate("header", { within: "1 second" });

    await expect(client("shop/source-world").hydrate(source, "header").run()).rejects.toThrow();
  });

  it("Hydration R12: a dehydrate stores the payload under its label and leaves the Runtime running", async () => {
    const run = await server("shop/server-keeps-running")
      .dehydrate("header", { within: "1 second" })
      .checkpoint("after")
      .run();

    expect(run.checkpoints.after.read(miniCart)?.state).toBe("SHOWN");
  });
});

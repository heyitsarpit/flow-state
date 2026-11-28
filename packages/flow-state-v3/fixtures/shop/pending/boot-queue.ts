import { Fake, Story, Tab } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { mainCart, mainShopper, storeSetup } from "../app.ts";
import { Cart } from "../machines/cart.ts";
import { CartFake } from "../server/layer.ts";
import { ShopFake } from "../../services/shop/server/layer.ts";

const second = Tab("second");

/**
 * A slow read: the first tab's add is still being written when the shopper opens the shop in a
 * second tab, so the second tab's load waits behind it. There, before the store answers, the
 * shopper adds two lines; once the write lands, the second tab boots and its cart takes both, in
 * the order clicked. With no locks, every tab owns the scope.
 */
export const bootingTabAdds = Story.app(storeSetup, {
  id: "shop/booting-tab-adds",
  fixtures: [ShopFake, CartFake],
  world: [Fake.locks.absent()],
  runRules,
})
  .ensure(mainShopper)
  .ensure(mainCart)
  .world(Fake.storage.hold())
  .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .openTab(second, (t) =>
    t
      .ensure(mainShopper)
      .ensure(mainCart)
      .send(mainCart, Cart.E.Add({ lineId: "l2", variantId: "v2" }))
      .send(mainCart, Cart.E.Add({ lineId: "l3", variantId: "v3" }))
      .checkpoint("queued"),
  )
  .world(Fake.storage.release())
  .inTab(second, (t) => t.checkpoint("booted"));

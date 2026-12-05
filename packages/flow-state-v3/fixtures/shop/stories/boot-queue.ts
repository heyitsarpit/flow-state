import { Fake, Story, Tab } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { mainBadge, mainCart, mainShopper, storeSetup } from "../app.ts";
import { Cart } from "../machines/cart.ts";
import { Shopper } from "../machines/shopper.ts";
import { CartFake } from "../server/layer.ts";
import { ShopFake } from "../../services/shop/server/layer.ts";

const second = Tab("second");

// The shopper's first line is saved; then signing in is still being written when the shopper
// opens the shop in a second tab, so that tab's load waits behind the write. There, before the
// store answers, the shopper adds a line and sets the saved line's quantity. With no locks, every
// tab owns the scope.
const slowSecondTab = (id: string) =>
  Story.app(storeSetup, {
    id,
    fixtures: [ShopFake, CartFake],
    world: [Fake.locks.absent()],
    runRules,
  })
    .ensure(mainShopper)
    .ensure(mainCart)
    .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
    .world(Fake.storage.hold())
    .send(mainShopper, Shopper.E.SignIn({ name: "Ada" }))
    .openTab(second, (t) =>
      t
        .ensure(mainShopper)
        .ensure(mainCart)
        .send(mainCart, Cart.E.Add({ lineId: "l2", variantId: "v2" }))
        .send(mainCart, Cart.E.SetQuantity({ lineId: "l1", quantity: 3 }))
        .checkpoint("queued"),
    );

/**
 * A slow read: once the write lands, the second tab boots; its cart restores the saved line, then
 * takes the add and the new quantity, in the order clicked.
 */
export const bootingTabAdds = slowSecondTab("shop/booting-tab-adds")
  .world(Fake.storage.release())
  .inTab(second, (t) => t.checkpoint("booted"));

/**
 * The second tab is reloaded while its words wait for its load: they die with the page. Once the
 * write lands, the reloaded tab boots with the saved line alone, and nothing queued is sent.
 */
export const bootingTabReloaded = slowSecondTab("shop/booting-tab-reloaded")
  .reload(second)
  .world(Fake.storage.release())
  .inTab(second, (t) => t.checkpoint("booted"));

/**
 * On the booting tab the shopper shows the cart's badge and hides it again before the store
 * answers: the release takes back the queued ensure, so once the tab boots and the free grace
 * passes, no badge lives there holding a use the Story let go.
 */
export const bootingTabDetached = Story.app(storeSetup, {
  id: "shop/booting-tab-detached",
  fixtures: [ShopFake, CartFake],
  world: [Fake.locks.absent()],
  runRules,
})
  .ensure(mainShopper)
  .ensure(mainCart)
  .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .world(Fake.storage.hold())
  .send(mainShopper, Shopper.E.SignIn({ name: "Ada" }))
  .openTab(second, (t) => t.ensure(mainBadge).detach(mainBadge))
  .world(Fake.storage.release())
  .advance("1 second")
  .inTab(second, (t) => t.checkpoint("booted"));

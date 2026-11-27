import { deny } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { ShopFake } from "../../services/shop/server/layer.ts";
import { mainShopper } from "../app.ts";
import { lined } from "../grown-app.ts";
import { Cart } from "../machines/cart.ts";
import { CartFake } from "../server/layer.ts";
import { AddressForm } from "../machines/address-form.ts";
import { CheckoutFlow } from "../machines/checkout-flow.ts";
import { couriered, storeCourieredSetup } from "../courier-app.ts";

/**
 * The longest line the courier takes.
 */
export const LINE_35 = "Flat 2, 12 Canal Street, Manchester";

/**
 * One character more than the courier takes.
 */
export const LINE_36 = `${LINE_35}.`;

/**
 * The shopper types a line the courier takes, then one a character longer: the checkout, asked by
 * the form, refuses the longer one, and the form keeps the line it had. Wrong ending: the form
 * takes the longer line and the label is printed cut short.
 */
export const courierLine = Story.app(storeCourieredSetup, {
  id: "shop/courier-line",
  fixtures: [ShopFake, CartFake],
  runRules,
})
  .ensure(mainShopper)
  .ensure(lined)
  .ensure(couriered)
  .send(lined, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .send(couriered, CheckoutFlow.E.Begin())
  .send(couriered, CheckoutFlow.E.AddressTyped({ text: LINE_35 }))
  .checkpoint("taken")
  .send(couriered, CheckoutFlow.E.AddressTyped({ text: LINE_36 }))
  .checkpoint("refused");

/**
 * The longest line the express courier takes.
 */
export const LINE_30 = "12 Canal Street, Manchester M1";

/**
 * The shopper enters a 35-character line, chooses express and comes back to the address: the
 * express courier takes 30, so the checkout refuses the line it took before and takes a shorter
 * one. Wrong ending: the guard reads the form's memory, not the checkout's, and takes the long
 * line for an express label.
 */
export const courierExpress = Story.app(storeCourieredSetup, {
  id: "shop/courier-express",
  fixtures: [ShopFake, CartFake],
  runRules,
})
  .ensure(mainShopper)
  .ensure(lined)
  .ensure(couriered)
  .send(lined, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .send(couriered, CheckoutFlow.E.Begin())
  .send(couriered, CheckoutFlow.E.AddressTyped({ text: LINE_35 }))
  .send(couriered, CheckoutFlow.E.AddressEntered({ line1: LINE_35 }))
  .send(couriered, CheckoutFlow.E.MethodChosen({ method: "express" }))
  .send(couriered, CheckoutFlow.E.Back())
  .send(couriered, CheckoutFlow.E.Back())
  .send(couriered, CheckoutFlow.E.AddressTyped({ text: LINE_35 }))
  .checkpoint("refused")
  .send(couriered, CheckoutFlow.E.AddressTyped({ text: LINE_30 }))
  .checkpoint("taken");

/**
 * The form alone, as a host that says nothing about lines places it: every line is taken; with
 * the stand-in host saying no, none is.
 */
export const formAlone = Story.fragment(AddressForm, { id: "shop/address-form-alone", runRules })
  .enter({ line1: "" })
  .send(AddressForm.E.Typed({ text: LINE_36 }))
  .checkpoint("taken")
  .guards({ allowed: deny("NotHere") })
  .send(AddressForm.E.Typed({ text: "12 Canal St" }))
  .checkpoint("refused");

/**
 * Every Story of the checkout's courier lines, by name.
 */
export const courierStories = { courierLine, courierExpress };

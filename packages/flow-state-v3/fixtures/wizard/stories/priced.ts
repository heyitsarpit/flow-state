import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { BookingFake } from "../server/layer.ts";
import { priced, wizardPricedSetup } from "../priced-app.ts";
import { Quote } from "../machines/quote.ts";

/**
 * Ada's quote on its cover with breakdown, legal and key cover added, in that order, breakdown at
 * roadside.
 */
export const pricedCover = (id: string) =>
  Story.app(wizardPricedSetup, { id, fixtures: [BookingFake], runRules })
    .ensure(priced)
    .send(priced, Quote.E.Holder({ name: "Ada Lovelace" }))
    .send(priced, Quote.E.Licence({ number: "LOVEL-815" }))
    .send(priced, Quote.E.Claims({ count: 1 }))
    .send(priced, Quote.E.Car({ make: "Volvo", year: 2019 }))
    .send(priced, Quote.E.Previous())
    .send(priced, Quote.E.AddAddon({ id: "breakdown" }))
    .send(priced, Quote.E.AddAddon({ id: "legal" }))
    .send(priced, Quote.E.AddAddon({ id: "keys" }))
    .send(priced, Quote.E.AddonLevel({ addon: "breakdown", level: "roadside" }));

const repriced = (addon: string, cover: string) =>
  ({
    name: "Repriced",
    payload: { addon, cover },
    address: `addons[${addon}]`,
  }) as const;

/**
 * A previewed cover reprices each add-on in the picked list's order; put in reverse order, the
 * next preview reprices them in the new order; legal removed, it reprices the two left. Wrong
 * ending: the rows flash in the order they were added, so after the reverse the view flashes the
 * wrong rows.
 */
export const pricedReordered = pricedCover("wizard/priced-reordered")
  .send(priced, Quote.E.PreviewCover({ level: "comprehensive" }))
  .emits(priced, [
    repriced("breakdown", "comprehensive"),
    repriced("legal", "comprehensive"),
    repriced("keys", "comprehensive"),
  ])
  .send(priced, Quote.E.ReverseAddons())
  .send(priced, Quote.E.PreviewCover({ level: "third party" }))
  .emits(priced, [
    repriced("keys", "third party"),
    repriced("legal", "third party"),
    repriced("breakdown", "third party"),
  ])
  .send(priced, Quote.E.RemoveAddon({ id: "legal" }))
  .send(priced, Quote.E.PreviewCover({ level: "comprehensive" }))
  .emits(priced, [repriced("keys", "comprehensive"), repriced("breakdown", "comprehensive")])
  .checkpoint("removed");

/**
 * A preview with no add-ons tells the view nothing; a reload on the cover tells it nothing; the
 * next preview reprices the one add-on.
 */
export const pricedNone = Story.app(wizardPricedSetup, {
  id: "wizard/priced-none",
  fixtures: [BookingFake],
  runRules,
})
  .ensure(priced)
  .send(priced, Quote.E.Holder({ name: "Ada Lovelace" }))
  .send(priced, Quote.E.Licence({ number: "LOVEL-815" }))
  .send(priced, Quote.E.Claims({ count: 1 }))
  .send(priced, Quote.E.Car({ make: "Volvo", year: 2019 }))
  .send(priced, Quote.E.Previous())
  .send(priced, Quote.E.PreviewCover({ level: "comprehensive" }))
  .emits(priced, [])
  .send(priced, Quote.E.AddAddon({ id: "breakdown" }))
  .reload()
  .emits(priced, [])
  .send(priced, Quote.E.PreviewCover({ level: "third party" }))
  .emits(priced, [repriced("breakdown", "third party")])
  .checkpoint("previewed");

/**
 * Every Story of the quote that tells its view prices, by name.
 */
export const pricedStories = { pricedReordered, pricedNone };

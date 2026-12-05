import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { BookingFake } from "../server/layer.ts";
import { quote, wizardQuotesSetup } from "../grown-app.ts";
import { Quote } from "../machines/quote.ts";

/**
 * The grown wizard app over its booking fake: every quote Story starts here.
 */
export const quoteStory = (id: string) =>
  Story.app(wizardQuotesSetup, { id, fixtures: [BookingFake], runRules });

/**
 * Ada's quote.
 */
export const ada = quote("q-ada");

/**
 * Ada's quote at its main driver's claims, the licence entered.
 */
export const atMainClaims = (id: string) =>
  quoteStory(id)
    .ensure(ada)
    .send(ada, Quote.E.Holder({ name: "Ada Lovelace" }))
    .send(ada, Quote.E.Licence({ number: "LOVEL-815" }));

/**
 * A whole quote: the main driver through both of the driver step's screens, the car, a second
 * driver by the same step three levels deep, the cover, and back from the review to the extras.
 */
export const quoteUsual = atMainClaims("wizard/quote-usual")
  .checkpoint("main claims")
  .send(ada, Quote.E.Claims({ count: 1 }))
  .checkpoint("car")
  .send(ada, Quote.E.Car({ make: "Volvo", year: 2019 }))
  .checkpoint("second driver")
  .send(ada, Quote.E.Licence({ number: "BYRON-788" }))
  .send(ada, Quote.E.Claims({ count: 0 }))
  .checkpoint("cover")
  .send(ada, Quote.E.Cover({ level: "comprehensive" }))
  .checkpoint("review")
  .send(ada, Quote.E.Back())
  .checkpoint("back to extras");

/**
 * Back from the main driver's claims, a transition of the quote's own: the driver step is
 * abandoned, not finished, so it hands back its licence; entering it again starts from that
 * licence, at its first screen.
 */
export const quoteBackMidDriver = atMainClaims("wizard/quote-back-mid-driver")
  .send(ada, Quote.E.Back())
  .checkpoint("holder again")
  .send(ada, Quote.E.Holder({ name: "Ada King" }))
  .checkpoint("driver again");

/**
 * The second driver's licence is typed, then the driver goes back to the first screen and skips:
 * a driver step's own exit, so nothing is handed back, though a licence was typed.
 */
export const quoteSecondSkipped = atMainClaims("wizard/quote-second-skipped")
  .send(ada, Quote.E.Claims({ count: 1 }))
  .send(ada, Quote.E.Car({ make: "Volvo", year: 2019 }))
  .send(ada, Quote.E.Licence({ number: "BYRON-788" }))
  .send(ada, Quote.E.Previous())
  .send(ada, Quote.E.Previous())
  .checkpoint("cover");

/**
 * Reloads at the deepest step: the second driver's claims screen, three levels into the quote,
 * comes back as it was, and the quote goes on from it.
 */
export const quoteReloadedDeep = atMainClaims("wizard/quote-reloaded-deep")
  .send(ada, Quote.E.Claims({ count: 1 }))
  .send(ada, Quote.E.Car({ make: "Volvo", year: 2019 }))
  .send(ada, Quote.E.Licence({ number: "BYRON-788" }))
  .checkpoint("deepest")
  .reload()
  .checkpoint("reloaded")
  .send(ada, Quote.E.Claims({ count: 2 }))
  .checkpoint("cover");

/**
 * Sixteen quotes side by side: each in its main driver's step, every other one at its claims.
 */
export const quotesMany = Array.from({ length: 16 }, (_, n) => n)
  .reduce((story, n) => {
    const ref = quote(`q-${String(n)}`);
    const named = story.ensure(ref).send(ref, Quote.E.Holder({ name: `Holder ${String(n)}` }));

    return n % 2 === 0 ? named : named.send(ref, Quote.E.Licence({ number: `L-${String(n)}` }));
  }, quoteStory("wizard/quotes-many"))
  .checkpoint("all");

/**
 * Skipping the main driver at its first screen: the quote's own move to the driver step (a raise
 * into a step the same turn leaves would not build) and the step's exit back to the holder are two
 * moves in one turn, so the turn is refused whole.
 */
export const quoteTwoMoves = quoteStory("wizard/quote-two-moves")
  .ensure(ada)
  .send(ada, Quote.E.Holder({ name: "Ada Lovelace" }))
  .send(ada, Quote.E.SkipDriver())
  .checkpoint("refused");

/**
 * A licence typed with a character no licence has, then Back: the driver step's handing back of
 * it throws, so the Back is refused whole and the step stays as it was.
 */
export const quoteUnreadableLicence = quoteStory("wizard/quote-unreadable-licence")
  .ensure(ada)
  .send(ada, Quote.E.Holder({ name: "Ada Lovelace" }))
  .send(ada, Quote.E.Licence({ number: "LOVEL?815" }))
  .send(ada, Quote.E.Back())
  .checkpoint("refused");

/**
 * Ada's quote at its cover, the second driver skipped.
 */
export const atCover = (id: string) =>
  atMainClaims(id)
    .send(ada, Quote.E.Claims({ count: 1 }))
    .send(ada, Quote.E.Car({ make: "Volvo", year: 2019 }))
    .send(ada, Quote.E.Previous());

/**
 * Add-ons on the cover. Breakdown cover is chosen at roadside, its note starting again for that
 * level, and a note for the desk is written; legal cover joins, and breakdown carries on as it was.
 * In reverse order, a level for one add-on passes legal first, then breakdown. A new level for
 * breakdown starts its note again, which hands its text back. Legal is removed: it hands its level
 * back to the quote, and its note says nothing. On to the review, breakdown hands its level back;
 * back on the cover, it starts again from that level, with a new note.
 */
export const quoteAddons = atCover("wizard/quote-addons")
  .send(ada, Quote.E.AddAddon({ id: "breakdown" }))
  .send(ada, Quote.E.AddonLevel({ addon: "breakdown", level: "roadside" }))
  .send(ada, Quote.E.AddonNote({ addon: "breakdown", text: "keys at the desk" }))
  .checkpoint("one")
  .send(ada, Quote.E.AddAddon({ id: "legal" }))
  .checkpoint("two")
  .send(ada, Quote.E.ReverseAddons())
  .send(ada, Quote.E.AddonLevel({ addon: "legal", level: "basic" }))
  .checkpoint("sorted")
  .send(ada, Quote.E.AddonLevel({ addon: "breakdown", level: "national" }))
  .checkpoint("relevelled")
  .send(ada, Quote.E.RemoveAddon({ id: "legal" }))
  .checkpoint("removed")
  .send(ada, Quote.E.Cover({ level: "comprehensive" }))
  .checkpoint("review")
  .send(ada, Quote.E.Back())
  .checkpoint("cover again");

/**
 * A level and a note chosen at once: the note goes to the note of the level before, which arms its
 * save and then starts again for the new level, handing its text back. The fresh note armed
 * nothing, so two minutes on nothing is saved.
 */
export const quoteAddonChosen = atCover("wizard/quote-addon-chosen")
  .send(ada, Quote.E.AddAddon({ id: "breakdown" }))
  .send(ada, Quote.E.AddonChosen({ addon: "breakdown", level: "roadside", text: "keys" }))
  .checkpoint("chosen")
  .advance("2 minutes")
  .checkpoint("later");

/**
 * Clearing the add-ons while one is chosen: the clear forgets every level while the removed add-on
 * hands its level back, two writes of the levels in one turn, so the clear is refused whole.
 */
export const quoteAddonsCleared = atCover("wizard/quote-addons-cleared")
  .send(ada, Quote.E.AddAddon({ id: "breakdown" }))
  .send(ada, Quote.E.AddonLevel({ addon: "breakdown", level: "roadside" }))
  .send(ada, Quote.E.ClearAddons())
  .checkpoint("refused");

/**
 * The quote is disposed on its cover with an add-on and its note written: the add-on and its note
 * end with it and hand nothing back.
 */
export const quoteAddonsDisposed = atCover("wizard/quote-addons-disposed")
  .send(ada, Quote.E.AddAddon({ id: "breakdown" }))
  .send(ada, Quote.E.AddonNote({ addon: "breakdown", text: "keys at the desk" }))
  .checkpoint("chosen")
  .dispose(ada)
  .checkpoint("disposed");

/**
 * The main driver's claims counted on the claims screen's stepper, then a reload: the stepper, two
 * levels into the quote, comes back with its count.
 */
export const quoteStepperReloaded = atMainClaims("wizard/quote-stepper-reloaded")
  .send(ada, Quote.E.More())
  .send(ada, Quote.E.More())
  .checkpoint("counted")
  .reload()
  .checkpoint("reloaded")
  .send(ada, Quote.E.Fewer())
  .checkpoint("one fewer");

/**
 * Every quote Story, by name.
 */
export const quoteStories = {
  quoteUsual,
  quoteBackMidDriver,
  quoteSecondSkipped,
  quoteReloadedDeep,
  quotesMany,
  quoteTwoMoves,
  quoteUnreadableLicence,
  quoteAddons,
  quoteAddonsCleared,
  quoteAddonChosen,
  quoteAddonsDisposed,
  quoteStepperReloaded,
};

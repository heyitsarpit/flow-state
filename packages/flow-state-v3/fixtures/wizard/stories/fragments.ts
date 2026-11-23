import { Story } from "../../../src/host/testing/index.ts";
import { BookingFake } from "../server/layer.ts";
import { quote, wizardQuotesSetup } from "../grown-app.ts";
import { Quote } from "../machines/quote.ts";

/**
 * The grown wizard app over its booking fake: every quote Story starts here.
 */
export const quoteStory = (id: string) =>
  Story.app(wizardQuotesSetup, { id, fixtures: [BookingFake] });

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
 * Skipping the main driver at its first screen: the quote's own move to the car and the driver
 * step's exit back to the holder are two moves in one turn, so the turn is refused whole.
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
};

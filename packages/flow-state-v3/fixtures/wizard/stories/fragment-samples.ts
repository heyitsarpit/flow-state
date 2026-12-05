import { samplesOf } from "../../../src/host/testing/index.ts";
import { Quote } from "../machines/quote.ts";
import { ada, quoteStory } from "./fragments.ts";

/**
 * What a driver does with a quote, for generated runs: an empty holder and licence, claims of
 * -1, 0 and 2^53, a car of year 0, each step's back, and both covers.
 */
export const quoteSamples = samplesOf({
  id: "wizard-quotes",
  story: quoteStory("wizard-quotes/samples"),
  names: { setup: "wizardQuotesSetup", fixtures: ["BookingFake"] },
  actors: { ada },
  servers: {},
  failures: [],
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(ada, Quote.E.Holder({ name: "" }))
      .send(ada, Quote.E.Licence({ number: "" }))
      .send(ada, Quote.E.Claims({ count: -1 }))
      .send(ada, Quote.E.Claims({ count: 0 }))
      .send(ada, Quote.E.Claims({ count: 2 ** 53 }))
      .send(ada, Quote.E.Previous())
      .send(ada, Quote.E.Back())
      .send(ada, Quote.E.Car({ make: "Volvo", year: 0 }))
      .send(ada, Quote.E.Cover({ level: "third party" }))
      .send(ada, Quote.E.Cover({ level: "comprehensive" })),
});

import { Layer } from "effect";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { BookingLive } from "./adapters/booking.ts";
import { BookingMachine } from "./machines/booking.ts";
import { QuoteMachine } from "./machines/quote.ts";

/**
 * Ada's quote, whose add-ons tell the view their price for a previewed cover.
 */
export const priced = actorRef(QuoteMachine, { quote: "q-ada" });

/**
 * The wizard app with quotes whose add-ons tell the view their price.
 */
export const wizardPriced = app({
  id: "wizard",
  machines: { booking: BookingMachine, quotes: QuoteMachine },
});

/**
 * Its real setup: the booking service over HTTP, persisted, each capture written at once.
 */
export const wizardPricedSetup = runtimeSetup({
  app: wizardPriced,
  services: Layer.merge(BookingLive("https://booking.example"), layerIndexedDb()),
  scope: "wizard",
  persistence: { captureMs: 0 },
});

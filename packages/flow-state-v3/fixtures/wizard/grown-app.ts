import { Layer } from "effect";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { BookingLive } from "./adapters/booking.ts";
import { BookingMachine } from "./machines/booking.ts";
import { QuoteMachine } from "./machines/quote.ts";

/**
 * A quote, named by its id.
 */
export const quote = (id: string) => actorRef(QuoteMachine, { quote: id });

/**
 * The wizard app grown with quotes, under the wizard's app id.
 */
export const wizardQuotesApp = app({
  id: "wizard",
  machines: { booking: BookingMachine, quotes: QuoteMachine },
});

/**
 * The grown app's real setup: the booking service over HTTP, persisted, each capture written at
 * once.
 */
export const wizardQuotesSetup = runtimeSetup({
  app: wizardQuotesApp,
  services: Layer.merge(BookingLive("https://booking.example"), layerIndexedDb()),
  scope: "wizard",
  persistence: { captureMs: 0 },
});

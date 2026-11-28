import { Redacted, Schema } from "effect";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";

/**
 * The card a shopper types at checkout: its number is a `Schema.Redacted` value and the
 * cardholder's name is annotated sensitive, so neither may leave the process except as a keyed
 * digest.
 */
export const CardEntry = definition({
  id: "Shop/CardEntry",
  states: ["EMPTY", "ENTERED"],
  events: {
    Entered: {
      cardNumber: Schema.Redacted(Schema.String),
      holder: Schema.String.annotate({ sensitive: true }),
    },
    Cleared: {},
  },
  memory: {
    cardNumber: Flow.initial(Schema.Redacted(Schema.String), Redacted.make("")),
    holder: Flow.initial(Schema.String.annotate({ sensitive: true }), ""),
    entries: Flow.initial(Schema.Number, 0),
  },
});

/**
 * The card entry: entering a card keeps it until it is cleared.
 */
export const CardEntryMachine = machine(CardEntry, ({ S }) => ({
  default: S.EMPTY,
  on: {
    Entered: {
      target: S.ENTERED,
      updateMemory: ({ event, memory }) => ({
        cardNumber: event.cardNumber,
        holder: event.holder,
        entries: memory.entries + 1,
      }),
    },
    Cleared: {
      target: S.EMPTY,
      updateMemory: () => ({ cardNumber: Redacted.make(""), holder: "" }),
    },
  },
}));

/**
 * The card number every redaction check looks for, raw.
 */
export const CARD_NUMBER = "4242 4242 4242 4242";

/**
 * The cardholder every redaction check looks for, raw.
 */
export const CARDHOLDER = "Ada Lovelace";

/**
 * The checkout's card entry.
 */
export const checkoutCard = actorRef(CardEntryMachine, "checkout-1");

/**
 * The shop's card entry app.
 */
export const cardShop = app({ id: "shop/cards", machines: { card: CardEntryMachine } });

/**
 * The card entry app's setup.
 */
export const cardShopSetup = runtimeSetup({ app: cardShop });

/**
 * The card typed into the checkout.
 */
export const enteredCard = CardEntry.E.Entered({
  cardNumber: Redacted.make(CARD_NUMBER),
  holder: CARDHOLDER,
});

/**
 * Story of the wrong ending: a shopper types the card and then clears it. Right ending: the number
 * and the name are raw in the checkpoint and digests everywhere out of the process. Wrong ending:
 * the number, its last four digits or `<redacted>` text in a sink record, the export or the CLI.
 */
export const cardRedacted = Story.app(cardShopSetup, {
  id: "shop/card-redacted",
  fixtures: [],
  runRules,
})
  .ensure(checkoutCard)
  .send(checkoutCard, enteredCard)
  .checkpoint("entered")
  .send(checkoutCard, CardEntry.E.Cleared())
  .checkpoint("cleared");

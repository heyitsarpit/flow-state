import { Effect, Redacted, Schema } from "effect";
import { Story } from "../../src/host/testing/index.ts";
import { runRules } from "../rules.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";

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
 * A saved card named by its holder: the holder is the actor's input, annotated sensitive, so the
 * actor's name and key carry a sensitive value.
 */
export const SavedCard = definition({
  id: "Shop/SavedCard",
  states: ["SAVED", "REMOVED"],
  events: { Remove: {} },
  memory: { holder: Flow.input(Schema.String.annotate({ sensitive: true })) },
});

/**
 * The saved card: removing it ends its use.
 */
export const SavedCardMachine = machine(SavedCard, ({ S }) => ({
  default: S.SAVED,
  states: { SAVED: { on: { Remove: S.REMOVED } } },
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
export const cardShop = app({
  id: "shop/cards",
  machines: { card: CardEntryMachine, saved: SavedCardMachine },
});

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

/**
 * A Story of one holder's saved card, removed: the holder names the actor.
 */
export const savedCardStory = (id: string, holder: string) =>
  Story.app(cardShopSetup, { id, fixtures: [], runRules })
    .ensure(actorRef(SavedCardMachine, { holder }))
    .send(actorRef(SavedCardMachine, { holder }), SavedCard.E.Remove())
    .checkpoint("removed");

/**
 * Story of the wrong ending: Ada's saved card, removed. Right ending: the actor's name leaves the
 * process as a digest in every print, summary and comparison. Wrong ending: `Shop/SavedCard[holder=Ada
 * Lovelace]` in the trace text or a summary's actor list.
 */
export const savedCardRemoved = savedCardStory("shop/saved-card-removed", CARDHOLDER);

/**
 * The same Story for another holder, which a comparison tells apart without naming either.
 */
export const otherSavedCardRemoved = savedCardStory("shop/saved-card-removed", "Grace Hopper");

/**
 * The card processor's verify call, as a careless adapter writes it: its failure is an Error whose
 * message quotes the cardholder, a sensitive input field.
 */
export const verifyHolder = transaction({
  id: "Shop/verify-holder",
  input: { holder: Schema.String.annotate({ sensitive: true }) },
  key: ["holder"],
  concurrency: "reject",
  services: [],
  commit: (input) => Effect.die(new Error(`processor refused cardholder ${input.holder}`)),
});

/**
 * The card check: asking verifies the holder with the processor.
 */
export const HolderCheck = definition({
  id: "Shop/HolderCheck",
  states: ["IDLE", "ASKED"],
  events: { Verify: { holder: Schema.String.annotate({ sensitive: true }) } },
  internalEvents: { Verified: {}, Unsure: Flow.uncertain({}) },
  memory: { asked: Flow.initial(Schema.Number, 0) },
  operations: ({ E }) => ({
    verify: verifyHolder.outcomes({ success: E.Verified, failure: {}, unknown: E.Unsure }),
  }),
});

/**
 * The card check machine.
 */
export const HolderCheckMachine = machine(HolderCheck, ({ S, O }) => ({
  default: S.IDLE,
  on: {
    Verify: {
      target: S.ASKED,
      updateMemory: ({ memory }) => ({ asked: memory.asked + 1 }),
      actions: [O.verify.commit(({ event }) => ({ holder: event.holder }))],
    },
    Unsure: { actions: [O.verify.cancel] },
  },
}));

/**
 * The checkout's card check.
 */
export const holderCheck = actorRef(HolderCheckMachine, "checkout-1");

/**
 * The card check app and its setup.
 */
export const holderCheckShop = app({
  id: "shop/holder-check",
  machines: { check: HolderCheckMachine },
});

/**
 * The card check's setup.
 */
export const holderCheckSetup = runtimeSetup({ app: holderCheckShop });

/**
 * Story of the wrong ending: the processor's failure quotes the cardholder. Right ending: the
 * Error's message leaves the process with the holder as a digest in every print and summary.
 * Wrong ending: `processor refused cardholder Ada Lovelace` in `story run` or `flow trace`.
 */
export const holderRefused = Story.app(holderCheckSetup, {
  id: "shop/holder-refused",
  fixtures: [],
  runRules,
})
  .ensure(holderCheck)
  .send(holderCheck, HolderCheck.E.Verify({ holder: CARDHOLDER }))
  .checkpoint("asked");

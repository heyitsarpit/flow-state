import { Effect, Option, Schema } from "effect";
import { Step, Story, type Rule } from "../../src/host/testing/index.ts";
import { runRules } from "../rules.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../src/index.ts";

const Secret = Schema.String.annotate({ sensitive: true });

const SecretNumber = Schema.Number.annotate({ sensitive: true });

/**
 * A card kept in a wallet: its number is sensitive inside a class.
 */
export class KeptCard extends Schema.Class<KeptCard>("KeptCard")({
  number: Secret,
  brand: Schema.String,
}) {}

/**
 * A shopper's wallet, named by the member number, which is sensitive: its PIN is a sensitive
 * number, a backup card sits in an Option, labels are keyed by card number in a Map, the cards
 * seen sit in a Set, the main card is a class, and nicknames are keyed by a card number that
 * appears nowhere else.
 */
export const Wallet = definition({
  id: "Shop/Wallet",
  states: ["EMPTY", "FILLED"],
  events: {
    Filled: {
      pin: SecretNumber,
      backup: Schema.Option(Secret),
      labels: Schema.ReadonlyMap(Secret, Schema.String),
      seen: Schema.ReadonlySet(Secret),
      main: KeptCard,
      nicknames: Schema.Record(Secret, Schema.String),
    },
  },
  memory: {
    member: Flow.input(Schema.NumberFromString.annotate({ sensitive: true })),
    pin: Flow.initial(SecretNumber, 0),
    backup: Flow.initial(Schema.Option(Secret), Option.none()),
    labels: Flow.initial(Schema.ReadonlyMap(Secret, Schema.String), new Map()),
    seen: Flow.initial(Schema.ReadonlySet(Secret), new Set()),
    main: Flow.initial(Schema.Option(KeptCard), Option.none()),
    nicknames: Flow.initial(Schema.Record(Secret, Schema.String), {}),
  },
});

/**
 * The wallet: filling it keeps every card it is given.
 */
export const WalletMachine = machine(Wallet, ({ S }) => ({
  default: S.EMPTY,
  on: {
    Filled: {
      target: S.FILLED,
      updateMemory: ({ event }) => ({
        pin: event.pin,
        backup: event.backup,
        labels: event.labels,
        seen: event.seen,
        main: Option.some(event.main),
        nicknames: event.nicknames,
      }),
    },
  },
}));

/**
 * The member number the wallet is named by, raw.
 */
export const MEMBER = 73_190_428;

/**
 * The PIN, raw.
 */
export const PIN = 58_213_674;

/**
 * The backup card's number, raw: held in an Option.
 */
export const BACKUP = "BACKUP-5105105105105100";

/**
 * A labelled card's number, raw: a Map key.
 */
export const LABELLED = "LABEL-4012888888881881";

/**
 * A seen card's number, raw: held in a Set.
 */
export const SEEN = "SEEN-6011111111111117";

/**
 * The main card's number, raw: a class field.
 */
export const MAIN = "MAIN-3530111333300000";

/**
 * A nicknamed card's number, raw: only ever a record key.
 */
export const NICKNAMED = "NICK-6304000000000000";

/**
 * The shopper's wallet.
 */
export const wallet = actorRef(WalletMachine, { member: MEMBER });

/**
 * The wallet app.
 */
export const walletShop = app({ id: "shop/wallet", machines: { wallet: WalletMachine } });

/**
 * The wallet app's setup.
 */
export const walletShopSetup = runtimeSetup({ app: walletShop });

/**
 * Story of the wrong ending: the shopper fills the wallet. Right ending: every sensitive value,
 * whatever its type or container, leaves the process as a digest. Wrong ending: the member
 * number, the PIN or any card number raw in an export, a print or a sink record.
 */
export const walletFilled = Story.app(walletShopSetup, {
  id: "shop/wallet-filled",
  fixtures: [],
  runRules,
})
  .ensure(wallet)
  .send(
    wallet,
    Wallet.E.Filled({
      pin: PIN,
      backup: Option.some(BACKUP),
      labels: new Map([[LABELLED, "work"]]),
      seen: new Set([SEEN]),
      main: new KeptCard({ number: MAIN, brand: "visa" }),
      nicknames: { [NICKNAMED]: "old card" },
    }),
  )
  .checkpoint("filled");

/**
 * A card field a view makes with the card's hint as a prop, which is sensitive.
 */
export const CardField = definition({
  id: "Shop/CardField",
  states: ["SHOWN"],
  events: { Focus: {} },
  props: { hint: Secret.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))) },
});

/**
 * The card field: focusing it changes nothing.
 */
export const CardFieldMachine = machine(CardField, ({ S }) => ({
  default: S.SHOWN,
  on: { Focus: {} },
}));

/**
 * The hint the view gives first, raw.
 */
export const HINT = "HINT-ends-in-0005";

/**
 * The hint the view gives next, raw.
 */
export const NEXT_HINT = "HINT-ends-in-0009";

/**
 * Story of the wrong ending: the view gives the card field a hint, then another. Right ending:
 * each hint leaves the process as a digest. Wrong ending: a hint raw in the props a trace prints.
 */
export const hintChanged = Story.machine(CardFieldMachine, {
  id: "shop/hint-changed",
  props: { hint: HINT },
  runRules,
})
  .send(CardField.E.Focus())
  .props({ hint: NEXT_HINT })
  .checkpoint("changed");

/**
 * A card check that notes whose card it checks: the note glues the cardholder, a sensitive
 * value, to the letters around it in a field that is not sensitive.
 */
export const GluedCheck = definition({
  id: "Shop/GluedCheck",
  states: ["IDLE", "ASKED"],
  events: { Verify: { holder: Secret } },
  memory: { note: Flow.initial(Schema.String, "") },
});

/**
 * The glued card check machine.
 */
export const GluedCheckMachine = machine(GluedCheck, ({ S }) => ({
  default: S.IDLE,
  on: {
    Verify: {
      target: S.ASKED,
      updateMemory: ({ event }) => ({ note: `checking:holder=${event.holder}xx` }),
    },
  },
}));

/**
 * The cardholder the glued checks look for, raw.
 */
export const GLUED_HOLDER = "Grace Brewster";

/**
 * The glued card check.
 */
export const gluedCheck = actorRef(GluedCheckMachine, "checkout-1");

/**
 * The glued card check app's setup.
 */
export const gluedCheckSetup = runtimeSetup({
  app: app({ id: "shop/glued-check", machines: { check: GluedCheckMachine } }),
});

/**
 * Story of the wrong ending: the check's note glues the cardholder to other letters. Right
 * ending: the holder is a digest wherever the note is printed. Wrong ending:
 * `holder=Grace Brewsterxx` in a print.
 */
export const gluedRefused = Story.app(gluedCheckSetup, {
  id: "shop/glued-refused",
  fixtures: [],
  runRules,
})
  .ensure(gluedCheck)
  .send(gluedCheck, GluedCheck.E.Verify({ holder: GLUED_HOLDER }))
  .checkpoint("asked");

/**
 * A careless run rule: its check throws an Error quoting the cardholder it read.
 */
export const holderQuoted: Rule<"Shop holder"> = {
  rule: "Shop holder",
  broken: () => {
    throw new Error(`rule read holder ${GLUED_HOLDER}`);
  },
};

/**
 * Story of the wrong ending: a run rule throws an Error quoting the cardholder. Right ending:
 * `story.run()` rejects with a `StoryFailed` whose message carries the holder as a digest. Wrong
 * ending: the holder raw in that message.
 */
export const holderRuleThrew = Story.app(gluedCheckSetup, {
  id: "shop/holder-rule-threw",
  fixtures: [],
  runRules: [...runRules, holderQuoted],
})
  .ensure(gluedCheck)
  .send(gluedCheck, GluedCheck.E.Verify({ holder: GLUED_HOLDER }))
  .checkpoint("asked");

/**
 * A careless property: it throws an Error quoting the cardholder when the run sent a check for her.
 */
export const holderReadBack: Rule<"Shop holder read"> = {
  rule: "Shop holder read",
  broken: (run) => {
    for (const step of run.steps)
      if (Step.$is("send")(step) && "holder" in step.event && step.event.holder === GLUED_HOLDER)
        throw new Error(`rule read holder ${GLUED_HOLDER}`);

    return [];
  },
};

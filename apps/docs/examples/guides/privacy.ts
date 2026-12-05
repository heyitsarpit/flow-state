// Privacy guide
import { Effect } from "effect";
import { ProofFailed } from "./parts/proof.ts";

// [!region full]
import { Redacted, Schema } from "effect";
import { actorRef, app, definition, deny, Flow, machine, runtimeSetup } from "flow-state";
import { dehydrate } from "flow-state/server";
import { defineConfig, Story, traceView } from "flow-state/testing";

// [!region card-def]
export const CardEntry = definition({
  id: "Guide/PrivacyCardEntry",
  states: ["EMPTY", "ENTERED"],
  events: {
    Enter: {
      cardNumber: Schema.Redacted(Schema.String),
      holder: Schema.String.annotate({ sensitive: true }),
    },
    TypeCvv: { cvv: Schema.Redacted(Schema.String) },
    Pay: {},
    Clear: {},
  },
  memory: {
    cardNumber: Flow.initial(Schema.Redacted(Schema.String), Redacted.make("")), // [!code hl]
    holder: Flow.initial(Schema.String.annotate({ sensitive: true }), ""),
    cvvDraft: Flow.private(Flow.initial(Schema.Redacted(Schema.String), Redacted.make(""))),
  },
});
// [!endregion card-def]

// [!region card-machine]
export const CardEntryMachine = machine(CardEntry, ({ S }) => ({
  default: S.EMPTY,
  states: {
    EMPTY: {
      on: {
        Enter: {
          target: S.ENTERED,
          updateMemory: ({ event }) => ({ cardNumber: event.cardNumber, holder: event.holder }),
        },
      },
    },
    ENTERED: {
      on: {
        TypeCvv: { updateMemory: ({ event }) => ({ cvvDraft: event.cvv }) },
        Pay: {
          guard: [
            ({ memory }) => Redacted.value(memory.cvvDraft).length === 3 || deny("CvvMissing"),
          ],
          updateMemory: () => ({ cvvDraft: Redacted.make("") }),
        },
        Clear: {
          target: S.EMPTY,
          updateMemory: () => ({
            cardNumber: Redacted.make(""),
            holder: "",
            cvvDraft: Redacted.make(""),
          }),
        },
      },
    },
  },
}));

export const cardActor = actorRef(CardEntryMachine, "main");
export const cardApp = app({ id: "guide/privacy", machines: { card: CardEntryMachine } });
export const cardSetup = runtimeSetup({ app: cardApp });
// [!endregion card-machine]

// [!region digest-config]
const digestKey = process.env.FLOW_DIGEST_KEY;

const apps = [{ app: cardApp, stories: ["src/**/*.stories.ts"] }];

export const privacyConfig =
  digestKey === undefined ? defineConfig({ apps }) : defineConfig({ apps, digestKey }); // [!code hl]
// [!endregion digest-config]

// [!region dehydrate-private]
const dehydrateCard = () =>
  dehydrate(
    cardSetup,
    (runtime) => {
      const actor = runtime.ensureActor(cardActor);
      actor.send(CardEntry.E.Enter({ cardNumber: Redacted.make("4242"), holder: "Ada" })); // [!code hl]
    },
    { within: "1 second" },
  );
// [!endregion dehydrate-private]

// [!region trace-view]
export const enteredStory = Story.app(cardSetup, {
  id: "guide-privacy/entered",
  fixtures: [],
  runRules: [],
})
  .ensure(cardActor)
  .send(cardActor, CardEntry.E.Enter({ cardNumber: Redacted.make("4242"), holder: "Ada" }))
  .send(cardActor, CardEntry.E.TypeCvv({ cvv: Redacted.make("xyz") }))
  .send(cardActor, CardEntry.E.Pay())
  .checkpoint("paid");

const traceJson = (run: Awaited<ReturnType<typeof enteredStory.run>>) =>
  JSON.stringify(traceView(run)); // [!code hl]
// [!endregion trace-view]

// [!endregion full]

export const provePrivacy = Effect.gen(function* () {
  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: dehydrate returns a Promise
  const payload = yield* Effect.tryPromise({
    try: dehydrateCard,
    catch: (error) => new ProofFailed({ message: String(error) }),
  });

  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: Story.run returns a Promise
  const enteredRun = yield* Effect.tryPromise({
    try: () => enteredStory.run(),
    catch: (error) => new ProofFailed({ message: String(error) }),
  });

  const json = traceJson(enteredRun);

  if (json.includes("4242") || json.includes("Ada") || json.includes("xyz"))
    return yield* new ProofFailed({ message: "the trace shows a secret" });

  if (JSON.stringify(payload).includes("4242"))
    return yield* new ProofFailed({ message: "the payload shows the card number" });
});

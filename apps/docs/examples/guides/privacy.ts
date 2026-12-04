// Privacy guide
import assert from "node:assert/strict";
import { Effect, Redacted, Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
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
  },
  memory: {
    cardNumber: Flow.initial(Schema.Redacted(Schema.String), Redacted.make("")), // [!code hl]
    holder: Flow.initial(Schema.String.annotate({ sensitive: true }), ""),
    cvvDraft: Flow.private(Flow.initial(Schema.String, "")),
  },
});
// [!endregion card-def]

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
    ENTERED: {},
  },
}));

export const cardActor = actorRef(CardEntryMachine, "main");
export const cardApp = app({ id: "guide/privacy", machines: { card: CardEntryMachine } });
export const cardSetup = runtimeSetup({ app: cardApp });

// [!region digest-config]
export const privacyConfig = defineConfig({
  apps: [{ app: cardApp, stories: ["src/**/*.stories.ts"] }],
  digestKey: "0123456789abcdef".repeat(4), // [!code hl]
});
// [!endregion digest-config]

export const enteredStory = Story.app(cardSetup, {
  id: "guide-privacy/entered",
  fixtures: [],
  runRules: [],
})
  .ensure(cardActor)
  .send(cardActor, CardEntry.E.Enter({ cardNumber: Redacted.make("4242"), holder: "Ada" }))
  .checkpoint("entered");

export const provePrivacy = Effect.gen(function* () {
  // [!region dehydrate-private]
  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: dehydrate returns a Promise
  const payload = yield* Effect.tryPromise({
    try: () =>
      dehydrate(
        cardSetup,
        (runtime) => {
          const actor = runtime.ensureActor(cardActor);
          actor.send(CardEntry.E.Enter({ cardNumber: Redacted.make("4242"), holder: "Ada" })); // [!code hl]
        },
        { within: "1 second" },
      ),
    catch: (error) => new Error(String(error)),
  });
  // [!endregion dehydrate-private]

  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: Story.run returns a Promise
  const enteredRun = yield* Effect.tryPromise({
    try: () => enteredStory.run(),
    catch: (error) => new Error(String(error)),
  });

  // [!region trace-view]
  const view = traceView(enteredRun);
  const json = JSON.stringify(view); // [!code hl]
  // [!endregion trace-view]

  assert.ok(!json.includes("4242") && !json.includes("Ada"));
  assert.ok(!JSON.stringify(payload).includes("4242"));
});

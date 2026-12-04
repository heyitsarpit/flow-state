// Inspect an app and a Runtime, and keep sensitive values out

// [!region full]
import assert from "node:assert/strict";
import { Effect, Redacted, Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { attachInspector, inspect, render } from "flow-state/inspect";
import { Story, traceView } from "flow-state/testing";

// Prose: TBD

// Example: a card entry whose number and holder are sensitive
export const CardEntry = definition({
  id: "Docs/CardEntry",
  states: ["EMPTY", "ENTERED"],
  events: {
    Enter: {
      cardNumber: Schema.Redacted(Schema.String),
      holder: Schema.String.annotate({ sensitive: true }),
    },
    Clear: {},
  },
  memory: {
    cardNumber: Flow.initial(Schema.Redacted(Schema.String), Redacted.make("")),
    holder: Flow.initial(Schema.String.annotate({ sensitive: true }), ""),
  },
});

export const CardEntryMachine = machine(CardEntry, ({ S }) => ({
  default: S.EMPTY,
  on: {
    Enter: {
      target: S.ENTERED,
      updateMemory: ({ event }) => ({ cardNumber: event.cardNumber, holder: event.holder }),
    },
    Clear: {
      target: S.EMPTY,
      updateMemory: () => ({ cardNumber: Redacted.make(""), holder: "" }),
    },
  },
}));

export const card = actorRef(CardEntryMachine, "checkout");

export const cardApp = app({ id: "cards", machines: { card: CardEntryMachine } });
export const cardSetup = runtimeSetup({ app: cardApp });

export const entered = CardEntry.E.Enter({
  cardNumber: Redacted.make("4242 4242 4242 4242"),
  holder: "Ada Lovelace",
});

// Prose: TBD

// Example: read an app's structure without running it
const model = await inspect(cardApp);

assert.match(render(model, "text"), /Docs\/CardEntry/u);

assert.match(render(model, "mermaid"), /EMPTY/u);

// Prose: TBD

// Example: read a live Runtime and watch its evidence
export const live = Effect.gen(function* () {
  const runtime = cardSetup.construct();
  const buffer = attachInspector(runtime, { capacity: 100 });

  yield* runtime.ready();
  runtime.ensureActor(card).send(entered);

  const cut = inspect(runtime);

  assert.equal(cut.actors.length, 1);
  assert.equal(cut.actors[0]?.snapshot.state, "ENTERED");

  yield* Effect.sleep("50 millis");
  assert.ok(buffer.snapshot().records.length > 0);

  yield* runtime.dispose();
});

// Prose: TBD

// Example: a Story over the card entry
export const typesCard = Story.app(cardSetup, { id: "cards/types", fixtures: [], runRules: [] })
  .ensure(card)
  .send(card, entered)
  .checkpoint("entered");

// Example: check the number and the holder leave the process as digests
const typed = await typesCard.run();
const shown = JSON.stringify(traceView(typed));

assert.equal(typed.checkpoints.entered.read(card)?.state, "ENTERED");

assert.ok(!shown.includes("4242"));

assert.ok(!shown.includes("Ada Lovelace"));

assert.match(shown, /hmac:/u);
// [!endregion full]

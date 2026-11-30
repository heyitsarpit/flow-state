// Streams and a shared connection

// Prose: TBD

import assert from "node:assert/strict";
import { Context, Effect, Layer, Schema, Stream } from "effect";
import { actorRef, app, definition, Feed, Flow, machine, runtimeSetup, stream } from "flow-state";
import { Fake, Story } from "flow-state/testing";

// Prose: TBD

// Example: one socket that serves every symbol
export const Quote = Schema.Struct({ symbol: Schema.String, cents: Schema.Number });

export class MarketDown extends Schema.TaggedError<MarketDown>()("MarketDown", {
  why: Schema.String,
}) {}

export class Market extends Context.Service<
  Market,
  Feed.MultiplexHub<{ readonly symbol: string }, typeof Quote.Type, MarketDown>
>()("Docs/Market") {}

export const MarketLive = (url: string) =>
  Layer.effect(
    Market,
    Feed.multiplex({
      key: Schema.Struct({ symbol: Schema.String }),
      linger: 0,
      connect: ({ activeKeys, add, remove, emit, signal }) =>
        Effect.gen(function* () {
          const socket = yield* Effect.acquireRelease(
            Effect.sync(() => new WebSocket(url)),
            (open) => Effect.sync(() => open.close(1000)),
          );

          socket.onopen = () => {
            for (const key of activeKeys()) socket.send(`sub ${key.symbol}`);

            emit.live({ proof: "connected" });
          };

          socket.onmessage = (message) => {
            const [symbol = "", cents = "0"] = String(message.data).split(" ");

            emit.to({ symbol }, { symbol, cents: Number(cents) });
          };

          socket.onclose = () => {
            if (!signal.aborted) emit.fail(new MarketDown({ why: "closed" }));
          };

          add((key) => socket.send(`sub ${key.symbol}`));
          remove((key) => socket.send(`unsub ${key.symbol}`));
        }),
    }),
  );

// Prose: TBD

// Example: declare a stream of the latest price
export const price = stream({
  id: "Docs/price",
  input: { symbol: Schema.String },
  output: Quote,
  key: ["symbol"],
  services: [Market],
  delivers: "latest",
  subscribe: (input) =>
    Stream.service(Market).pipe(
      Stream.flatMap((market) => market.stream({ symbol: input.symbol })),
    ),
});

// Prose: TBD

// Example: subscribe to it while a state is active
export const Ticker = definition({
  id: "Docs/Ticker",
  states: ["OFFLINE", "WATCHING"],
  events: { Watch: {} },
  internalEvents: { Priced: { cents: Schema.Number }, Lost: {} },
  memory: {
    cents: Flow.initial(Schema.Number, 0),
    quotes: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    price: price.outcomes({
      value: E.Priced.from((quote) => ({ cents: quote.cents })),
      failure: {
        MarketDown: E.Lost,
        Closed: E.Lost,
        Silent: E.Lost,
        Flapping: E.Lost,
        Defect: E.Lost,
        Interrupted: E.Lost,
      },
    }),
  }),
});

export const TickerMachine = machine(Ticker, ({ S, O }) => ({
  default: S.OFFLINE,
  on: {
    Priced: {
      updateMemory: ({ memory, event }) => ({ cents: event.cents, quotes: memory.quotes + 1 }),
    },
    Lost: S.OFFLINE,
  },
  states: {
    OFFLINE: { on: { Watch: S.WATCHING } },
    WATCHING: { activities: [O.price.subscribe(() => ({ symbol: "TEA" }))] },
  },
}));

export const ticker = actorRef(TickerMachine, "ticker");

export const tickerSetup = runtimeSetup({
  app: app({ id: "ticker", machines: { ticker: TickerMachine } }),
  services: MarketLive("wss://market.example/ws"),
});

// Prose: TBD

// Example: a Story over a fake stream
export const fakePrice = Fake.stream(price);

export const watches = Story.app(tickerSetup, {
  id: "ticker/watches",
  fixtures: [fakePrice.layer(Market)],
  runRules: [],
})
  .ensure(ticker)
  .send(ticker, Ticker.E.Watch())
  .world(fakePrice.live({ symbol: "TEA" }, { proof: "connected" }))
  .world(fakePrice.emit({ symbol: "TEA" }, { symbol: "TEA", cents: 410 }))
  .checkpoint("first")
  .world(fakePrice.emit({ symbol: "TEA" }, { symbol: "TEA", cents: 415 }))
  .checkpoint("second")
  .world(fakePrice.fail({ symbol: "TEA" }, new MarketDown({ why: "closed" })))
  .checkpoint("lost");

// Example: check what the ticker kept
const watched = await watches.run();

assert.equal(watched.checkpoints.first.read(ticker)?.memory.cents, 410);

assert.equal(watched.checkpoints.second.read(ticker)?.memory.cents, 415);

assert.equal(watched.checkpoints.second.read(ticker)?.memory.quotes, 2);

assert.equal(watched.checkpoints.lost.read(ticker)?.state, "OFFLINE");

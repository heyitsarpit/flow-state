// Streams guide
// [!region full]
import { Context, Effect, Layer, Option, Schema, Stream } from "effect";
import { actorRef, app, definition, Feed, Flow, machine, runtimeSetup, stream } from "flow-state";
import { Fake, Story } from "flow-state/testing";

export const Quote = Schema.Struct({ symbol: Schema.String, cents: Schema.Number });
export const FillItem = Schema.Struct({ seq: Schema.Number, cents: Schema.Number });

export class MarketDown extends Schema.TaggedError<MarketDown>()("MarketDown", {
  why: Schema.String,
}) {}

// [!region market-service]
export class BankMarket extends Context.Service<
  BankMarket,
  Feed.MultiplexHub<{ readonly symbol: string }, typeof Quote.Type, MarketDown>
>()("Guide/BankMarket") {}

export const quoteFeed = stream({
  id: "Guide/quoteFeed",
  input: { symbol: Schema.String },
  output: Quote,
  key: ["symbol"],
  delivers: "latest", // [!code hl]
  services: [BankMarket],
  subscribe: ({ symbol }) =>
    Stream.service(BankMarket).pipe(Stream.flatMap((m) => m.stream({ symbol }))),
});
// [!endregion market-service]

export class FillsMarket extends Context.Service<
  FillsMarket,
  {
    readonly fills: (
      symbol: string,
      from: Option.Option<string | number>,
    ) => Stream.Stream<typeof FillItem.Type, MarketDown>;
    readonly catchUpFills: (input: {
      readonly symbol: string;
      readonly from: Option.Option<string | number>;
      readonly next: Option.Option<string>;
    }) => Effect.Effect<Feed.CatchUpResult<typeof FillItem.Type, number>, MarketDown>;
  }
>()("Guide/FillsMarket") {}

// [!region fill-feed]
export const fillFeed = stream({
  id: "Guide/fillFeed",
  input: { symbol: Schema.String },
  output: FillItem,
  key: ["symbol"],
  delivers: "every",
  position: "seq", // [!code hl]
  reconnect: { schedule: { base: "500 millis", max: "10 seconds" } },
  idleTime: "20 seconds",
  services: [FillsMarket],
  subscribe: ({ symbol }, { from }) =>
    Stream.service(FillsMarket).pipe(
      Stream.flatMap((market) => market.fills(symbol, Option.fromUndefinedOr(from))),
    ),
  catchUp: ({ symbol }, { from, next }) =>
    FillsMarket.use((market) =>
      market.catchUpFills({
        symbol,
        from: Option.fromUndefinedOr(from),
        next: Option.fromUndefinedOr(next),
      }),
    ),
});
// [!endregion fill-feed]

// [!region ticker-def]
export const Ticker = definition({
  id: "Guide/Ticker",
  states: ["CLOSED", "WATCHING"],
  events: { Watch: { symbol: Schema.String }, Refresh: {}, Stop: {} },
  internalEvents: {
    Quoted: { cents: Schema.Number },
    FillArrived: { fill: FillItem },
    FillPage: { fills: Schema.Array(FillItem) },
    Gap: {},
    Lost: {},
  },
  memory: {
    symbol: Flow.initial(Schema.String, "TEA"),
    cents: Flow.initial(Schema.Number, 0),
    fills: Flow.initial(Schema.Array(FillItem), []),
  },
  operations: ({ E }) => ({
    quote: quoteFeed.outcomes({
      value: E.Quoted.from((q) => ({ cents: q.cents })),
      failure: { MarketDown: E.Lost, Closed: E.Lost, Defect: E.Lost, Interrupted: E.Lost },
    }),
    // [!region fill-outcomes]
    fills: fillFeed.outcomes({
      fills: "fills", // verified against memory.fills at compile time // [!code hl]
      value: E.FillArrived.from((fill) => ({ fill })),
      pages: E.FillPage.from((fills) => ({ fills })),
      missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
      failure: {
        MarketDown: E.Lost,
        Closed: E.Lost,
        Silent: E.Lost,
        Flapping: E.Lost,
        Defect: E.Lost,
        Interrupted: E.Lost,
      },
    }),
    // [!endregion fill-outcomes]
  }),
});
// [!endregion ticker-def]

// [!region ticker-machine]
export const TickerMachine = machine(Ticker, ({ S, O }) => ({
  default: S.WATCHING,
  on: {
    Quoted: { updateMemory: ({ event }) => ({ cents: event.cents }) },
    FillArrived: {},
    FillPage: {},
    Gap: {},
    Lost: S.CLOSED,
  },
  states: {
    CLOSED: {
      on: {
        Watch: { target: S.WATCHING, updateMemory: ({ event }) => ({ symbol: event.symbol }) },
      },
    },
    WATCHING: {
      activities: [O.quote.subscribe(({ memory }) => ({ symbol: memory.symbol }))], // [!code hl]
      on: { Refresh: { actions: [O.quote.refetch] }, Stop: S.CLOSED },
    },
  },
}));
// [!endregion ticker-machine]

// [!region multiplex]
export const MarketLive = Layer.effect(
  BankMarket,
  Feed.multiplex({
    key: Schema.Struct({ symbol: Schema.String }),
    linger: 2_000, // keep socket warm 2000 ms after last widget leaves // [!code hl]
    connect: ({ emit }) =>
      Effect.sync(() => {
        emit.live({ proof: "connected" });
      }),
  }),
);
// [!endregion multiplex]

const FillsLive = Layer.succeed(FillsMarket, {
  fills: () => Stream.empty,
  catchUpFills: () => Effect.succeed(Feed.done({ items: [], through: 0, proof: "empty" })),
});

export const tickerActor = actorRef(TickerMachine, "main");

export const tickerSetup = runtimeSetup({
  app: app({ id: "guide/streams", machines: { ticker: TickerMachine } }),
  services: Layer.mergeAll(MarketLive, FillsLive),
});

// [!region fake-stream]
export const fakeFeed = Fake.stream(quoteFeed);
const fakeFills = Fake.stream(fillFeed);

export const watchesTea = Story.app(tickerSetup, {
  id: "guide-streams/tea",
  fixtures: [fakeFeed.layer(BankMarket), fakeFills.layer(FillsMarket)],
  runRules: [],
})
  .ensure(tickerActor)
  .world(fakeFeed.live({ symbol: "TEA" }, { proof: "connected" })) // [!code hl]
  .world(fakeFeed.emit({ symbol: "TEA" }, { symbol: "TEA", cents: 415 })) // [!code hl]
  .checkpoint("quoted")
  .world(fakeFeed.fail({ symbol: "TEA" }, new MarketDown({ why: "closed" })))
  .checkpoint("lost");
// [!endregion fake-stream]
// [!endregion full]

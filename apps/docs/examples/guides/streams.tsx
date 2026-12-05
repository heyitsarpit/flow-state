// Streams guide
// [!region full]
import { Context, Effect, Layer, Option, Schema, Stream } from "effect";
import { actorRef, app, definition, Feed, Flow, machine, runtimeSetup, stream } from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import { Fake, Story } from "flow-state/testing";
import { balanceFeed, BankApi } from "../bank/index.ts";

// [!region watch-def]
export const BalanceWatch = definition({
  id: "Guide/BalanceWatch",
  states: ["WATCHING", "OFFLINE"],
  events: { Retry: {} },
  internalEvents: { BalanceLoaded: { cents: Schema.Number }, Offline: { why: Schema.String } },
  memory: {
    balanceCents: Flow.initial(Schema.Number, 0),
    offlineWhy: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    feed: balanceFeed.outcomes({
      value: E.BalanceLoaded.from((balance) => ({ cents: balance.cents })),
      failure: {
        Closed: E.Offline.from(() => ({ why: "Closed" })),
        Defect: E.Offline.from(() => ({ why: "Defect" })),
        Interrupted: E.Offline.from(() => ({ why: "Interrupted" })),
      },
    }),
  }),
});
// [!endregion watch-def]

// [!region watch-machine]
export const BalanceWatchMachine = machine(BalanceWatch, ({ S, O }) => ({
  default: S.WATCHING,
  on: {
    BalanceLoaded: { updateMemory: ({ event }) => ({ balanceCents: event.cents }) },
    Offline: { target: S.OFFLINE, updateMemory: ({ event }) => ({ offlineWhy: event.why }) },
  },
  states: {
    WATCHING: {
      activities: [O.feed.subscribe(() => ({ account: "main" }))], // [!code hl]
    },
    OFFLINE: { on: { Retry: S.WATCHING } },
  },
}));
// [!endregion watch-machine]

export const watchActor = actorRef(BalanceWatchMachine, "main");

// [!region balance-ticker]
function BalanceTicker() {
  const watch = useActorByRef(watchActor, {});
  const state = useView(watch, (snapshot) => snapshot.state);
  const cents = useView(watch, (snapshot) => snapshot.memory.balanceCents);
  const why = useView(watch, (snapshot) => snapshot.memory.offlineWhy);

  if (state === "OFFLINE") {
    return (
      <div>
        <span>Offline: {why}</span>
        <button onClick={() => watch.send(BalanceWatch.E.Retry())}>Retry</button>
      </div>
    );
  }

  return <span>${(cents / 100).toFixed(2)}</span>;
}
// [!endregion balance-ticker]

export const Quote = Schema.Struct({ symbol: Schema.String, cents: Schema.Number });
export const FillItem = Schema.Struct({ seq: Schema.Number, cents: Schema.Number });

export class MarketDown extends Schema.TaggedError<MarketDown>()("MarketDown", {
  why: Schema.String,
}) {}

// [!region market-service]
export class QuoteMarket extends Context.Service<
  QuoteMarket,
  Feed.MultiplexHub<{ readonly symbol: string }, typeof Quote.Type, MarketDown>
>()("Guide/QuoteMarket") {}

export const quoteFeed = stream({
  id: "Guide/quoteFeed",
  input: { symbol: Schema.String },
  output: Quote,
  key: ["symbol"],
  delivers: "latest", // [!code hl]
  services: [QuoteMarket],
  subscribe: ({ symbol }) =>
    Stream.service(QuoteMarket).pipe(Stream.flatMap((market) => market.stream({ symbol }))),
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
    Lost: { why: Schema.String },
  },
  memory: {
    symbol: Flow.initial(Schema.String, "TEA"),
    cents: Flow.initial(Schema.Number, 0),
    fills: Flow.initial(Schema.Array(FillItem), []),
    lostWhy: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => {
    const lost = (why: string) => E.Lost.from(() => ({ why }));

    return {
      quote: quoteFeed.outcomes({
        value: E.Quoted.from((quote) => ({ cents: quote.cents })),
        failure: {
          MarketDown: E.Lost.from((error) => ({ why: error.why })),
          Closed: lost("Closed"),
          Defect: lost("Defect"),
          Interrupted: lost("Interrupted"),
        },
      }),
      // [!region fill-outcomes]
      fills: fillFeed.outcomes({
        fills: "fills", // verified against memory.fills at compile time // [!code hl]
        value: E.FillArrived.from((fill) => ({ fill })),
        pages: E.FillPage.from((fills) => ({ fills })),
        missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
        failure: {
          MarketDown: E.Lost.from((error) => ({ why: error.why })),
          Closed: lost("Closed"),
          Silent: lost("Silent"),
          Flapping: lost("Flapping"),
          Defect: lost("Defect"),
          Interrupted: lost("Interrupted"),
        },
      }),
      // [!endregion fill-outcomes]
    };
  },
});
// [!endregion ticker-def]

// [!region ticker-machine]
export const TickerMachine = machine(Ticker, ({ S, O }) => ({
  default: S.WATCHING,
  on: {
    Quoted: { updateMemory: ({ event }) => ({ cents: event.cents }) },
    FillArrived: {},
    FillPage: {},
    Gap: { actions: [O.fills.refetch] }, // [!code hl]
    Lost: { target: S.CLOSED, updateMemory: ({ event }) => ({ lostWhy: event.why }) },
  },
  states: {
    CLOSED: {
      on: {
        Watch: { target: S.WATCHING, updateMemory: ({ event }) => ({ symbol: event.symbol }) },
      },
    },
    WATCHING: {
      activities: [
        O.quote.subscribe(({ memory }) => ({ symbol: memory.symbol })), // [!code hl]
        O.fills.subscribe(({ memory }) => ({ symbol: memory.symbol })),
      ],
      on: { Refresh: { actions: [O.quote.refetch] }, Stop: S.CLOSED },
    },
  },
})).rules(() => ({
  invariants: {
    FillsInOrder: ({ memory }) =>
      memory.fills.every((fill, index) => index === 0 || memory.fills[index - 1]!.seq < fill.seq),
    PriceNeverNegative: ({ memory }) => memory.cents >= 0,
  },
}));
// [!endregion ticker-machine]

// [!region ticker-status]
const tickerActor = actorRef(TickerMachine, "main");

function TickerStatus() {
  const ticker = useActorByRef(tickerActor, {});
  const state = useView(ticker, (snapshot) => snapshot.state);
  const cents = useView(ticker, (snapshot) => snapshot.memory.cents);
  const lostWhy = useView(ticker, (snapshot) => snapshot.memory.lostWhy);

  if (state === "CLOSED") {
    return (
      <div>
        <span>Feed lost: {lostWhy}</span>
        <button onClick={() => ticker.send(Ticker.E.Watch({ symbol: "TEA" }))}>Watch again</button>
      </div>
    );
  }

  return <span>${(cents / 100).toFixed(2)}</span>;
}
// [!endregion ticker-status]

// [!region multiplex]
export const MarketLive = Layer.effect(
  QuoteMarket,
  Feed.multiplex({
    key: Schema.Struct({ symbol: Schema.String }),
    linger: 2_000, // keep socket warm 2000 ms after last widget leaves // [!code hl]
    connect: ({ emit }) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const socket = new WebSocket("wss://market.example/quotes");
          socket.onopen = () => emit.live({ proof: "connected" });
          socket.onmessage = (message) => {
            const quote = Schema.decodeUnknownSync(Quote)(JSON.parse(String(message.data)));
            emit.to({ symbol: quote.symbol }, quote);
          };

          socket.onclose = () => emit.fail(new MarketDown({ why: "closed" }));

          return socket;
        }),
        (socket) => Effect.sync(() => socket.close()),
      ),
  }),
);
// [!endregion multiplex]

const DemoBank = Layer.succeed(BankApi, {
  balance: () => Effect.succeed({ cents: 5_000 }),
  deposit: ({ cents }) => Effect.succeed({ cents }),
  feed: () => Stream.concat(Stream.make({ cents: 5_000 }), Stream.never),
});

const QuoteMarketDemo = Layer.succeed(QuoteMarket, { stream: () => Stream.never });

const FillsLive = Layer.succeed(FillsMarket, {
  fills: () => Stream.never,
  catchUpFills: () => Effect.succeed(Feed.done({ items: [], through: 0, proof: "empty" })),
});

export const watchSetup = runtimeSetup({
  app: app({ id: "guide/watch", machines: { watch: BalanceWatchMachine } }),
  services: DemoBank,
});

export const tickerSetup = runtimeSetup({
  app: app({ id: "guide/streams", machines: { ticker: TickerMachine } }),
  services: Layer.mergeAll(QuoteMarketDemo, FillsLive),
});

export const balanceTicker = (
  <FlowProvider setup={watchSetup}>
    <BalanceTicker />
  </FlowProvider>
);

export const tickerStatus = (
  <FlowProvider setup={tickerSetup}>
    <TickerStatus />
  </FlowProvider>
);

// [!region fake-stream]
export const fakeFeed = Fake.stream(quoteFeed);
const fakeFills = Fake.stream(fillFeed);

export const watchesTea = Story.app(tickerSetup, {
  id: "guide-streams/tea",
  fixtures: [fakeFeed.layer(QuoteMarket), fakeFills.layer(FillsMarket)],
  runRules: [],
})
  .ensure(actorRef(TickerMachine, "main"))
  .world(fakeFeed.live({ symbol: "TEA" }, { proof: "connected" })) // [!code hl]
  .world(fakeFeed.emit({ symbol: "TEA" }, { symbol: "TEA", cents: 415 })) // [!code hl]
  .world(fakeFills.live({ symbol: "TEA" }, { head: 4 }))
  .checkpoint("quoted")
  .world(fakeFills.live({ symbol: "TEA" }, { restartAt: 10 }))
  .checkpoint("resynced")
  .world(fakeFeed.fail({ symbol: "TEA" }, new MarketDown({ why: "closed" })))
  .checkpoint("lost");
// [!endregion fake-stream]
// [!endregion full]

import { act } from "react";
import { ProofFailed } from "./parts/proof.ts";

export const interactBalanceTicker = async (container: Element) => {
  await act(async () => {});

  if (!/\$(?:0|50)\.00/u.test(container.textContent)) {
    throw new ProofFailed({ message: `Expected a balance, got "${container.textContent}"` });
  }
};

export const interactTickerStatus = async (container: Element) => {
  await act(async () => {});

  if (!container.textContent.includes("$0.00")) {
    throw new ProofFailed({ message: `Expected "$0.00", got "${container.textContent}"` });
  }
};

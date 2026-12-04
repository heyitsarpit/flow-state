import { Context, Effect, Layer, Schema, Stream } from "effect";
import { actorRef, app, definition, Feed, Flow, machine, runtimeSetup, stream } from "flow-state";

export type SymbolCode = "TEA" | "OAT";

const Quote = Schema.Struct({ symbol: Schema.String, cents: Schema.Number });

class MarketDown extends Schema.TaggedError<MarketDown>()("MarketDown", { why: Schema.String }) {}

class Market extends Context.Service<
  Market,
  Feed.MultiplexHub<{ readonly symbol: string }, typeof Quote.Type, MarketDown>
>()("DocsCard/Market") {}

export const createMarketSetup = (runVersion: number, onChange: () => void) => {
  const hubState = {
    open: false,
    symbols: new Set<string>(),
  };

  const MarketLive = Layer.effect(
    Market,
    Feed.multiplex({
      key: Schema.Struct({ symbol: Schema.String }),
      linger: 0,
      connect: ({ activeKeys, add, remove, emit }) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const keys = activeKeys();
            hubState.open = true;
            hubState.symbols = new Set(keys.map((k) => k.symbol));
            emit.live({ proof: "connected" });

            for (const key of keys) {
              emit.to(key, {
                symbol: key.symbol,
                cents: key.symbol === "TEA" ? 410 : 285,
              });
            }

            add((key) => {
              hubState.symbols.add(key.symbol);
              emit.live({ proof: "connected" }, key);
              emit.to(key, {
                symbol: key.symbol,
                cents: key.symbol === "TEA" ? 410 : 285,
              });
              onChange();
            });

            remove((key) => {
              hubState.symbols.delete(key.symbol);
              onChange();
            });

            onChange();
          }),
          () =>
            Effect.sync(() => {
              hubState.open = false;
              hubState.symbols.clear();
              onChange();
            }),
        ),
    }),
  );

  const price = stream({
    id: `DocsCard/price-${runVersion}`,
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

  const Ticker = definition({
    id: `DocsCard/Ticker-${runVersion}`,
    states: ["OFFLINE", "WATCHING"],
    events: {
      Watch: { symbol: Schema.Literals(["TEA", "OAT"]) },
      Stop: {},
    },
    internalEvents: {
      Priced: { cents: Schema.Number },
      Lost: {},
    },
    memory: {
      symbol: Flow.initial(Schema.Literals(["TEA", "OAT"]), "TEA"),
      cents: Flow.initial(Schema.Number, 410),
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

  const TickerMachine = machine(Ticker, ({ S, O }) => ({
    default: S.OFFLINE,
    on: {
      Priced: { updateMemory: ({ event }) => ({ cents: event.cents }) },
      Lost: S.OFFLINE,
    },
    states: {
      OFFLINE: {
        on: {
          Watch: {
            target: S.WATCHING,
            updateMemory: ({ event }) => ({ symbol: event.symbol }),
          },
        },
      },
      WATCHING: {
        activities: [O.price.subscribe(({ memory }) => ({ symbol: memory.symbol }))],
        on: { Stop: S.OFFLINE },
      },
    },
  }));

  const tickerARef = actorRef(TickerMachine, "tickerA");
  const tickerBRef = actorRef(TickerMachine, "tickerB");
  const tickerCRef = actorRef(TickerMachine, "tickerC");

  const setup = runtimeSetup({
    app: app({ id: `docs-streams-${runVersion}`, machines: { ticker: TickerMachine } }),
    services: MarketLive,
  });

  return {
    Ticker,
    tickerARef,
    tickerBRef,
    tickerCRef,
    setup,
    get open() {
      return hubState.open;
    },
    get activeSymbols() {
      return [...hubState.symbols];
    },
  };
};

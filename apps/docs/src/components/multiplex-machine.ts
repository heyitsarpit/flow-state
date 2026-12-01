import { Context, Effect, Layer, Schema, Stream } from "effect";
import { actorRef, app, definition, Feed, Flow, machine, runtimeSetup, stream } from "flow-state";
import type { CodeLine } from "./diagram-kit";

export type SymbolCode = "TEA" | "OAT";

const Quote = Schema.Struct({ symbol: Schema.String, cents: Schema.Number });

class MarketDown extends Schema.TaggedError<MarketDown>()("MarketDown", { why: Schema.String }) {}

class Market extends Context.Service<
  Market,
  Feed.MultiplexHub<{ readonly symbol: string }, typeof Quote.Type, MarketDown>
>()("DocsDemo/Market") {}

type HubState = {
  open: boolean;
  dropped: boolean;
  connections: number;
  teaCents: number;
  oatCents: number;
  symbols: Set<string>;
  emitTick: (() => void) | undefined;
  dropSocket: (() => void) | undefined;
};

export const createMarketSetup = (onChange: () => void) => {
  const hubState: HubState = {
    open: false,
    dropped: false,
    connections: 0,
    teaCents: 410,
    oatCents: 285,
    symbols: new Set<string>(),
    emitTick: undefined,
    dropSocket: undefined,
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
            hubState.dropped = false;
            hubState.connections += 1;
            hubState.symbols = new Set(keys.map((k) => k.symbol));
            emit.live({ proof: "connected" });

            for (const key of keys) {
              emit.to(key, {
                symbol: key.symbol,
                cents: key.symbol === "TEA" ? hubState.teaCents : hubState.oatCents,
              });
            }

            add((key) => {
              hubState.dropped = false;
              hubState.symbols.add(key.symbol);
              emit.live({ proof: "connected" }, key);
              emit.to(key, {
                symbol: key.symbol,
                cents: key.symbol === "TEA" ? hubState.teaCents : hubState.oatCents,
              });
              onChange();
            });

            remove((key) => {
              hubState.symbols.delete(key.symbol);
              onChange();
            });

            hubState.emitTick = () => {
              hubState.dropped = false;

              if (hubState.symbols.has("TEA")) {
                hubState.teaCents += 5;
                emit.to({ symbol: "TEA" }, { symbol: "TEA", cents: hubState.teaCents });
              }

              if (hubState.symbols.has("OAT")) {
                hubState.oatCents += 3;
                emit.to({ symbol: "OAT" }, { symbol: "OAT", cents: hubState.oatCents });
              }

              onChange();
            };

            hubState.dropSocket = () => {
              hubState.dropped = true;
              emit.fail(new MarketDown({ why: "closed" }));
              onChange();
            };

            onChange();
          }),
          () =>
            Effect.sync(() => {
              hubState.open = false;
              hubState.symbols.clear();
              hubState.emitTick = undefined;
              hubState.dropSocket = undefined;
              onChange();
            }),
        ),
    }),
  );

  const price = stream({
    id: "DocsDemo/price",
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
    id: "DocsDemo/Ticker",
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

  const TickerMachine = machine(Ticker, ({ S, O }) => ({
    default: S.OFFLINE,
    on: {
      Priced: {
        updateMemory: ({ memory, event }) => ({ cents: event.cents, quotes: memory.quotes + 1 }),
      },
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
    app: app({ id: "docs-multiplex-hub", machines: { ticker: TickerMachine } }),
    services: MarketLive,
  });

  const controller = {
    get open() {
      return hubState.open;
    },
    get dropped() {
      return hubState.dropped;
    },
    get activeSymbols() {
      return [...hubState.symbols];
    },
    get connections() {
      return hubState.connections;
    },
    pushTick: () => hubState.emitTick?.(),
    dropSocket: () => hubState.dropSocket?.(),
  };

  return { Ticker, tickerARef, tickerBRef, tickerCRef, setup, controller };
};

export const MULTIPLEX_CODE: ReadonlyArray<CodeLine> = [
  { id: "hub", code: "const MarketLive = Layer.effect(Market, Feed.multiplex({" },
  {
    id: "linger",
    code: "  key: Schema.Struct({ symbol: Schema.String }), linger: 0,",
    tone: "warn",
    note: "closes when 0 subscribers remain",
  },
  {
    id: "connect",
    code: "  connect: ({ activeKeys, add, remove, emit }) => Effect.acquireRelease(...)",
    tone: "ok",
    note: "1 shared connection for all keys",
  },
  {
    id: "sub",
    code: "  WATCHING: { activities: [O.price.subscribe(({ memory }) => ({ symbol: memory.symbol }))] }",
    tone: "mark",
    note: "subscribes only while WATCHING",
  },
  {
    id: "fail",
    code: "  failure: { MarketDown: E.Lost, Closed: E.Lost, ... }",
    tone: "err",
    note: "returns actors to OFFLINE on socket drop",
  },
];

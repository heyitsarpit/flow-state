"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import {
  type CardStatus,
  CodeStrip,
  DiagramBox,
  DiagramCard,
  DiagramLegend,
  EventButton,
  SignalEdge,
  StateTile,
  SvgMarkers,
  useHydrated,
} from "./diagram-kit";
import { createMarketSetup, MULTIPLEX_CODE, type SymbolCode } from "./multiplex-machine";

type WatcherView = {
  readonly id: string;
  readonly symbol: SymbolCode;
  readonly watching: boolean;
  readonly cents: number;
  readonly quotes: number;
  readonly connection: string;
  readonly toggle: () => void;
};

type ShellProps = {
  readonly uid: string;
  readonly socketOpen: boolean;
  readonly socketDropped: boolean;
  readonly activeSymbols: ReadonlyArray<string>;
  readonly connections: number;
  readonly watchers: ReadonlyArray<WatcherView>;
  readonly onEmitTick: () => void;
  readonly onDropSocket: () => void;
};

function MultiplexShell({
  uid,
  socketOpen,
  socketDropped,
  activeSymbols,
  connections,
  watchers,
  onEmitTick,
  onDropSocket,
}: ShellProps) {
  let status: CardStatus = "idle";

  if (socketOpen) status = "running";
  else if (socketDropped) status = "err";

  let activeLines: Array<string> = ["linger"];

  if (socketOpen) activeLines = ["connect", "sub", "linger"];
  else if (socketDropped) activeLines = ["fail", "linger"];

  let summary = "All Ticker actors OFFLINE — hub closed automatically (linger: 0).";

  if (socketOpen) {
    summary = `1 open hub multiplexing [${activeSymbols.join(", ")}] across ${watchers.filter((w) => w.watching).length} Ticker actors.`;
  } else if (socketDropped) {
    summary = "MarketDown → Lost dropped the shared hub — all Ticker actors returned to OFFLINE.";
  }

  return (
    <DiagramCard
      status={status}
      title="Shared WebSocket · Feed.multiplex"
      summary={summary}
      headerRight={
        <>
          <button
            type="button"
            className="fs-btn"
            data-variant="primary"
            disabled={!socketOpen}
            onClick={onEmitTick}
          >
            Emit tick
          </button>
          <button type="button" className="fs-btn" disabled={!socketOpen} onClick={onDropSocket}>
            Drop socket
          </button>
        </>
      }
      controls={
        <div className="fs-kcard-row">
          <span className="fs-control-label">Send event:</span>
          {watchers.map((watcher) => (
            <EventButton
              key={watcher.id}
              label={`${watcher.id}: ${watcher.watching ? "Stop()" : `Watch("${watcher.symbol}")`}`}
              active={watcher.watching}
              onClick={watcher.toggle}
            />
          ))}
        </div>
      }
      code={
        <CodeStrip
          title="Feed.multiplex + TickerMachine"
          lines={MULTIPLEX_CODE}
          activeIds={activeLines}
        />
      }
      caption={
        <>
          <b>Try it:</b> toggle <code>Ticker B (TEA)</code> and <code>Ticker C (OAT)</code> to see
          real <code>Feed.multiplex</code> share one socket across both <code>TEA</code> actors,
          emit live ticks, or close automatically when all three stop watching.
        </>
      }
    >
      <div className="fs-tile-grid" style={{ marginBottom: "0.85rem" }}>
        <StateTile
          kicker="Market Hub (Feed.multiplex)"
          value={socketOpen ? "OPEN" : "CLOSED"}
          tone={socketOpen ? "ok" : "neutral"}
          sub={
            socketOpen
              ? `activeKeys: [${activeSymbols.join(", ")}] · connects: ${connections}`
              : `linger: 0 · connects: ${connections}`
          }
        />
        {watchers.map((watcher) => (
          <StateTile
            key={watcher.id}
            kicker={`${watcher.id} · ${watcher.symbol}`}
            value={watcher.watching ? `$${(watcher.cents / 100).toFixed(2)}` : "OFFLINE"}
            tone={watcher.watching ? "mark" : "neutral"}
            sub={
              watcher.watching
                ? `${watcher.connection} · ${watcher.quotes} quote(s)`
                : "stream unsubscribed"
            }
          />
        ))}
      </div>

      <DiagramLegend />

      <svg
        viewBox="0 0 660 200"
        width="100%"
        role="img"
        aria-label="One shared WebSocket hub fanning out live prices to watching Ticker actors"
      >
        <SvgMarkers uid={uid} />

        <DiagramBox
          x={16}
          y={52}
          width={200}
          height={96}
          kicker="One Shared Socket"
          title={socketOpen ? "WebSocket OPEN" : "WebSocket CLOSED"}
          subtitle={
            socketOpen ? `activeKeys: [${activeSymbols.join(", ")}]` : "linger: 0 (0 subscribers)"
          }
          tone={socketOpen ? "ok" : "neutral"}
          dashed={!socketOpen}
        />

        {watchers.map((watcher, i) => {
          const y = 12 + i * 64;
          const midY = y + 26;

          return (
            <g key={watcher.id}>
              <SignalEdge
                uid={uid}
                d={`M 216 100 C 310 100, 320 ${midY}, 420 ${midY}`}
                active={watcher.watching}
                pulse={watcher.watching}
                tone={watcher.watching ? "mark" : "neutral"}
                label={watcher.watching ? `sub ${watcher.symbol}` : undefined}
                labelX={324}
                labelY={midY - 6}
              />
              <DiagramBox
                x={422}
                y={y}
                width={222}
                height={52}
                kicker={`${watcher.id} · ${watcher.symbol}`}
                title={
                  watcher.watching ? `WATCHING · $${(watcher.cents / 100).toFixed(2)}` : "OFFLINE"
                }
                tone={watcher.watching ? "mark" : "neutral"}
                dashed={!watcher.watching}
              />
            </g>
          );
        })}
      </svg>
    </DiagramCard>
  );
}

function LiveMultiplexHub({
  uid,
  system,
  tick,
}: {
  readonly uid: string;
  readonly system: ReturnType<typeof createMarketSetup>;
  readonly tick: number;
}) {
  const actorA = useActorByRef(system.tickerARef, {});
  const actorB = useActorByRef(system.tickerBRef, {});
  const actorC = useActorByRef(system.tickerCRef, {});

  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;

    startedRef.current = true;
    actorA.send(system.Ticker.E.Watch({ symbol: "TEA" }));
  }, [actorA, system.Ticker.E]);

  const snapA = useView(actorA, (s) => ({
    state: s.state,
    cents: s.memory.cents,
    quotes: s.memory.quotes,
    row: [...s.operations.price.values()][0],
  }));

  const snapB = useView(actorB, (s) => ({
    state: s.state,
    cents: s.memory.cents,
    quotes: s.memory.quotes,
    row: [...s.operations.price.values()][0],
  }));

  const snapC = useView(actorC, (s) => ({
    state: s.state,
    cents: s.memory.cents,
    quotes: s.memory.quotes,
    row: [...s.operations.price.values()][0],
  }));

  void tick;

  const watchers: ReadonlyArray<WatcherView> = [
    {
      id: "Ticker A",
      symbol: "TEA",
      watching: snapA.state === "WATCHING",
      cents: snapA.cents,
      quotes: snapA.quotes,
      connection: snapA.row?.connection ?? "Connecting",
      toggle: () =>
        actorA.send(
          snapA.state === "WATCHING"
            ? system.Ticker.E.Stop()
            : system.Ticker.E.Watch({ symbol: "TEA" }),
        ),
    },
    {
      id: "Ticker B",
      symbol: "TEA",
      watching: snapB.state === "WATCHING",
      cents: snapB.cents,
      quotes: snapB.quotes,
      connection: snapB.row?.connection ?? "Connecting",
      toggle: () =>
        actorB.send(
          snapB.state === "WATCHING"
            ? system.Ticker.E.Stop()
            : system.Ticker.E.Watch({ symbol: "TEA" }),
        ),
    },
    {
      id: "Ticker C",
      symbol: "OAT",
      watching: snapC.state === "WATCHING",
      cents: snapC.cents,
      quotes: snapC.quotes,
      connection: snapC.row?.connection ?? "Connecting",
      toggle: () =>
        actorC.send(
          snapC.state === "WATCHING"
            ? system.Ticker.E.Stop()
            : system.Ticker.E.Watch({ symbol: "OAT" }),
        ),
    },
  ];

  return (
    <MultiplexShell
      uid={uid}
      socketOpen={system.controller.open}
      socketDropped={system.controller.dropped}
      activeSymbols={system.controller.activeSymbols}
      connections={system.controller.connections}
      watchers={watchers}
      onEmitTick={system.controller.pushTick}
      onDropSocket={system.controller.dropSocket}
    />
  );
}

function LiveMultiplexHost({ uid }: { readonly uid: string }) {
  const [tick, setTick] = useState(0);
  const system = useMemo(() => createMarketSetup(() => setTick((n) => n + 1)), []);

  return (
    <FlowProvider setup={system.setup}>
      <LiveMultiplexHub uid={uid} system={system} tick={tick} />
    </FlowProvider>
  );
}

export function MultiplexHubDiagram() {
  const uid = useId().replaceAll(":", "");
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <MultiplexShell
        uid={uid}
        socketOpen
        socketDropped={false}
        activeSymbols={["TEA"]}
        connections={1}
        watchers={[
          {
            id: "Ticker A",
            symbol: "TEA",
            watching: true,
            cents: 410,
            quotes: 0,
            connection: "Live",
            toggle: () => undefined,
          },
          {
            id: "Ticker B",
            symbol: "TEA",
            watching: false,
            cents: 410,
            quotes: 0,
            connection: "Offline",
            toggle: () => undefined,
          },
          {
            id: "Ticker C",
            symbol: "OAT",
            watching: false,
            cents: 285,
            quotes: 0,
            connection: "Offline",
            toggle: () => undefined,
          },
        ]}
        onEmitTick={() => undefined}
        onDropSocket={() => undefined}
      />
    );
  }

  return <LiveMultiplexHost uid={uid} />;
}

"use client";

import { useId, useState } from "react";
import { DiagramBox, DiagramLegend, SignalEdge, SvgMarkers } from "./diagram-kit";

type Watcher = { readonly id: string; readonly symbol: "TEA" | "OAT"; readonly watching: boolean };

const INITIAL: ReadonlyArray<Watcher> = [
  { id: "Ticker A", symbol: "TEA", watching: true },
  { id: "Ticker B", symbol: "TEA", watching: false },
  { id: "Ticker C", symbol: "OAT", watching: false },
];

export function MultiplexHubDiagram() {
  const uid = useId().replaceAll(":", "");
  const [watchers, setWatchers] = useState<ReadonlyArray<Watcher>>(INITIAL);

  const [prices, setPrices] = useState<{ readonly TEA: number; readonly OAT: number }>({
    TEA: 410,
    OAT: 285,
  });

  const toggle = (id: string) => {
    setWatchers((current) =>
      current.map((w) => (w.id === id ? { ...w, watching: !w.watching } : w)),
    );
  };

  const emitTick = () => {
    setPrices((current) => ({ TEA: current.TEA + 5, OAT: current.OAT + 3 }));
  };

  const activeCount = watchers.filter((w) => w.watching).length;
  const activeSymbols = [...new Set(watchers.filter((w) => w.watching).map((w) => w.symbol))];
  const socketOpen = activeCount > 0;

  return (
    <figure className="fs-figure">
      <div className="fs-demo-head">
        <span className="fs-demo-title">Shared WebSocket · Feed.multiplex</span>
        <div className="fs-demo-row">
          <button
            type="button"
            className="fs-btn"
            data-variant="primary"
            disabled={!socketOpen}
            onClick={emitTick}
          >
            Emit market tick
          </button>
        </div>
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
          const price = prices[watcher.symbol];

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
                title={watcher.watching ? `WATCHING · $${(price / 100).toFixed(2)}` : "OFFLINE"}
                tone={watcher.watching ? "mark" : "neutral"}
                dashed={!watcher.watching}
              />
            </g>
          );
        })}
      </svg>

      <div className="fs-machine-events">
        <span className="fs-control-label">Send event:</span>
        {watchers.map((watcher) => (
          <button
            key={watcher.id}
            type="button"
            className="fs-btn"
            data-variant="event"
            onClick={() => toggle(watcher.id)}
          >
            ⚡ {watcher.id}: {watcher.watching ? "Stop()" : "Watch()"}
          </button>
        ))}
      </div>

      <figcaption>
        <b>Try it:</b> toggle <code>Ticker B (TEA)</code> and <code>Ticker C (OAT)</code> to watch{" "}
        <code>Feed.multiplex</code> reuse the same socket for both <code>TEA</code> actors and close
        automatically when all three leave <code>WATCHING</code>.
      </figcaption>
    </figure>
  );
}

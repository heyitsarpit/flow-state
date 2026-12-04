"use client";

import { useMemo, useState } from "react";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import { type CardCodeLine, CardShell, StateBox, useHydrated } from "./diagram-kit";
import { createMarketSetup, type SymbolCode } from "./multiplex-machine";

type WidgetView = {
  readonly id: string;
  readonly symbol: SymbolCode;
  readonly watching: boolean;
  readonly cents: number;
  readonly toggle: () => void;
};

const CODE_LINES: ReadonlyArray<CardCodeLine> = [
  {
    id: "hub",
    code: "Feed.multiplex({ key: Schema.Struct({ symbol: Schema.String }), linger: 0, connect })",
    tone: "ok",
  },
  {
    id: "sub",
    code: "WATCHING: { activities: [O.price.subscribe(({ memory }) => ({ symbol: memory.symbol }))] }",
    tone: "mark",
  },
];

function PipesSvg({
  widgets,
  teaLive,
  oatLive,
}: {
  readonly widgets: ReadonlyArray<WidgetView>;
  readonly teaLive: boolean;
  readonly oatLive: boolean;
}) {
  const w0 = widgets[0]?.watching === true;
  const w1 = widgets[1]?.watching === true;
  const w2 = widgets[2]?.watching === true;

  return (
    <svg
      className="fs-hub-pipes"
      viewBox="0 0 120 156"
      width="100%"
      aria-hidden="true"
      style={{ display: "block", overflow: "visible" }}
    >
      <path
        d="M 0 26 L 46 26 L 46 54 L 120 78"
        fill="none"
        stroke={w0 ? "var(--fs-mark)" : "var(--fs-rule)"}
        strokeWidth={w0 ? 2.5 : 1.2}
      />
      <path
        d="M 0 78 L 46 78 L 46 54"
        fill="none"
        stroke={w1 ? "var(--fs-mark)" : "var(--fs-rule)"}
        strokeWidth={w1 ? 2.5 : 1.2}
      />
      <path
        d="M 0 130 L 64 130 L 120 84"
        fill="none"
        stroke={w2 ? "var(--fs-mark)" : "var(--fs-rule)"}
        strokeWidth={w2 ? 2.5 : 1.2}
      />

      <rect
        x="32"
        y="44"
        width="36"
        height="18"
        fill={teaLive ? "var(--fs-mark-wash)" : "var(--fs-paper)"}
        stroke={teaLive ? "var(--fs-mark)" : "var(--fs-rule)"}
        strokeWidth={teaLive ? 2 : 1}
      />
      <text
        x="50"
        y="56"
        textAnchor="middle"
        style={{
          fontFamily: "var(--fs-mono)",
          fontSize: "10px",
          fontWeight: 700,
          fill: teaLive ? "var(--fs-mark)" : "var(--fs-ink-muted)",
        }}
      >
        TEA
      </text>

      <rect
        x="32"
        y="120"
        width="36"
        height="18"
        fill={oatLive ? "var(--fs-mark-wash)" : "var(--fs-paper)"}
        stroke={oatLive ? "var(--fs-mark)" : "var(--fs-rule)"}
        strokeWidth={oatLive ? 2 : 1}
      />
      <text
        x="50"
        y="132"
        textAnchor="middle"
        style={{
          fontFamily: "var(--fs-mono)",
          fontSize: "10px",
          fontWeight: 700,
          fill: oatLive ? "var(--fs-mark)" : "var(--fs-ink-muted)",
        }}
      >
        OAT
      </text>
    </svg>
  );
}

function StreamsHubStage({
  widgets,
  socketOpen,
  activeSymbols,
}: {
  readonly widgets: ReadonlyArray<WidgetView>;
  readonly socketOpen: boolean;
  readonly activeSymbols: ReadonlyArray<string>;
}) {
  const teaLive = activeSymbols.includes("TEA");
  const oatLive = activeSymbols.includes("OAT");

  return (
    <div className="fs-hub-stage">
      <div style={{ display: "grid", gap: "0.45rem" }}>
        {widgets.map((widget) => (
          <StateBox
            key={widget.id}
            name={`${widget.id} · ${widget.symbol}`}
            active={widget.watching}
            tone={widget.watching ? "mark" : "neutral"}
            mark={widget.watching ? "ok" : undefined}
            meta={widget.watching ? `WATCHING · $${(widget.cents / 100).toFixed(2)}` : "OFFLINE"}
            onClick={widget.toggle}
          />
        ))}
      </div>

      <PipesSvg widgets={widgets} teaLive={teaLive} oatLive={oatLive} />

      <StateBox
        name={socketOpen ? "1 SOCKET" : "SOCKET"}
        active={socketOpen}
        tone={socketOpen ? "ok" : "neutral"}
        dashed={!socketOpen}
        mark={socketOpen ? "ok" : undefined}
        meta={socketOpen ? `keys: ${activeSymbols.join(", ")}` : "CLOSED (linger: 0)"}
      />
    </div>
  );
}

function LiveStreamsHub({
  system,
  tick,
  onReset,
}: {
  readonly system: ReturnType<typeof createMarketSetup>;
  readonly tick: number;
  readonly onReset: () => void;
}) {
  const actorA = useActorByRef(system.tickerARef, {});
  const actorB = useActorByRef(system.tickerBRef, {});
  const actorC = useActorByRef(system.tickerCRef, {});

  const snapA = useView(actorA, (s) => ({ state: s.state, cents: s.memory.cents }));
  const snapB = useView(actorB, (s) => ({ state: s.state, cents: s.memory.cents }));
  const snapC = useView(actorC, (s) => ({ state: s.state, cents: s.memory.cents }));

  void tick;

  const widgets: ReadonlyArray<WidgetView> = [
    {
      id: "Widget A",
      symbol: "TEA",
      watching: snapA.state === "WATCHING",
      cents: snapA.cents,
      toggle: () =>
        actorA.send(
          snapA.state === "WATCHING"
            ? system.Ticker.E.Stop()
            : system.Ticker.E.Watch({ symbol: "TEA" }),
        ),
    },
    {
      id: "Widget B",
      symbol: "TEA",
      watching: snapB.state === "WATCHING",
      cents: snapB.cents,
      toggle: () =>
        actorB.send(
          snapB.state === "WATCHING"
            ? system.Ticker.E.Stop()
            : system.Ticker.E.Watch({ symbol: "TEA" }),
        ),
    },
    {
      id: "Widget C",
      symbol: "OAT",
      watching: snapC.state === "WATCHING",
      cents: snapC.cents,
      toggle: () =>
        actorC.send(
          snapC.state === "WATCHING"
            ? system.Ticker.E.Stop()
            : system.Ticker.E.Watch({ symbol: "OAT" }),
        ),
    },
  ];

  const watchingCount = widgets.filter((w) => w.watching).length;
  const activeSymbols = system.activeSymbols;
  const socketOpen = system.open;

  let caption = "Click any widget to start watching — the first subscriber opens 1 shared socket.";

  if (watchingCount > 0 && activeSymbols.length > 0) {
    caption = `${watchingCount} watching widget(s) share 1 open socket across [${activeSymbols.join(", ")}] pipe(s).`;
  }

  return (
    <CardShell
      label="Three widgets multiplexing per-key pipes over one shared socket"
      hint="Click any widget to toggle WATCHING"
      resetDisabled={
        snapA.state === "OFFLINE" && snapB.state === "OFFLINE" && snapC.state === "OFFLINE"
      }
      onReset={onReset}
      codeLines={CODE_LINES}
      activeCodeIds={socketOpen ? ["hub", "sub"] : ["hub"]}
      caption={caption}
    >
      <StreamsHubStage widgets={widgets} socketOpen={socketOpen} activeSymbols={activeSymbols} />
    </CardShell>
  );
}

function LiveStreamsHost() {
  const [version, setVersion] = useState(0);
  const [tick, setTick] = useState(0);

  const system = useMemo(() => createMarketSetup(version, () => setTick((n) => n + 1)), [version]);

  return (
    <FlowProvider key={version} setup={system.setup}>
      <LiveStreamsHub system={system} tick={tick} onReset={() => setVersion((v) => v + 1)} />
    </FlowProvider>
  );
}

export function StreamsHubCard() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <CardShell
        label="Three widgets multiplexing per-key pipes over one shared socket"
        hint="Click any widget to toggle WATCHING"
        resetDisabled
        onReset={() => undefined}
        codeLines={CODE_LINES}
        activeCodeIds={["hub"]}
        caption="Click any widget to start watching — the first subscriber opens 1 shared socket."
      >
        <StreamsHubStage
          socketOpen={false}
          activeSymbols={[]}
          widgets={[
            {
              id: "Widget A",
              symbol: "TEA",
              watching: false,
              cents: 410,
              toggle: () => undefined,
            },
            {
              id: "Widget B",
              symbol: "TEA",
              watching: false,
              cents: 410,
              toggle: () => undefined,
            },
            {
              id: "Widget C",
              symbol: "OAT",
              watching: false,
              cents: 285,
              toggle: () => undefined,
            },
          ]}
        />
      </CardShell>
    );
  }

  return <LiveStreamsHost />;
}

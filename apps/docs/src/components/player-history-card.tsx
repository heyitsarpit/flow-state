"use client";

import { useMemo, useState } from "react";
import { app, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import { type CardCodeLine, CardShell, StateBox, useHydrated } from "./diagram-kit";
import {
  isPlayerEventAllowed,
  type PlayerEdgeKind,
  type PlayerEventName,
  playerEventObjectOf,
  PlayerMachine,
  playerRef,
} from "./player-machine";

const CODE_LINES: ReadonlyArray<CardCodeLine> = [
  {
    id: "off",
    code: "OFF: { on: { Play: S.ON, Resume: S.ON.history } }",
    tone: "mark",
  },
  {
    id: "on",
    code: "ON: { default: S.ON.PLAYING, on: { Stop: S.OFF } } // Pause / Resume inside ON",
    tone: "ok",
  },
];

const captionFor = (
  state: string,
  historyChild: "PLAYING" | "PAUSED",
  lastEdge: PlayerEdgeKind,
) => {
  if (lastEdge === "resume-history") {
    return `Resume took S.ON.history straight back to ${historyChild} without resetting to PLAYING.`;
  }

  if (lastEdge === "stop") {
    return `Stopped in OFF while ON.history remembers ${historyChild} — click Resume (H) to jump right back.`;
  }

  if (state === "ON.PLAYING") {
    return "Entered ON.PLAYING — click Pause to switch children or Stop to leave ON.";
  }

  if (state === "ON.PAUSED") {
    return "Paused in ON.PAUSED — ON.history now tracks PAUSED if you click Stop.";
  }

  return "Player starts in OFF with ON.history pointing to PLAYING — click any live arrow.";
};

const activeCodeFor = (lastEdge: PlayerEdgeKind) => {
  if (lastEdge === "stop" || lastEdge === "pause" || lastEdge === "resume-inner") return ["on"];

  return ["off"];
};

function PlayerHistoryStage({
  state,
  historyChild,
  canPlay,
  canResumeHistory,
  canStop,
  canPause,
  canResumeInner,
  onSend,
}: {
  readonly state: string;
  readonly historyChild: "PLAYING" | "PAUSED";
  readonly canPlay: boolean;
  readonly canResumeHistory: boolean;
  readonly canStop: boolean;
  readonly canPause: boolean;
  readonly canResumeInner: boolean;
  readonly onSend: (name: PlayerEventName) => void;
}) {
  const isOn = state.startsWith("ON.");

  return (
    <div className="fs-player-stage">
      <StateBox name="OFF" active={state === "OFF"} tone="neutral" />

      <div style={{ display: "grid", gap: "0.4rem", justifyItems: "center" }}>
        <button
          type="button"
          className="fs-arrow-chip"
          disabled={!canPlay}
          onClick={() => onSend("Play")}
        >
          Play →
        </button>
        <button
          type="button"
          className="fs-arrow-chip"
          disabled={!canResumeHistory}
          onClick={() => onSend("Resume")}
        >
          Resume (H) →
        </button>
        <button
          type="button"
          className="fs-arrow-chip"
          disabled={!canStop}
          onClick={() => onSend("Stop")}
        >
          ← Stop
        </button>
      </div>

      <StateBox
        name="ON"
        tone={isOn ? "mark" : "neutral"}
        dashed={!isOn}
        meta={isOn ? "active parent" : "nested parent"}
      >
        <div className="fs-player-inner">
          <StateBox
            name="PLAYING"
            active={state === "ON.PLAYING"}
            tone="mark"
            historyMark={historyChild === "PLAYING"}
          />

          <div style={{ display: "grid", gap: "0.3rem", justifyItems: "center" }}>
            <button
              type="button"
              className="fs-arrow-chip"
              disabled={!canPause}
              onClick={() => onSend("Pause")}
            >
              Pause →
            </button>
            <button
              type="button"
              className="fs-arrow-chip"
              disabled={!canResumeInner}
              onClick={() => onSend("Resume")}
            >
              ← Resume
            </button>
          </div>

          <StateBox
            name="PAUSED"
            active={state === "ON.PAUSED"}
            tone="warn"
            historyMark={historyChild === "PAUSED"}
          />
        </div>
      </StateBox>
    </div>
  );
}

type EdgeOutcome = {
  readonly edge: PlayerEdgeKind;
  readonly child?: "PLAYING" | "PAUSED";
};

const EDGE_MAP = new Map<string, EdgeOutcome>([
  ["OFF:Play", { edge: "play", child: "PLAYING" }],
  ["OFF:Resume", { edge: "resume-history" }],
  ["ON.PLAYING:Pause", { edge: "pause", child: "PAUSED" }],
  ["ON.PAUSED:Resume", { edge: "resume-inner", child: "PLAYING" }],
  ["ON.PLAYING:Stop", { edge: "stop" }],
  ["ON.PAUSED:Stop", { edge: "stop" }],
]);

function LivePlayerHistory({ onReset }: { readonly onReset: () => void }) {
  const actor = useActorByRef(playerRef, {});
  const snapshot = useView(actor, (snap) => snap);
  const [historyChild, setHistoryChild] = useState<"PLAYING" | "PAUSED">("PLAYING");
  const [lastEdge, setLastEdge] = useState<PlayerEdgeKind>("");

  const sendArrow = (name: PlayerEventName) => {
    if (!isPlayerEventAllowed(snapshot, name)) return;

    const match = EDGE_MAP.get(`${snapshot.state}:${name}`);
    actor.send(playerEventObjectOf(name));

    if (match === undefined) return;

    setLastEdge(match.edge);

    if (match.child !== undefined) setHistoryChild(match.child);
  };

  const isOff = snapshot.state === "OFF";

  return (
    <CardShell
      label="Nested player states with shallow history memory"
      hint="Click any live arrow"
      resetDisabled={isOff && lastEdge === ""}
      onReset={onReset}
      codeLines={CODE_LINES}
      activeCodeIds={activeCodeFor(lastEdge)}
      caption={captionFor(snapshot.state, historyChild, lastEdge)}
    >
      <PlayerHistoryStage
        state={snapshot.state}
        historyChild={historyChild}
        canPlay={isOff && isPlayerEventAllowed(snapshot, "Play")}
        canResumeHistory={isOff && isPlayerEventAllowed(snapshot, "Resume")}
        canStop={!isOff && isPlayerEventAllowed(snapshot, "Stop")}
        canPause={snapshot.state === "ON.PLAYING" && isPlayerEventAllowed(snapshot, "Pause")}
        canResumeInner={snapshot.state === "ON.PAUSED" && isPlayerEventAllowed(snapshot, "Resume")}
        onSend={sendArrow}
      />
    </CardShell>
  );
}

function LivePlayerHost() {
  const [version, setVersion] = useState(0);

  const setup = useMemo(
    () =>
      runtimeSetup({
        app: app({ id: `docs-player-card-${version}`, machines: { player: PlayerMachine } }),
      }),
    [version],
  );

  return (
    <FlowProvider key={version} setup={setup}>
      <LivePlayerHistory onReset={() => setVersion((v) => v + 1)} />
    </FlowProvider>
  );
}

export function PlayerHistoryCard() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <CardShell
        label="Nested player states with shallow history memory"
        hint="Click any live arrow"
        resetDisabled
        onReset={() => undefined}
        codeLines={CODE_LINES}
        activeCodeIds={["off"]}
        caption="Player starts in OFF with ON.history pointing to PLAYING — click any live arrow."
      >
        <PlayerHistoryStage
          state="OFF"
          historyChild="PLAYING"
          canPlay={false}
          canResumeHistory={false}
          canStop={false}
          canPause={false}
          canResumeInner={false}
          onSend={() => undefined}
        />
      </CardShell>
    );
  }

  return <LivePlayerHost />;
}

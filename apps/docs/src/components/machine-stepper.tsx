"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { app, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import {
  CodeStrip,
  DiagramCard,
  DiagramLegend,
  EventButton,
  StateTile,
  useHydrated,
} from "./diagram-kit";
import {
  isPlayerEventAllowed,
  PLAYER_CODE,
  PLAYER_DEMO_SCRIPT,
  PLAYER_EVENTS,
  type PlayerEdgeKind,
  playerEdgeFor,
  type PlayerEventName,
  playerEventObjectOf,
  PlayerMachine,
  playerRef,
  playerTransitionOutcome,
} from "./player-machine";

const statusForState = (state: string) => {
  if (state === "ON.PLAYING") return "running" as const;

  if (state === "ON.PAUSED") return "warn" as const;

  return "idle" as const;
};

const toneForState = (state: string) => {
  if (state === "ON.PLAYING") return "mark" as const;

  if (state === "ON.PAUSED") return "warn" as const;

  return "neutral" as const;
};

const summaryForState = (state: string, historyTarget: "ON.PLAYING" | "ON.PAUSED") => {
  if (state === "OFF")
    return `Idle in OFF — S.ON.history remembers ${historyTarget.replace("ON.", "")}.`;

  if (state === "ON.PLAYING") return "Active in ON.PLAYING — Pause() or Stop() from any ON child.";

  return "Paused in ON.PAUSED — Stop() remembers PAUSED in ON.history.";
};

function PlayerSvg({
  uid,
  state,
  historyTarget,
  lastEdge,
}: {
  readonly uid: string;
  readonly state: string;
  readonly historyTarget: "ON.PLAYING" | "ON.PAUSED";
  readonly lastEdge: PlayerEdgeKind;
}) {
  const mutedArrow = `url(#${uid}-muted)`;
  const markArrow = `url(#${uid}-mark)`;
  const historyTargetX = historyTarget === "ON.PLAYING" ? 335 : 535;
  const resumeHistoryLive = lastEdge === "resume-history";
  const historyStroke = resumeHistoryLive ? "var(--fs-mark)" : "var(--fs-rule-strong)";

  return (
    <svg
      viewBox="0 0 660 220"
      width="100%"
      role="img"
      aria-label="Interactive media player state machine with OFF, ON.PLAYING, ON.PAUSED, and ON.history"
    >
      <defs>
        <marker
          id={`${uid}-muted`}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto"
        >
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--fs-rule-strong)" />
        </marker>
        <marker
          id={`${uid}-mark`}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto"
        >
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--fs-mark)" />
        </marker>
      </defs>

      <rect
        x="216"
        y="16"
        width="428"
        height="156"
        fill="var(--fs-paper)"
        fillOpacity="0.55"
        stroke="var(--fs-rule-strong)"
        strokeWidth="1.25"
        strokeDasharray="5 4"
      />
      <text
        x="230"
        y="36"
        style={{ fontFamily: "var(--fs-mono)", fontSize: "11px", fill: "var(--fs-ink-muted)" }}
      >
        ON (nested parent)
      </text>

      <g>
        <rect
          x="230"
          y="128"
          width="28"
          height="26"
          fill={resumeHistoryLive ? "var(--fs-mark-wash)" : "var(--fs-paper)"}
          stroke={historyStroke}
          strokeWidth="1.25"
        />
        <text
          x="244"
          y="145"
          textAnchor="middle"
          style={{
            fontFamily: "var(--fs-mono)",
            fontSize: "11px",
            fontWeight: 700,
            fill: resumeHistoryLive ? "var(--fs-mark)" : "var(--fs-ink-soft)",
          }}
        >
          H
        </text>
        <path
          d={`M 258 141 L ${historyTargetX} 141 L ${historyTargetX} 110`}
          fill="none"
          stroke={historyStroke}
          strokeWidth={resumeHistoryLive ? 1.8 : 1}
          strokeDasharray="3 3"
          markerEnd={resumeHistoryLive ? markArrow : mutedArrow}
        />
      </g>

      <g className="fs-machine-node" data-active={state === "OFF"}>
        <rect x="16" y="60" width="112" height="48" />
        <text x="72" y="89" textAnchor="middle">
          OFF
        </text>
      </g>

      <g className="fs-machine-node" data-active={state === "ON.PLAYING"}>
        <rect x="270" y="60" width="130" height="48" />
        <text x="335" y="89" textAnchor="middle">
          PLAYING
        </text>
      </g>

      <g className="fs-machine-node" data-active={state === "ON.PAUSED"}>
        <rect x="470" y="60" width="130" height="48" />
        <text x="535" y="89" textAnchor="middle">
          PAUSED
        </text>
      </g>

      <g className="fs-machine-edge" data-live={lastEdge === "play"}>
        <path d="M 128 78 L 268 78" markerEnd={lastEdge === "play" ? markArrow : mutedArrow} />
        <text x="172" y="70" textAnchor="middle">
          Play
        </text>
      </g>

      <g className="fs-machine-edge" data-live={resumeHistoryLive}>
        <path
          d="M 128 96 L 176 96 L 176 141 L 228 141"
          markerEnd={resumeHistoryLive ? markArrow : mutedArrow}
        />
        <text x="172" y="158" textAnchor="middle">
          Resume (H)
        </text>
      </g>

      <g className="fs-machine-edge" data-live={lastEdge === "pause"}>
        <path d="M 400 76 L 468 76" markerEnd={lastEdge === "pause" ? markArrow : mutedArrow} />
        <text x="434" y="68" textAnchor="middle">
          Pause
        </text>
      </g>

      <g className="fs-machine-edge" data-live={lastEdge === "resume-inner"}>
        <path
          d="M 470 94 L 402 94"
          markerEnd={lastEdge === "resume-inner" ? markArrow : mutedArrow}
        />
        <text x="434" y="110" textAnchor="middle">
          Resume
        </text>
      </g>

      <g className="fs-machine-edge" data-live={lastEdge === "stop"}>
        <path
          d="M 300 172 L 300 198 L 72 198 L 72 110"
          markerEnd={lastEdge === "stop" ? markArrow : mutedArrow}
        />
        <text x="186" y="191" textAnchor="middle">
          Stop (from any ON child)
        </text>
      </g>
    </svg>
  );
}

type StageProps = {
  readonly uid: string;
  readonly state: string;
  readonly historyTarget: "ON.PLAYING" | "ON.PAUSED";
  readonly lastEdge: PlayerEdgeKind;
  readonly trail: ReadonlyArray<string>;
  readonly note: string;
  readonly walking: boolean;
  readonly canSend: (name: PlayerEventName) => boolean;
  readonly onSend: (name: PlayerEventName) => void;
  readonly onWalk: () => void;
  readonly onReset: () => void;
};

function PlayerDiagramShell({
  uid,
  state,
  historyTarget,
  lastEdge,
  trail,
  note,
  walking,
  canSend,
  onSend,
  onWalk,
  onReset,
}: StageProps) {
  const activeCode = lastEdge === "" ? ["head"] : [lastEdge];

  return (
    <DiagramCard
      status={statusForState(state)}
      title="Nested States & Shallow History · PlayerMachine"
      summary={summaryForState(state, historyTarget)}
      headerRight={
        <>
          <button
            type="button"
            className="fs-btn"
            data-variant="primary"
            disabled={walking}
            onClick={onWalk}
          >
            {walking ? "Walking..." : "▶ Walk history"}
          </button>
          <button
            type="button"
            className="fs-btn"
            disabled={state === "OFF" && trail.length === 0 && !walking}
            onClick={onReset}
          >
            Reset
          </button>
        </>
      }
      controls={
        <div className="fs-kcard-row" aria-label="Send event to Player">
          <span className="fs-control-label">Send event:</span>
          {PLAYER_EVENTS.map((event) => (
            <EventButton
              key={event}
              label={`${event}()`}
              disabled={!canSend(event) || walking}
              onClick={() => onSend(event)}
            />
          ))}
        </div>
      }
      code={<CodeStrip title="PlayerMachine" lines={PLAYER_CODE} activeIds={activeCode} />}
      caption={
        <>
          <b>Try it:</b> click <code>▶ Walk history</code> (or send <code>Play()</code> →{" "}
          <code>Pause()</code> → <code>Stop()</code> → <code>Resume()</code>) to watch real{" "}
          <code>PlayerMachine</code> route through <code>S.ON.history</code> straight back to{" "}
          <code>ON.PAUSED</code>.
        </>
      }
    >
      <div className="fs-tile-grid" style={{ marginBottom: "0.85rem" }}>
        <StateTile
          kicker="snapshot.state"
          value={state}
          tone={toneForState(state)}
          sub={trail.length > 0 ? `trail: ${trail.join(" → ")}` : "initial state"}
        />
        <StateTile
          kicker="S.ON.history target"
          value={historyTarget}
          tone={lastEdge === "resume-history" ? "ok" : "neutral"}
          sub={note}
        />
      </div>

      <DiagramLegend />
      <PlayerSvg uid={uid} state={state} historyTarget={historyTarget} lastEdge={lastEdge} />
    </DiagramCard>
  );
}

function LiveMachineStepper({
  uid,
  autoStartWalk,
  onRestartWalk,
  onResetRuntime,
}: {
  readonly uid: string;
  readonly autoStartWalk: boolean;
  readonly onRestartWalk: () => void;
  readonly onResetRuntime: () => void;
}) {
  const actor = useActorByRef(playerRef, {});
  const snapshot = useView(actor, (snap) => snap);
  const [historyTarget, setHistoryTarget] = useState<"ON.PLAYING" | "ON.PAUSED">("ON.PLAYING");
  const [lastEdge, setLastEdge] = useState<PlayerEdgeKind>("");
  const [trail, setTrail] = useState<ReadonlyArray<string>>([]);

  const [note, setNote] = useState(
    autoStartWalk
      ? "Walking: Play → Pause → Stop → Resume..."
      : "Starts in OFF. Send an event or walk the history script.",
  );

  const [walkIndex, setWalkIndex] = useState(autoStartWalk ? 0 : -1);

  const dispatchEvent = (name: PlayerEventName) => {
    const prevState = snapshot.state;

    if (!isPlayerEventAllowed(snapshot, name)) return;

    const edge = playerEdgeFor(prevState, name);
    actor.send(playerEventObjectOf(name));
    const outcome = playerTransitionOutcome(prevState, name, historyTarget);
    setHistoryTarget(outcome.history);
    setNote(outcome.note);
    setLastEdge(edge);
    setTrail((current) => [...current.slice(-5), name]);
  };

  const dispatchRef = useRef(dispatchEvent);
  dispatchRef.current = dispatchEvent;

  useEffect(() => {
    if (walkIndex < 0 || walkIndex >= PLAYER_DEMO_SCRIPT.length) return;

    const nextEvent = PLAYER_DEMO_SCRIPT[walkIndex];

    if (nextEvent === undefined) return;

    const timer = window.setTimeout(() => {
      dispatchRef.current(nextEvent);
      setWalkIndex(walkIndex + 1 >= PLAYER_DEMO_SCRIPT.length ? -1 : walkIndex + 1);
    }, 850);

    return () => window.clearTimeout(timer);
  }, [walkIndex]);

  return (
    <PlayerDiagramShell
      uid={uid}
      state={snapshot.state}
      historyTarget={historyTarget}
      lastEdge={lastEdge}
      trail={trail}
      note={note}
      walking={walkIndex >= 0}
      canSend={(name) => isPlayerEventAllowed(snapshot, name)}
      onSend={dispatchEvent}
      onWalk={() => {
        if (snapshot.state !== "OFF") {
          onRestartWalk();

          return;
        }

        setLastEdge("");
        setTrail([]);
        setNote("Walking: Play → Pause → Stop → Resume...");
        setWalkIndex(0);
      }}
      onReset={() => {
        setWalkIndex(-1);
        onResetRuntime();
      }}
    />
  );
}

function LiveMachineHost({ uid }: { readonly uid: string }) {
  const [runState, setRunState] = useState({ version: 0, autoWalk: false });

  const setup = useMemo(
    () =>
      runtimeSetup({
        app: app({ id: `docs-player-${runState.version}`, machines: { player: PlayerMachine } }),
      }),
    [runState.version],
  );

  return (
    <FlowProvider key={runState.version} setup={setup}>
      <LiveMachineStepper
        uid={uid}
        autoStartWalk={runState.autoWalk}
        onRestartWalk={() => setRunState((s) => ({ version: s.version + 1, autoWalk: true }))}
        onResetRuntime={() => setRunState((s) => ({ version: s.version + 1, autoWalk: false }))}
      />
    </FlowProvider>
  );
}

export function MachineStepper() {
  const uid = useId().replaceAll(":", "");
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <PlayerDiagramShell
        uid={uid}
        state="OFF"
        historyTarget="ON.PLAYING"
        lastEdge=""
        trail={[]}
        note="Starts in OFF. Send an event or walk the history script."
        walking={false}
        canSend={(name) => name === "Play" || name === "Resume"}
        onSend={() => undefined}
        onWalk={() => undefined}
        onReset={() => undefined}
      />
    );
  }

  return <LiveMachineHost uid={uid} />;
}

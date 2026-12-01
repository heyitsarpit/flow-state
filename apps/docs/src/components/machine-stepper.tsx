"use client";

import { useEffect, useId, useState } from "react";
import { DiagramLegend } from "./diagram-kit";

type PlayerState = "OFF" | "ON.PLAYING" | "ON.PAUSED";

type HistoryState = "ON.PLAYING" | "ON.PAUSED";

type EventName = "Play" | "Pause" | "Resume" | "Stop";

const step = (state: PlayerState, history: HistoryState, event: EventName) => {
  if (event === "Stop" && state !== "OFF") {
    return {
      ok: true,
      next: "OFF",
      history,
      edge: "stop",
      note: `Stop → OFF (ON.history remembers ${history.replace("ON.", "")})`,
    } as const;
  }

  if (state === "OFF" && event === "Play") {
    return {
      ok: true,
      next: "ON.PLAYING",
      history: "ON.PLAYING",
      edge: "play",
      note: "Play → ON.PLAYING (default child of ON)",
    } as const;
  }

  if (state === "OFF" && event === "Resume") {
    return {
      ok: true,
      next: history,
      history,
      edge: "resume-history",
      note: `Resume → S.ON.history → ${history}`,
    } as const;
  }

  if (state === "ON.PLAYING" && event === "Pause") {
    return {
      ok: true,
      next: "ON.PAUSED",
      history: "ON.PAUSED",
      edge: "pause",
      note: "Pause → ON.PAUSED",
    } as const;
  }

  if (state === "ON.PAUSED" && event === "Resume") {
    return {
      ok: true,
      next: "ON.PLAYING",
      history: "ON.PLAYING",
      edge: "resume-inner",
      note: "Resume → ON.PLAYING",
    } as const;
  }

  return { ok: false } as const;
};

const EVENTS: ReadonlyArray<EventName> = ["Play", "Pause", "Resume", "Stop"];
const DEMO_SCRIPT: ReadonlyArray<EventName> = ["Play", "Pause", "Stop", "Resume"];

export function MachineStepper() {
  const uid = useId().replaceAll(":", "");
  const [state, setState] = useState<PlayerState>("OFF");
  const [history, setHistory] = useState<HistoryState>("ON.PLAYING");
  const [lastEdge, setLastEdge] = useState<string>("");
  const [trail, setTrail] = useState<ReadonlyArray<string>>([]);

  const [log, setLog] = useState<string>(
    "Starts in OFF. Send an event or run the history walkthrough.",
  );

  const [walkIndex, setWalkIndex] = useState<number>(-1);

  const send = (event: EventName) => {
    const result = step(state, history, event);

    if (!result.ok) return;

    setState(result.next);
    setHistory(result.history);
    setLastEdge(result.edge);
    setTrail((current) => [...current.slice(-5), event]);
    setLog(result.note);
  };

  const reset = () => {
    setWalkIndex(-1);
    setState("OFF");
    setHistory("ON.PLAYING");
    setLastEdge("");
    setTrail([]);
    setLog("Reset to OFF. Send an event or run the history walkthrough.");
  };

  const startWalk = () => {
    setState("OFF");
    setHistory("ON.PLAYING");
    setLastEdge("");
    setTrail([]);
    setLog("Walking: Play → Pause → Stop → Resume...");
    setWalkIndex(0);
  };

  useEffect(() => {
    if (walkIndex < 0 || walkIndex >= DEMO_SCRIPT.length) return;

    const timer = window.setTimeout(() => {
      const nextEvent = DEMO_SCRIPT[walkIndex];
      const result = step(state, history, nextEvent);

      if (result.ok) {
        setState(result.next);
        setHistory(result.history);
        setLastEdge(result.edge);
        setTrail((current) => [...current.slice(-5), nextEvent]);
        setLog(result.note);
      }

      setWalkIndex(walkIndex + 1 >= DEMO_SCRIPT.length ? -1 : walkIndex + 1);
    }, 850);

    return () => window.clearTimeout(timer);
  }, [walkIndex, state, history]);

  const mutedArrow = `url(#${uid}-muted)`;
  const markArrow = `url(#${uid}-mark)`;
  const historyTargetX = history === "ON.PLAYING" ? 335 : 535;

  return (
    <figure className="fs-figure">
      <div className="fs-demo-head">
        <span className="fs-demo-title">Interactive State Machine · Player</span>
        <div className="fs-demo-row">
          <button
            type="button"
            className="fs-btn"
            data-variant="primary"
            disabled={walkIndex >= 0}
            onClick={startWalk}
          >
            {walkIndex >= 0 ? "Walking..." : "▶ Walk history demo"}
          </button>
          <button type="button" className="fs-btn" onClick={reset}>
            Reset
          </button>
        </div>
      </div>

      <DiagramLegend />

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
          fillOpacity="0.45"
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

        {/* Explicit (H) History node inside ON */}
        <g>
          <rect
            x="230"
            y="128"
            width="28"
            height="26"
            fill={lastEdge === "resume-history" ? "var(--fs-mark-wash)" : "var(--fs-paper)"}
            stroke={lastEdge === "resume-history" ? "var(--fs-mark)" : "var(--fs-rule-strong)"}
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
              fill: lastEdge === "resume-history" ? "var(--fs-mark)" : "var(--fs-ink-soft)",
            }}
          >
            H
          </text>
          <path
            d={`M 258 141 L ${historyTargetX} 141 L ${historyTargetX} 110`}
            fill="none"
            stroke={lastEdge === "resume-history" ? "var(--fs-mark)" : "var(--fs-rule-strong)"}
            strokeWidth={lastEdge === "resume-history" ? 1.8 : 1}
            strokeDasharray="3 3"
            markerEnd={lastEdge === "resume-history" ? markArrow : mutedArrow}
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

        <g className="fs-machine-edge" data-live={lastEdge === "resume-history"}>
          <path
            d="M 128 96 L 176 96 L 176 141 L 228 141"
            markerEnd={lastEdge === "resume-history" ? markArrow : mutedArrow}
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

      <div className="fs-machine-events" aria-label="Send event to Player">
        <span className="fs-control-label">Send event:</span>
        {EVENTS.map((event) => {
          const allowed = step(state, history, event).ok;

          return (
            <button
              key={event}
              type="button"
              className="fs-btn"
              data-variant="event"
              disabled={!allowed || walkIndex >= 0}
              onClick={() => send(event)}
            >
              ⚡ {event}()
            </button>
          );
        })}
      </div>

      <div className="fs-machine-log">
        <div className="fs-demo-row" style={{ justifyContent: "space-between" }}>
          <span>
            snapshot.state:{" "}
            <span className="fs-badge" data-tone="mark">
              {state}
            </span>{" "}
            ON.history: <span className="fs-badge">{history}</span>
          </span>
          {trail.length > 0 && (
            <span style={{ color: "var(--fs-ink-muted)" }}>{trail.join(" → ")}</span>
          )}
        </div>
        <div style={{ marginTop: "0.35rem" }}>{log}</div>
      </div>

      <figcaption>
        <b>Try it:</b> click <code>▶ Walk history demo</code> (or click <code>Play()</code> →{" "}
        <code>Pause()</code> → <code>Stop()</code> → <code>Resume()</code>) to watch{" "}
        <code>S.ON.history</code> route through <code>(H)</code> straight back to{" "}
        <code>ON.PAUSED</code>.
      </figcaption>
    </figure>
  );
}

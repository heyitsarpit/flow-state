"use client";

import { useState } from "react";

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
      note: `Stop → OFF (remembers ${history})`,
    } as const;
  }

  if (state === "OFF" && event === "Play") {
    return {
      ok: true,
      next: "ON.PLAYING",
      history: "ON.PLAYING",
      edge: "play",
      note: "Play → ON.PLAYING",
    } as const;
  }

  if (state === "OFF" && event === "Resume") {
    return {
      ok: true,
      next: history,
      history,
      edge: "resume-history",
      note: `Resume → S.ON.history (${history})`,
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

export function MachineStepper() {
  const [state, setState] = useState<PlayerState>("OFF");
  const [history, setHistory] = useState<HistoryState>("ON.PLAYING");
  const [lastEdge, setLastEdge] = useState<string>("");
  const [log, setLog] = useState<string>("Starts in OFF. Click Play, Pause, Stop, then Resume.");

  const send = (event: EventName) => {
    const result = step(state, history, event);

    if (!result.ok) return;

    setState(result.next);
    setHistory(result.history);
    setLastEdge(result.edge);
    setLog(result.note);
  };

  return (
    <figure className="fs-figure">
      <svg
        viewBox="0 0 640 190"
        width="100%"
        role="img"
        aria-label="Interactive media player state machine with OFF, ON.PLAYING, and ON.PAUSED"
      >
        <rect
          x="210"
          y="14"
          width="414"
          height="148"
          rx="10"
          fill="none"
          stroke="var(--fs-rule-strong)"
          strokeDasharray="4 4"
        />
        <text
          x="226"
          y="36"
          style={{ fontFamily: "var(--fs-mono)", fontSize: "11px", fill: "var(--fs-ink-faint)" }}
        >
          ON (history: {history.replace("ON.", "")})
        </text>

        <g className="fs-machine-node" data-active={state === "OFF"}>
          <rect x="16" y="66" width="120" height="48" rx="8" />
          <text x="76" y="95" textAnchor="middle">
            OFF
          </text>
        </g>

        <g className="fs-machine-node" data-active={state === "ON.PLAYING"}>
          <rect x="234" y="66" width="150" height="48" rx="8" />
          <text x="309" y="95" textAnchor="middle">
            PLAYING
          </text>
        </g>

        <g className="fs-machine-node" data-active={state === "ON.PAUSED"}>
          <rect x="454" y="66" width="150" height="48" rx="8" />
          <text x="529" y="95" textAnchor="middle">
            PAUSED
          </text>
        </g>

        <g className="fs-machine-edge" data-live={lastEdge === "play"}>
          <path d="M 136 82 L 234 82" />
          <text x="185" y="75" textAnchor="middle">
            Play
          </text>
        </g>

        <g className="fs-machine-edge" data-live={lastEdge === "resume-history"}>
          <path d="M 136 102 C 175 102, 175 142, 234 142" />
          <text x="176" y="135" textAnchor="middle">
            Resume (history)
          </text>
        </g>

        <g className="fs-machine-edge" data-live={lastEdge === "pause"}>
          <path d="M 384 82 L 454 82" />
          <text x="419" y="75" textAnchor="middle">
            Pause
          </text>
        </g>

        <g className="fs-machine-edge" data-live={lastEdge === "resume-inner"}>
          <path d="M 454 102 L 384 102" />
          <text x="419" y="118" textAnchor="middle">
            Resume
          </text>
        </g>

        <g className="fs-machine-edge" data-live={lastEdge === "stop"}>
          <path d="M 210 174 L 76 174 L 76 114" />
          <text x="142" y="169" textAnchor="middle">
            Stop (from any ON)
          </text>
        </g>
      </svg>

      <div className="fs-machine-events" aria-label="Send event to Player">
        {EVENTS.map((event) => {
          const allowed = step(state, history, event).ok;

          return (
            <button key={event} type="button" disabled={!allowed} onClick={() => send(event)}>
              {event}()
            </button>
          );
        })}
      </div>
      <div className="fs-machine-log">
        state: <strong>{state}</strong> — {log}
      </div>
      <figcaption>
        <b>Try it:</b> click <code>Play()</code>, then <code>Pause()</code>, then{" "}
        <code>Stop()</code>, then <code>Resume()</code> to watch <code>S.ON.history</code> return
        straight to <code>ON.PAUSED</code>.
      </figcaption>
    </figure>
  );
}

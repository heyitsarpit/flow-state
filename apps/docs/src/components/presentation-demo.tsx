"use client";

import { useEffect, useState } from "react";

const SCENES = [
  {
    at: "start",
    storyLine: 0,
    state: "READY",
    serverBalance: "$0.00",
    buttonLabel: "Deposit $5",
    buttonDisabled: false,
    spotlight: "button" as const,
    caption: "User starts on the deposit screen before sending.",
  },
  {
    at: "waiting",
    storyLine: 2,
    state: "SENDING",
    serverBalance: "$0.00",
    buttonLabel: "Sending...",
    buttonDisabled: true,
    spotlight: "button" as const,
    caption: "Story sends Deposit({ cents: 500 }); BankServer holds the response.",
  },
  {
    at: "unsure",
    storyLine: 3,
    state: "CHECKING",
    serverBalance: "$5.00",
    buttonLabel: "Deposit $5",
    buttonDisabled: true,
    spotlight: "status" as const,
    caption:
      "Connection drops after the bank accepts — handle.declare highlights the CHECKING badge.",
  },
] as const;

const STORY_LINES = [
  ".ensure(depositActor)",
  '.world(BankServer.deposit.drop({ at: "response" }))',
  ".send(depositActor, Deposit.E.Send({ cents: 500 }))",
  '.checkpoint("unsure")',
] as const;

export function PresentationDemo() {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const scene = SCENES[index] ?? SCENES[0];

  useEffect(() => {
    if (!playing) return;

    const timer = window.setTimeout(() => {
      setIndex((current) => {
        if (current + 1 >= SCENES.length) {
          setPlaying(false);

          return current;
        }

        return current + 1;
      });
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [playing, index]);

  const togglePlay = () => {
    if (!playing && index >= SCENES.length - 1) setIndex(0);
    setPlaying((current) => !current);
  };

  return (
    <figure className="fs-figure">
      <div className="fs-demo-head">
        <span className="fs-demo-title">Live Presentation Stage · depositTour</span>
        <div className="fs-demo-row">
          <button type="button" className="fs-btn" data-variant="primary" onClick={togglePlay}>
            {playing ? "❚❚ Pause" : "▶ Play scenes"}
          </button>
          <button
            type="button"
            className="fs-btn"
            disabled={index === 0}
            onClick={() => {
              setPlaying(false);
              setIndex((current) => Math.max(0, current - 1));
            }}
          >
            ← Prev
          </button>
          <button
            type="button"
            className="fs-btn"
            disabled={index === SCENES.length - 1}
            onClick={() => {
              setPlaying(false);
              setIndex((current) => Math.min(SCENES.length - 1, current + 1));
            }}
          >
            Next →
          </button>
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
          gap: "0.85rem",
        }}
      >
        {/* Pane 1: Story Script */}
        <div
          style={{
            border: "1px solid var(--fs-rule)",
            background: "var(--fs-paper)",
            padding: "0.75rem",
          }}
        >
          <div className="fs-demo-title" style={{ marginBottom: "0.5rem" }}>
            1. Inert Story
          </div>
          <div
            style={{
              fontFamily: "var(--fs-mono)",
              fontSize: "0.72rem",
              lineHeight: 1.65,
              overflowWrap: "anywhere",
            }}
          >
            {STORY_LINES.map((line, i) => (
              <div
                key={line}
                style={{
                  padding: "0.1rem 0.35rem",
                  borderLeft:
                    i === scene.storyLine ? "2px solid var(--fs-mark)" : "2px solid transparent",
                  background: i === scene.storyLine ? "var(--fs-mark-wash)" : "transparent",
                  color: i === scene.storyLine ? "var(--fs-ink)" : "var(--fs-ink-muted)",
                }}
              >
                {line}
              </div>
            ))}
          </div>
        </div>

        {/* Pane 2: Real React UI with handle spotlight */}
        <div
          style={{
            border: "1px solid var(--fs-rule)",
            background: "var(--fs-paper)",
            padding: "0.75rem",
          }}
        >
          <div className="fs-demo-title" style={{ marginBottom: "0.5rem" }}>
            2. React UI + handle
          </div>
          <div style={{ display: "grid", gap: "0.65rem", justifyItems: "start" }}>
            <button
              type="button"
              className={`fs-btn${scene.spotlight === "button" ? " fs-spotlight" : ""}`}
              data-variant="primary"
              disabled={scene.buttonDisabled}
              style={{ pointerEvents: "none" }}
            >
              {scene.buttonLabel}
            </button>
            <span
              className={`fs-badge${scene.spotlight === "status" ? " fs-spotlight" : ""}`}
              data-tone={scene.state === "CHECKING" ? "warn" : "mark"}
            >
              {scene.state === "CHECKING" ? "Checking bank status..." : `Status: ${scene.state}`}
            </span>
          </div>
        </div>

        {/* Pane 3: Synced Actor + Server Truth */}
        <div
          style={{
            border: "1px solid var(--fs-rule)",
            background: "var(--fs-paper)",
            padding: "0.75rem",
          }}
        >
          <div className="fs-demo-title" style={{ marginBottom: "0.5rem" }}>
            3. Synced Truth
          </div>
          <div
            style={{
              display: "grid",
              gap: "0.4rem",
              fontFamily: "var(--fs-mono)",
              fontSize: "0.75rem",
            }}
          >
            <div>
              actor.state:{" "}
              <span className="fs-badge" data-tone={scene.state === "CHECKING" ? "warn" : "mark"}>
                {scene.state}
              </span>
            </div>
            <div>
              BankServer.truth:{" "}
              <span
                className="fs-badge"
                data-tone={scene.serverBalance === "$5.00" ? "ok" : undefined}
              >
                {scene.serverBalance}
              </span>
            </div>
            <div style={{ color: "var(--fs-ink-muted)" }}>checkpoint: {scene.at}</div>
          </div>
        </div>
      </div>

      <div className="fs-machine-log">
        <strong>
          Scene {index + 1}/{SCENES.length}:
        </strong>{" "}
        {scene.caption}
      </div>

      <figcaption>
        <b>Interactive preview:</b> click <code>▶ Play scenes</code> to watch the inert Story drive
        the React UI, move the <code>handle</code> spotlight, and keep fake server truth in
        lockstep.
      </figcaption>
    </figure>
  );
}

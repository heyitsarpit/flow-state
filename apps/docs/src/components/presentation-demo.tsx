"use client";

import { useState } from "react";

const SCENES = [
  {
    at: "start",
    state: "READY",
    serverBalance: "$0.00",
    target: "Deposit $5",
    caption: "User starts on the deposit screen before sending.",
  },
  {
    at: "waiting",
    state: "SENDING",
    serverBalance: "$0.00",
    target: "Deposit $5 (disabled)",
    caption: "Story sends Deposit({ cents: 500 }); BankServer holds the response.",
  },
  {
    at: "unsure",
    state: "CHECKING",
    serverBalance: "$5.00",
    target: "Checking status...",
    caption: "Connection drops after the bank accepts — UI moves to CHECKING honestly.",
  },
] as const;

export function PresentationDemo() {
  const [index, setIndex] = useState(0);
  const scene = SCENES[index] ?? SCENES[0];

  return (
    <figure className="fs-figure">
      <div className="fs-machine-events" style={{ marginTop: 0 }}>
        <button
          type="button"
          disabled={index === 0}
          onClick={() => setIndex((current) => Math.max(0, current - 1))}
        >
          ← Previous scene
        </button>
        <button
          type="button"
          disabled={index === SCENES.length - 1}
          onClick={() => setIndex((current) => Math.min(SCENES.length - 1, current + 1))}
        >
          Next scene →
        </button>
        <span style={{ marginLeft: "auto", color: "var(--fs-ink-faint)" }}>
          scene {index + 1} / {SCENES.length} (checkpoint: <code>{scene.at}</code>)
        </span>
      </div>

      <div className="fs-machine-log">
        <div>
          UI control highlighted by <code>handle</code>: <strong>{scene.target}</strong>
        </div>
        <div>
          actor state: <strong>{scene.state}</strong> | fake server truth:{" "}
          <strong>{scene.serverBalance}</strong>
        </div>
        <div style={{ marginTop: "0.4rem", color: "var(--fs-ink)" }}>{scene.caption}</div>
      </div>

      <figcaption>
        <b>Interactive preview:</b> stepping through a <code>definePresentation</code> script moves
        the live UI and fake server truth in lockstep — powered by the exact same Story you run in
        CI.
      </figcaption>
    </figure>
  );
}

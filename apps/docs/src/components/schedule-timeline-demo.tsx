"use client";

import { useState } from "react";

type Mode = "debounce" | "cooldown";

export function ScheduleTimelineDemo() {
  const [mode, setMode] = useState<Mode>("debounce");
  const [nowMs, setNowMs] = useState(0);
  const [armAt, setArmAt] = useState<number | null>(null);
  const [settled, setSettled] = useState("");
  const [draft, setDraft] = useState("");
  const [log, setLog] = useState("Click Input() to start a 300ms restartOn debounce timer.");

  const windowMs = mode === "debounce" ? 300 : 5000;
  const maxMs = mode === "debounce" ? 1000 : 8000;
  const stepMs = mode === "debounce" ? 150 : 2500;
  const fireAt = armAt === null ? null : armAt + windowMs;
  const active = fireAt !== null && nowMs < fireAt;

  const switchMode = (next: Mode) => {
    setMode(next);
    setNowMs(0);
    setArmAt(null);
    setSettled("");
    setDraft("");
    setLog(
      next === "debounce"
        ? "Click Input() to start a 300ms restartOn debounce timer."
        : "Click Failed() to arm the 5s retry cooldown, then try Retry().",
    );
  };

  const triggerEvent = () => {
    if (mode === "debounce") {
      const nextDraft = `${draft}a`;
      setDraft(nextDraft);
      setArmAt(nowMs);
      setLog(
        `Input("${nextDraft}") at ${nowMs}ms → restartOn resets timer to fire at ${nowMs + 300}ms.`,
      );

      return;
    }

    setArmAt(nowMs);
    setLog(`Failed() at ${nowMs}ms → armOn starts 5000ms cooldown (cooling = true).`);
  };

  const tryRetry = () => {
    if (active) {
      setLog(`Retry() at ${nowMs}ms → refused: deny("CoolingDown") (${fireAt - nowMs}ms left).`);

      return;
    }

    setLog(`Retry() at ${nowMs}ms → guard passed! Transitioning to SENDING.`);
  };

  const advance = () => {
    const nextNow = Math.min(maxMs, nowMs + stepMs);
    setNowMs(nextNow);

    if (fireAt !== null && nowMs < fireAt && nextNow >= fireAt) {
      setArmAt(null);

      if (mode === "debounce") {
        setSettled(draft);
        setLog(`Virtual clock reached ${fireAt}ms → E.Settle fired! value = "${draft}".`);
      } else {
        setLog(`Virtual clock reached ${fireAt}ms → E.Cooled fired! cooling = false.`);
      }

      return;
    }

    setLog(`Advanced virtual clock to ${nextNow}ms.`);
  };

  const pct = (ms: number) => `${Math.min(100, (ms / maxMs) * 100)}%`;

  return (
    <figure className="fs-figure">
      <div className="fs-demo-head">
        <span className="fs-demo-title">Virtual-Clock Schedules & Guards</span>
        <div className="fs-demo-row">
          <button
            type="button"
            className="fs-btn"
            data-active={mode === "debounce"}
            onClick={() => switchMode("debounce")}
          >
            Debounce (restartOn)
          </button>
          <button
            type="button"
            className="fs-btn"
            data-active={mode === "cooldown"}
            onClick={() => switchMode("cooldown")}
          >
            RetryCooldown (armOn)
          </button>
        </div>
      </div>

      {/* Clean Drafting-Sheet Timeline */}
      <div style={{ padding: "0.75rem 0.25rem" }}>
        <div
          style={{
            position: "relative",
            height: "36px",
            border: "1px solid var(--fs-rule)",
            background: "var(--fs-paper)",
          }}
        >
          {armAt !== null && fireAt !== null && (
            <div
              style={{
                position: "absolute",
                top: "4px",
                bottom: "4px",
                left: pct(armAt),
                width: pct(Math.min(windowMs, maxMs - armAt)),
                background: active ? "var(--fs-mark-wash)" : "var(--fs-ok-wash)",
                border: `1px solid ${active ? "var(--fs-mark)" : "var(--fs-ok)"}`,
                transition: "left 180ms ease, width 180ms ease",
              }}
            />
          )}
          <div
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: pct(nowMs),
              width: "2px",
              background: "var(--fs-ink)",
              transition: "left 180ms ease",
            }}
          />
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginTop: "0.35rem",
            fontFamily: "var(--fs-mono)",
            fontSize: "0.72rem",
            color: "var(--fs-ink-muted)",
          }}
        >
          <span>0ms</span>
          <span>clock: {nowMs}ms</span>
          <span>{maxMs}ms</span>
        </div>
      </div>

      <div className="fs-machine-events">
        <span className="fs-control-label">Send event:</span>
        <button type="button" className="fs-btn" data-variant="event" onClick={triggerEvent}>
          ⚡ {mode === "debounce" ? `Input("${draft}a")` : "Failed()"}
        </button>
        {mode === "cooldown" && (
          <button type="button" className="fs-btn" data-variant="event" onClick={tryRetry}>
            ⚡ Retry()
          </button>
        )}
        <button type="button" className="fs-btn" disabled={nowMs >= maxMs} onClick={advance}>
          advance(&quot;{stepMs}ms&quot;)
        </button>
        <button type="button" className="fs-btn" onClick={() => switchMode(mode)}>
          Reset
        </button>
      </div>

      <div className="fs-machine-log">
        <div className="fs-demo-row" style={{ marginBottom: "0.3rem" }}>
          <span className="fs-badge" data-tone={active ? "mark" : "ok"}>
            {active ? `timer armed → ${fireAt}ms` : "timer idle"}
          </span>
          {mode === "debounce" && (
            <span className="fs-badge">
              draft: &quot;{draft}&quot; · value: &quot;{settled}&quot;
            </span>
          )}
        </div>
        <div>{log}</div>
      </div>

      <figcaption>
        <b>Try it:</b> in <code>Debounce</code>, advance 150ms and click <code>Input</code> again to
        watch <code>restartOn</code> slide the 300ms window forward. In <code>RetryCooldown</code>,
        click <code>Failed()</code> then <code>Retry()</code> to see{" "}
        <code>deny(&quot;CoolingDown&quot;)</code> until the clock passes 5000ms.
      </figcaption>
    </figure>
  );
}

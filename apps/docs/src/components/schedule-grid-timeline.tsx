"use client";

import { useNow } from "flow-state/react";
import { maxTimelineOf, type PillRun, type ScheduleMode } from "./schedule-machines";

const pillTone = (status: PillRun["status"]) => {
  if (status === "settled") return "ok" as const;

  if (status === "restarted") return "warn" as const;

  return "mark" as const;
};

const pillLabel = (run: PillRun) => {
  if (run.status === "restarted") return "restarted";

  const duration = Math.round(run.endMs - run.startMs);

  return run.status === "settled" ? `${duration}ms ✓` : `${duration}ms`;
};

function LivePlayhead({ originMs, maxMs }: { readonly originMs: number; readonly maxMs: number }) {
  const now = useNow("40 millis");

  if (now === null) return null;

  const elapsed = Math.max(0, now - originMs);
  const pct = Math.min(100, (elapsed / maxMs) * 100);

  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        left: `${pct}%`,
        width: "2px",
        background: "var(--fs-ink)",
      }}
    />
  );
}

export function ScheduleGridTimeline({
  mode,
  runs,
  originMs,
  isArmed,
}: {
  readonly mode: ScheduleMode;
  readonly runs: ReadonlyArray<PillRun>;
  readonly originMs: number;
  readonly isArmed: boolean;
}) {
  const maxMs = maxTimelineOf(runs, mode);

  return (
    <div style={{ marginTop: "0.75rem" }}>
      <div className="fs-tl-track">
        {runs.map((run) => {
          const left = Math.max(0, Math.min(96, (run.startMs / maxMs) * 100));
          const right = Math.max(left, Math.min(100, (run.endMs / maxMs) * 100));
          const width = Math.min(100 - left, Math.max(4, right - left));

          return (
            <div
              key={run.id}
              className="fs-tl-pill"
              data-tone={pillTone(run.status)}
              style={{
                left: `${left}%`,
                width: `${width}%`,
                borderStyle: run.status === "restarted" ? "dashed" : "solid",
              }}
            >
              {pillLabel(run)}
            </div>
          );
        })}
        {isArmed && <LivePlayhead originMs={originMs} maxMs={maxMs} />}
      </div>
      <div className="fs-tl-ruler">
        <span>0ms</span>
        <span>{Math.round(maxMs / 2)}ms</span>
        <span>{maxMs}ms</span>
      </div>
    </div>
  );
}

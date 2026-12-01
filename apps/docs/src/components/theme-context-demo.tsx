"use client";

import { useId, useState } from "react";
import { DiagramBox, SignalEdge, SvgMarkers } from "./diagram-kit";

type ThemeState = "AUTO" | "LIGHT" | "DARK";

type SystemPref = "light" | "dark";

export function ThemeContextDemo() {
  const uid = useId().replaceAll(":", "");
  const [mode, setMode] = useState<ThemeState>("AUTO");
  const [system, setSystem] = useState<SystemPref>("light");
  const isDark = mode === "DARK" || (mode === "AUTO" && system === "dark");

  return (
    <figure className="fs-figure">
      <div className="fs-demo-head">
        <span className="fs-demo-title">Machine Hierarchy · Flow.context</span>
        <div className="fs-demo-row">
          {(["AUTO", "LIGHT", "DARK"] as const).map((option) => (
            <button
              key={option}
              type="button"
              className="fs-btn"
              data-active={mode === option}
              onClick={() => setMode(option)}
            >
              {option}
            </button>
          ))}
          <button
            type="button"
            className="fs-btn"
            data-active={system === "dark"}
            onClick={() => setSystem((current) => (current === "light" ? "dark" : "light"))}
          >
            OS: {system}
          </button>
        </div>
      </div>

      <svg
        viewBox="0 0 660 194"
        width="100%"
        role="img"
        aria-label="Parent Theme machine propagating mode and derived isDark context to child Deposit machine"
      >
        <SvgMarkers uid={uid} />

        <DiagramBox
          x={170}
          y={10}
          width={320}
          height={64}
          kicker="Parent · ThemeMachine"
          title={`state: ${mode}  |  memory.system: "${system}"`}
          tone="mark"
        />

        <SignalEdge
          uid={uid}
          d="M 260 74 L 260 120"
          active
          pulse
          label={`mode = "${mode}"`}
          labelX={192}
          labelY={102}
        />

        <SignalEdge
          uid={uid}
          d="M 400 74 L 400 120"
          tone={isDark ? "mark" : "ok"}
          active
          pulse
          label={`isDark = ${String(isDark)}`}
          labelX={476}
          labelY={102}
        />

        <DiagramBox
          x={108}
          y={122}
          width={444}
          height={62}
          kicker="Child · DepositMachine (reads context)"
          title={
            isDark ? "Renders dark chalkboard surface" : "Renders light drafting-paper surface"
          }
          subtitle={`select: state === "DARK" || (state === "AUTO" && system === "dark") → ${String(isDark)}`}
          inverted={isDark}
          tone={isDark ? "neutral" : "ok"}
        />
      </svg>

      <figcaption>
        <b>Try it:</b> switch <code>Theme</code> between <code>AUTO</code>, <code>LIGHT</code>, and{" "}
        <code>DARK</code>, then toggle <code>OS</code>. Only in <code>AUTO</code> does the OS
        preference flip <code>context.isDark</code> — with zero duplicated state in the child.
      </figcaption>
    </figure>
  );
}

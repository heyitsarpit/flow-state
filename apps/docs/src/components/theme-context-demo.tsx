"use client";

import { useId, useState } from "react";
import { DiagramBox, DiagramLegend, SignalEdge, SvgMarkers } from "./diagram-kit";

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
          <span className="fs-control-label">Send event to Theme:</span>
          {(["AUTO", "LIGHT", "DARK"] as const).map((option) => (
            <button
              key={option}
              type="button"
              className="fs-btn"
              data-variant="event"
              data-active={mode === option}
              onClick={() => setMode(option)}
            >
              ⚡ Choose(&quot;{option.toLowerCase()}&quot;)
            </button>
          ))}
          <button
            type="button"
            className="fs-btn"
            data-variant="event"
            onClick={() => setSystem((current) => (current === "light" ? "dark" : "light"))}
          >
            ⚡ SystemChanged(&quot;{system === "light" ? "dark" : "light"}&quot;)
          </button>
        </div>
      </div>

      <DiagramLegend />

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

        <g>
          <rect
            x={80}
            y={122}
            width={500}
            height={64}
            fill={isDark ? "#1c2420" : "#f2f3ec"}
            stroke={isDark ? "#e6d88b" : "#2d5bb9"}
            strokeWidth="1.6"
          />
          <text
            x={94}
            y={140}
            style={{
              fontFamily: "var(--fs-mono)",
              fontSize: "9.5px",
              letterSpacing: "0.05em",
              textTransform: "uppercase",
              fill: isDark ? "#a7b5ac" : "#5a665f",
            }}
          >
            Child · DepositMachine (reads context)
          </text>
          <text
            x={94}
            y={161}
            style={{
              fontFamily: "var(--fs-mono)",
              fontSize: "13.5px",
              fontWeight: 700,
              fill: isDark ? "#f0f2ea" : "#222925",
            }}
          >
            {isDark ? "Dark surface active (isDark: true)" : "Light surface active (isDark: false)"}
          </text>
          <text
            x={94}
            y={178}
            style={{
              fontFamily: "var(--fs-mono)",
              fontSize: "10px",
              fill: isDark ? "#a7b5ac" : "#5a665f",
            }}
          >
            select(&#123; state: &quot;{mode}&quot;, system: &quot;{system}&quot; &#125;) →{" "}
            {String(isDark)}
          </text>
        </g>
      </svg>

      <figcaption>
        <b>Try it:</b> switch <code>Theme</code> between <code>AUTO</code>, <code>LIGHT</code>, and{" "}
        <code>DARK</code>, then toggle <code>OS</code>. Only in <code>AUTO</code> does the OS
        preference flip <code>context.isDark</code> — with zero duplicated state in the child.
      </figcaption>
    </figure>
  );
}

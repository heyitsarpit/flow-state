"use client";

export type Tone = "neutral" | "mark" | "ok" | "warn" | "err";

export function DiagramLegend() {
  return (
    <div className="fs-legend" aria-label="Diagram legend">
      <span className="fs-legend-item">
        <span className="fs-swatch-state" /> Active state
      </span>
      <span className="fs-legend-item">
        <span className="fs-swatch-idle" /> State
      </span>
      <span className="fs-legend-item">
        <span className="fs-swatch-event" /> Event (click to send)
      </span>
    </div>
  );
}

const TONE_STROKE: Record<Tone, string> = {
  neutral: "var(--fs-rule-strong)",
  mark: "var(--fs-mark)",
  ok: "var(--fs-ok)",
  warn: "var(--fs-warn)",
  err: "var(--fs-err)",
};

const TONE_FILL: Record<Tone, string> = {
  neutral: "var(--fs-paper)",
  mark: "var(--fs-mark-wash)",
  ok: "var(--fs-ok-wash)",
  warn: "var(--fs-warn-wash)",
  err: "var(--fs-err-wash)",
};

export function SvgMarkers({ uid }: { readonly uid: string }) {
  const tones: ReadonlyArray<Tone> = ["neutral", "mark", "ok", "warn", "err"];

  return (
    <defs>
      {tones.map((tone) => (
        <marker
          key={tone}
          id={`${uid}-${tone}`}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto"
        >
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={TONE_STROKE[tone]} />
        </marker>
      ))}
    </defs>
  );
}

type DiagramBoxProps = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly kicker?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly tone?: Tone;
  readonly inverted?: boolean;
  readonly dashed?: boolean;
};

export function DiagramBox({
  x,
  y,
  width,
  height,
  kicker,
  title,
  subtitle,
  tone = "neutral",
  inverted = false,
  dashed = false,
}: DiagramBoxProps) {
  const fill = inverted ? "var(--fs-ink)" : TONE_FILL[tone];
  const stroke = inverted ? "var(--fs-ink)" : TONE_STROKE[tone];

  const baseTitleColor = tone === "neutral" ? "var(--fs-ink)" : TONE_STROKE[tone];
  const titleColor = inverted ? "var(--fs-paper)" : baseTitleColor;

  const subColor = inverted ? "var(--fs-paper-deep)" : "var(--fs-ink-muted)";

  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        fill={fill}
        stroke={stroke}
        strokeWidth={tone === "neutral" && !inverted ? 1.2 : 1.6}
        strokeDasharray={dashed ? "5 4" : undefined}
      />
      {kicker && (
        <text
          x={x + 12}
          y={y + 18}
          style={{
            fontFamily: "var(--fs-mono)",
            fontSize: "9.5px",
            letterSpacing: "0.05em",
            textTransform: "uppercase",
            fill: subColor,
          }}
        >
          {kicker}
        </text>
      )}
      <text
        x={x + 12}
        y={kicker ? y + 40 : y + height / 2 + 5}
        style={{
          fontFamily: "var(--fs-mono)",
          fontSize: "13.5px",
          fontWeight: 700,
          fill: titleColor,
        }}
      >
        {title}
      </text>
      {subtitle && (
        <text
          x={x + 12}
          y={y + height - 12}
          style={{
            fontFamily: "var(--fs-mono)",
            fontSize: "10px",
            fill: subColor,
          }}
        >
          {subtitle}
        </text>
      )}
    </g>
  );
}

type SignalEdgeProps = {
  readonly uid: string;
  readonly d: string;
  readonly tone?: Tone;
  readonly active?: boolean;
  readonly pulse?: boolean;
  readonly label?: string;
  readonly labelX?: number;
  readonly labelY?: number;
};

export function SignalEdge({
  uid,
  d,
  tone = "neutral",
  active = false,
  pulse = false,
  label,
  labelX,
  labelY,
}: SignalEdgeProps) {
  const effectiveTone = active && tone === "neutral" ? "mark" : tone;
  const stroke = TONE_STROKE[effectiveTone];

  return (
    <g className="fs-machine-edge" data-live={active}>
      <path
        d={d}
        style={{ stroke, strokeWidth: active ? 1.85 : 1.2 }}
        markerEnd={`url(#${uid}-${effectiveTone})`}
      />
      {pulse && (
        <circle r="3.5" fill={stroke}>
          <animateMotion dur="0.95s" repeatCount="indefinite" path={d} />
        </circle>
      )}
      {label && labelX !== undefined && labelY !== undefined && (
        <text
          x={labelX}
          y={labelY}
          textAnchor="middle"
          style={{
            fontFamily: "var(--fs-mono)",
            fontSize: "10.5px",
            fontWeight: active ? 600 : 400,
            fill: active ? stroke : "var(--fs-ink-muted)",
            paintOrder: "stroke",
            stroke: "var(--fs-paper)",
            strokeWidth: "4px",
            strokeLinejoin: "round",
          }}
        >
          {label}
        </text>
      )}
    </g>
  );
}

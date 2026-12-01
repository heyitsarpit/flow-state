"use client";

import { type ReactNode, useSyncExternalStore } from "react";

export type Tone = "neutral" | "mark" | "ok" | "warn" | "err";

export type CardStatus = "idle" | "running" | "done" | "warn" | "err";

export type CodeLine = {
  readonly id: string;
  readonly code: string;
  readonly tone?: Tone | undefined;
  readonly note?: string | undefined;
};

const emptySubscribe = () => () => undefined;

export const useHydrated = () =>
  useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );

const STATUS_GLYPH: Record<CardStatus, string> = {
  idle: "✦",
  running: "■",
  done: "↻",
  warn: "▲",
  err: "✕",
};

const STATUS_LABEL: Record<CardStatus, string> = {
  idle: "Idle",
  running: "Running",
  done: "Settled",
  warn: "Uncertain",
  err: "Refused",
};

type DiagramCardProps = {
  readonly status: CardStatus;
  readonly title: string;
  readonly summary: string;
  readonly headerRight?: ReactNode | undefined;
  readonly controls?: ReactNode | undefined;
  readonly code?: ReactNode | undefined;
  readonly caption?: ReactNode | undefined;
  readonly children: ReactNode;
};

export function DiagramCard({
  status,
  title,
  summary,
  headerRight,
  controls,
  code,
  caption,
  children,
}: DiagramCardProps) {
  return (
    <figure className="fs-kcard">
      <div className="fs-kcard-head">
        <div className="fs-kcard-id">
          <span
            className="fs-kcard-glyph"
            role="img"
            data-status={status}
            aria-label={STATUS_LABEL[status]}
            title={STATUS_LABEL[status]}
          >
            {STATUS_GLYPH[status]}
          </span>
          <div>
            <div className="fs-kcard-title">{title}</div>
            <div className="fs-kcard-summary">{summary}</div>
          </div>
        </div>
        {headerRight !== undefined && <div className="fs-kcard-row">{headerRight}</div>}
      </div>

      {controls !== undefined && <div className="fs-kcard-controls">{controls}</div>}

      <div className="fs-kcard-stage">{children}</div>

      {code}

      {caption !== undefined && <figcaption className="fs-kcard-caption">{caption}</figcaption>}
    </figure>
  );
}

type SegmentedOption<T extends string> = {
  readonly value: T;
  readonly label: string;
};

type ModeSegmentedProps<T extends string> = {
  readonly label: string;
  readonly value: T;
  readonly options: ReadonlyArray<SegmentedOption<T>>;
  readonly onChange: (value: T) => void;
};

export function ModeSegmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: ModeSegmentedProps<T>) {
  return (
    <div className="fs-kcard-row">
      <span className="fs-control-label">{label}</span>
      <div className="fs-segmented" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className="fs-btn"
            data-active={value === option.value ? "true" : undefined}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

type EventButtonProps = {
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean | undefined;
  readonly active?: boolean | undefined;
  readonly title?: string | undefined;
};

export function EventButton({ label, onClick, disabled, active, title }: EventButtonProps) {
  return (
    <button
      type="button"
      className="fs-btn"
      data-variant="event"
      data-active={active === true ? "true" : undefined}
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      ⚡ {label}
    </button>
  );
}

type StateTileProps = {
  readonly kicker: string;
  readonly value: string;
  readonly sub?: string | undefined;
  readonly reason?: string | undefined;
  readonly reasonTone?: "err" | "warn" | "ok" | undefined;
  readonly tone?: Tone | undefined;
};

export function StateTile({
  kicker,
  value,
  sub,
  reason,
  reasonTone = "err",
  tone = "neutral",
}: StateTileProps) {
  return (
    <div className="fs-tile" data-tone={tone}>
      <span className="fs-tile-kicker">{kicker}</span>
      <span className="fs-tile-value">{value}</span>
      {sub !== undefined && <span className="fs-tile-sub">{sub}</span>}
      {reason !== undefined && (
        <span className="fs-reason-bubble" data-tone={reasonTone}>
          {reason}
        </span>
      )}
    </div>
  );
}

type CodeStripProps = {
  readonly title?: string | undefined;
  readonly lines: ReadonlyArray<CodeLine>;
  readonly activeIds: ReadonlyArray<string>;
};

export function CodeStrip({ title = "Machine & Contract", lines, activeIds }: CodeStripProps) {
  const activeSet = new Set(activeIds);

  return (
    <div className="fs-kcode" aria-label={title}>
      <div className="fs-kcode-head">{title}</div>
      {lines.map((line, idx) => {
        const active = activeSet.has(line.id);

        return (
          <div
            key={line.id}
            className="fs-kcode-line"
            data-active={active ? "true" : undefined}
            data-tone={line.tone}
          >
            <span className="fs-kcode-num">{idx + 1}</span>
            <span>{line.code}</span>
            {active && line.note !== undefined && (
              <span className="fs-kcode-note">{line.note}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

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
  readonly kicker?: string | undefined;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly tone?: Tone | undefined;
  readonly inverted?: boolean | undefined;
  readonly dashed?: boolean | undefined;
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
      {kicker !== undefined && (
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
        y={kicker !== undefined ? y + 40 : y + height / 2 + 5}
        style={{
          fontFamily: "var(--fs-mono)",
          fontSize: "13.5px",
          fontWeight: 700,
          fill: titleColor,
        }}
      >
        {title}
      </text>
      {subtitle !== undefined && (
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
  readonly tone?: Tone | undefined;
  readonly active?: boolean | undefined;
  readonly pulse?: boolean | undefined;
  readonly label?: string | undefined;
  readonly labelX?: number | undefined;
  readonly labelY?: number | undefined;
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
      {label !== undefined && labelX !== undefined && labelY !== undefined && (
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

"use client";

import { Predicate } from "effect";
import { type ComponentPropsWithoutRef, type ReactNode, useSyncExternalStore } from "react";

export type Tone = "neutral" | "mark" | "ok" | "warn" | "err";

export type OutcomeKind = "ok" | "err" | "warn" | "notSent";

export type CardCodeLine = {
  readonly id: string;
  readonly code: string;
  readonly tone?: Tone | undefined;
};

export type CardAction = {
  readonly label: string;
  readonly onClick?: (() => void) | undefined;
  readonly buttonProps?: ComponentPropsWithoutRef<"button"> | undefined;
  readonly disabled?: boolean | undefined;
};

const emptySubscribe = () => () => undefined;

export const useHydrated = () =>
  useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

const subscribeReducedMotion = (onChange: () => void) => {
  if (!Predicate.isFunction(globalThis.matchMedia)) return () => undefined;

  const media = globalThis.matchMedia(REDUCED_MOTION_QUERY);
  media.addEventListener("change", onChange);

  return () => media.removeEventListener("change", onChange);
};

export const usePrefersReducedMotion = () =>
  useSyncExternalStore(
    subscribeReducedMotion,
    () =>
      Predicate.isFunction(globalThis.matchMedia)
        ? globalThis.matchMedia(REDUCED_MOTION_QUERY).matches
        : false,
    () => false,
  );

const OUTCOME_SPEC: Record<
  OutcomeKind,
  { readonly glyph: string; readonly tone: "ok" | "err" | "warn"; readonly label: string }
> = {
  ok: { glyph: "✓", tone: "ok", label: "Success" },
  err: { glyph: "✗", tone: "err", label: "Refused or cancelled" },
  warn: { glyph: "?", tone: "warn", label: "Unknown outcome" },
  notSent: { glyph: "⊘", tone: "warn", label: "Not sent" },
};

type OutcomeMarkProps = {
  readonly kind: OutcomeKind;
  readonly label?: string | undefined;
  readonly compact?: boolean | undefined;
};

export function OutcomeMark({ kind, label, compact }: OutcomeMarkProps) {
  const spec = OUTCOME_SPEC[kind];

  return (
    <span
      className="fs-omark"
      role="img"
      data-tone={spec.tone}
      data-compact={compact === true ? "true" : undefined}
      aria-label={label ?? spec.label}
      title={label ?? spec.label}
    >
      {spec.glyph}
    </span>
  );
}

type StateBoxProps = {
  readonly name: string;
  readonly active?: boolean | undefined;
  readonly tone?: Tone | undefined;
  readonly meta?: string | undefined;
  readonly mark?: OutcomeKind | undefined;
  readonly historyMark?: boolean | undefined;
  readonly dashed?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly onClick?: (() => void) | undefined;
  readonly bar?: ReactNode | undefined;
  readonly children?: ReactNode | undefined;
  readonly className?: string | undefined;
};

export function StateBox({
  name,
  active,
  tone = "neutral",
  meta,
  mark,
  historyMark,
  dashed,
  disabled,
  onClick,
  bar,
  children,
  className,
}: StateBoxProps) {
  const classes = className === undefined ? "fs-sbox" : `fs-sbox ${className}`;

  const content = (
    <>
      <div className="fs-sbox-head">
        <span className="fs-sbox-name">{name}</span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
          {historyMark === true && (
            <span className="fs-sbox-history" title="Remembered by ON.history">
              H
            </span>
          )}
          {mark !== undefined && <OutcomeMark kind={mark} compact />}
        </span>
      </div>
      {meta !== undefined && <div className="fs-sbox-meta">{meta}</div>}
      {bar}
      {children}
    </>
  );

  if (onClick !== undefined) {
    return (
      <button
        type="button"
        className={classes}
        aria-pressed={active === true}
        data-active={active === true ? "true" : undefined}
        data-tone={tone}
        data-dashed={dashed === true ? "true" : undefined}
        disabled={disabled}
        onClick={onClick}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className={classes}
      data-active={active === true ? "true" : undefined}
      data-tone={tone}
      data-dashed={dashed === true ? "true" : undefined}
    >
      {content}
    </div>
  );
}

type DrainingBarProps = {
  readonly remainingMs: number;
  readonly totalMs: number;
  readonly active: boolean;
  readonly settled?: boolean | undefined;
};

export function DrainingBar({ remainingMs, totalMs, active, settled }: DrainingBarProps) {
  const pct = active ? Math.max(0, Math.min(100, (remainingMs / Math.max(1, totalMs)) * 100)) : 0;

  let statusLabel = `${totalMs}ms window`;

  if (active) statusLabel = `${Math.max(0, Math.round(remainingMs))}ms left`;
  else if (settled === true) statusLabel = "settled";

  return (
    <div className="fs-drain">
      <div className="fs-drain-track" aria-hidden="true">
        <div className="fs-drain-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="fs-drain-readout">
        <span>{statusLabel}</span>
        <span>0ms</span>
      </div>
    </div>
  );
}

type WireTrackProps = {
  readonly status: "idle" | "sending" | "ok" | "err" | "cut";
  readonly onCut?: (() => void) | undefined;
  readonly cutLabel?: string | undefined;
};

export function WireTrack({ status, onCut, cutLabel = "✂ Cut wire" }: WireTrackProps) {
  return (
    <div className="fs-wire" data-status={status}>
      <div className="fs-wire-line">
        <span className="fs-wire-rail" aria-hidden="true" />
        {status === "sending" && <span className="fs-wire-dot" aria-hidden="true" />}
        {status === "sending" && onCut !== undefined && (
          <button type="button" className="fs-wire-cut" onClick={onCut}>
            {cutLabel}
          </button>
        )}
        {status === "ok" && (
          <span className="fs-wire-end">
            <OutcomeMark kind="ok" compact /> reply
          </span>
        )}
        {status === "err" && (
          <span className="fs-wire-end">
            <OutcomeMark kind="err" compact /> refused
          </span>
        )}
        {status === "cut" && (
          <span className="fs-wire-end">
            <OutcomeMark kind="warn" compact /> lost reply
          </span>
        )}
      </div>
    </div>
  );
}

type CardShellProps = {
  readonly label: string;
  readonly action?: CardAction | undefined;
  readonly hint?: string | undefined;
  readonly onReset: () => void;
  readonly resetDisabled?: boolean | undefined;
  readonly codeLines: ReadonlyArray<CardCodeLine>;
  readonly activeCodeIds: ReadonlyArray<string>;
  readonly caption: string;
  readonly children: ReactNode;
};

export function CardShell({
  label,
  action,
  hint,
  onReset,
  resetDisabled,
  codeLines,
  activeCodeIds,
  caption,
  children,
}: CardShellProps) {
  const activeSet = new Set(activeCodeIds);
  const visibleLines = codeLines.slice(0, 2);

  return (
    <figure className="fs-card" aria-label={label}>
      <div className="fs-card-stage">{children}</div>

      <div className="fs-card-controls">
        {action !== undefined ? (
          <button
            type="button"
            className="fs-btn"
            data-variant="primary"
            {...action.buttonProps}
            disabled={action.disabled ?? action.buttonProps?.disabled}
            onClick={action.buttonProps?.onClick ?? action.onClick}
          >
            {action.label}
          </button>
        ) : (
          <span className="fs-card-hint">{hint ?? ""}</span>
        )}

        <button type="button" className="fs-btn" disabled={resetDisabled} onClick={onReset}>
          Reset
        </button>
      </div>

      {visibleLines.length > 0 && (
        <div className="fs-card-code">
          {visibleLines.map((line) => (
            <div
              key={line.id}
              className="fs-card-code-line"
              data-active={activeSet.has(line.id) ? "true" : undefined}
              data-tone={line.tone}
            >
              {line.code}
            </div>
          ))}
        </div>
      )}

      <figcaption className="fs-card-caption" aria-live="polite">
        {caption}
      </figcaption>
    </figure>
  );
}

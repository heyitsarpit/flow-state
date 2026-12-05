"use client";

import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from "react";
import type { CodeColumn } from "./card-code";
import {
  type FrameView,
  frameTimes,
  frameView,
  MARK_GLYPH,
  MARK_LABEL,
  type MarkKind,
  type Note,
  type Recording,
  type Span,
  type SpanView,
} from "./card-recording";

export type KitRow = {
  readonly id: string;
  readonly label: string;
  readonly hint?: string | undefined;
};

// What a row's right-hand column says once the run has reached it.
export type RowResult = {
  readonly text: string;
  readonly detail?: string | undefined;
  readonly tone?: "ok" | "warn" | "err" | undefined;
};

type CardKitProps = {
  readonly label: string;
  readonly question: string;
  // The button before the first click; it then reads `Restart` while playing and `Replay` at the end.
  readonly action: string;
  readonly idle: string;
  readonly recording: Recording;
  readonly rows: ReadonlyArray<KitRow>;
  readonly say: (note: Note) => string;
  readonly result: (row: string, facts: ReadonlyMap<string, string>) => RowResult;
  readonly columns: ReadonlyArray<CodeColumn>;
  // Something drawn beside the tape from the frame's facts (a bank line), if the card has one.
  readonly figure?: ((facts: ReadonlyMap<string, string>) => ReactNode) | undefined;
  // Milliseconds each frame stays up: 600 to 900, so nothing that matters flashes by.
  readonly hopMs: number;
  // The width of the tape's right-hand column, when its results need more than a state name.
  readonly resultWidth?: string | undefined;
};

type VarStyle = CSSProperties & { readonly [name: `--${string}`]: string };

const TONE: Readonly<Record<MarkKind, "ok" | "err" | "warn" | "muted">> = {
  ok: "ok",
  err: "err",
  denied: "warn",
  superseded: "warn",
  unknown: "warn",
  cancelled: "muted",
};

type Player = { readonly tag: "idle" } | { readonly tag: "playing"; readonly frame: number };

// One button starts, restarts and replays: a press goes to the first frame, and a timer moves a
// frame on after each hop until the last.
const usePlayback = (frames: number, hopMs: number) => {
  const [player, setPlayer] = useState<Player>({ tag: "idle" });

  useEffect(() => {
    if (player.tag === "idle" || player.frame >= frames - 1) return undefined;

    const frame = player.frame;
    const timer = setTimeout(() => setPlayer({ tag: "playing", frame: frame + 1 }), hopMs);

    return () => clearTimeout(timer);
  }, [player, frames, hopMs]);

  return {
    player,
    ended: player.tag === "playing" && player.frame >= frames - 1,
    press: () => setPlayer({ tag: "playing", frame: 0 }),
  };
};

const percent = (ms: number, axis: number) => `${(ms / axis) * 100}%`;

function Mark({
  span,
  axis,
  onInspect,
}: {
  readonly span: Span;
  readonly axis: number;
  readonly onInspect: (span: Span) => void;
}) {
  const mark = span.mark;

  if (mark === null || span.endAt === null) return null;

  return (
    <button
      type="button"
      className="fs-tape-mark"
      data-tone={TONE[mark]}
      data-mark={mark}
      data-source={span.source}
      data-edge={span.endAt / axis > 0.6 ? "end" : "start"}
      aria-label={`${MARK_LABEL[mark]}: ${span.record}`}
      style={{ left: percent(span.endAt, axis) }}
      onClick={() => onInspect(span)}
      onFocus={() => onInspect(span)}
    >
      <span aria-hidden="true">{MARK_GLYPH[mark]}</span>
    </button>
  );
}

function Bars({
  item,
  axis,
  onInspect,
}: {
  readonly item: SpanView;
  readonly axis: number;
  readonly onInspect: (span: Span) => void;
}) {
  return (
    <>
      {item.queued !== null && item.queued.to > item.queued.from && (
        <span
          className="fs-tape-bar"
          data-kind="queued"
          style={{
            left: percent(item.queued.from, axis),
            width: percent(item.queued.to - item.queued.from, axis),
          }}
        />
      )}
      {item.flying !== null && (
        <span
          className="fs-tape-bar"
          data-kind="flying"
          data-open={item.flying.open ? "true" : undefined}
          data-source={item.span.source}
          style={{
            left: percent(item.flying.from, axis),
            width: percent(item.flying.to - item.flying.from, axis),
          }}
        />
      )}
      {item.marked && <Mark span={item.span} axis={axis} onInspect={onInspect} />}
    </>
  );
}

function Tape({
  recording,
  rows,
  view,
  result,
  axis,
  onInspect,
}: {
  readonly recording: Recording;
  readonly rows: ReadonlyArray<KitRow>;
  readonly view: FrameView | null;
  readonly result: CardKitProps["result"];
  readonly axis: number;
  readonly onInspect: (span: Span) => void;
}) {
  const marks = Array.from({ length: axis / 1000 + 1 }, (_, n) => n * 1000);
  const facts = view?.facts ?? new Map<string, string>();

  return (
    <div className="fs-tape">
      {rows.map((row) => {
        const subs = Math.max(
          1,
          ...recording.spans.filter((span) => span.row === row.id).map((span) => span.sub + 1),
        );

        const shown = view?.spans.filter((item) => item.span.row === row.id) ?? [];
        const outcome = view === null ? undefined : result(row.id, facts);

        return (
          <div key={row.id} className="fs-tape-row">
            <div className="fs-tape-label">
              <span>{row.label}</span>
              {row.hint !== undefined && <small>{row.hint}</small>}
            </div>
            <div className="fs-tape-subs">
              {Array.from({ length: subs }, (_, sub) => (
                <div key={sub} className="fs-tape-track">
                  <span className="fs-tape-rail" aria-hidden="true" />
                  {(view?.ticks ?? []).map((tick) => (
                    <span
                      key={tick.at}
                      className="fs-tape-tickline"
                      aria-hidden="true"
                      style={{ left: percent(tick.at, axis) }}
                    />
                  ))}
                  {shown
                    .filter((item) => item.span.sub === sub)
                    .map((item) => (
                      <Bars
                        key={`${item.span.row}/${item.span.sub}`}
                        item={item}
                        axis={axis}
                        onInspect={onInspect}
                      />
                    ))}
                </div>
              ))}
            </div>
            <div className="fs-tape-result" data-tone={outcome?.tone}>
              {outcome?.text ?? ""}
              {outcome?.detail !== undefined && <small>{outcome.detail}</small>}
            </div>
          </div>
        );
      })}
      <div className="fs-tape-row fs-tape-axis-row">
        <span />
        <div className="fs-tape-axis" aria-hidden="true">
          {marks.map((ms) => (
            <span key={ms} style={{ left: percent(ms, axis) }}>
              {ms / 1000}s
            </span>
          ))}
          {(view?.ticks ?? []).map((tick) => (
            <span
              key={tick.at}
              className="fs-tape-tick"
              data-edge={tick.at / axis > 0.6 ? "end" : "start"}
              style={{ left: percent(tick.at, axis) }}
            >
              {tick.label}
            </span>
          ))}
        </div>
        <span />
      </div>
    </div>
  );
}

// Columns sit side by side while the longest line fits and stack when it cannot, so a line never
// wraps or clips; `ch` is measured in the strip's own monospace font.
const stripColumns = (columns: ReadonlyArray<CodeColumn>) => {
  const longest = Math.max(
    ...columns.flatMap((column) => column.lines.map((line) => line.code.length)),
  );

  return `repeat(auto-fit, minmax(min(100%, calc(${longest}ch + 3.4rem)), 1fr))`;
};

function CodeStrip({
  columns,
  lights,
}: {
  readonly columns: ReadonlyArray<CodeColumn>;
  readonly lights: ReadonlySet<string>;
}) {
  return (
    <div className="fs-kit-code" style={{ gridTemplateColumns: stripColumns(columns) }}>
      {columns.map((column) => (
        <div key={column.title} className="fs-card-code">
          <div className="fs-kit-code-title">{column.title}</div>
          {column.lines.map((line) => (
            <div
              key={line.id}
              className="fs-card-code-line"
              data-active={lights.has(line.id) ? "true" : undefined}
              data-tone={line.tone}
            >
              {line.code}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function CardKit({
  label,
  question,
  action,
  idle,
  recording,
  rows,
  say,
  result,
  columns,
  figure,
  hopMs,
  resultWidth,
}: CardKitProps) {
  const frames = useMemo(() => frameTimes(recording).length, [recording]);
  const { player, ended, press } = usePlayback(frames, hopMs);
  const [inspected, setInspected] = useState<Span | null>(null);
  const view = player.tag === "idle" ? null : frameView(recording, player.frame);
  const axis = Math.ceil(recording.axisMs / 1000) * 1000;

  const style: VarStyle | undefined =
    resultWidth === undefined ? undefined : { "--fs-tape-result": resultWidth };

  let button = action;

  if (player.tag === "playing") button = ended ? "Replay" : "Restart";

  return (
    <figure className="fs-card fs-kit" aria-label={label} style={style}>
      <div className="fs-card-controls">
        <p className="fs-kit-question">{question}</p>
        <button
          type="button"
          className="fs-btn"
          data-variant="primary"
          onClick={() => {
            setInspected(null);
            press();
          }}
        >
          {button}
        </button>
      </div>

      <div className="fs-card-stage" data-figure={figure === undefined ? undefined : "true"}>
        {figure !== undefined && (
          <div className="fs-kit-figure">{figure(view?.facts ?? new Map())}</div>
        )}
        <Tape
          recording={recording}
          rows={rows}
          view={view}
          result={result}
          axis={axis}
          onInspect={setInspected}
        />
      </div>

      <p className="fs-kit-record">
        {inspected?.record ??
          (view === null ? "" : "Select a mark on the tape to read the trace record behind it.")}
      </p>

      <div className="fs-card-caption" role="status" aria-live="polite">
        {view?.note === undefined ? idle : say(view.note)}
      </div>

      <CodeStrip columns={columns} lights={view?.lights ?? new Set<string>()} />
    </figure>
  );
}

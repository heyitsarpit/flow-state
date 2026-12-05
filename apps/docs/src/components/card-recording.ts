import { Schema } from "effect";

const MarkKind = Schema.Literals(["ok", "err", "denied", "superseded", "unknown", "cancelled"]);

export type MarkKind = typeof MarkKind.Type;

export const MARK_GLYPH: Readonly<Record<MarkKind, string>> = {
  ok: "✓",
  err: "✗",
  denied: "⊘",
  superseded: "↺",
  unknown: "?",
  cancelled: "✂",
};

export const MARK_LABEL: Readonly<Record<MarkKind, string>> = {
  ok: "Success",
  err: "Failed",
  denied: "Not sent",
  superseded: "Replaced while queued",
  unknown: "Unknown ending",
  cancelled: "Cancelled",
};

/** The top-level states of the Bank's `Deposit` machine that a row can show. */
export const BANK_STATE = {
  OPEN: "OPEN",
  VERIFYING: "VERIFYING",
  DONE: "DONE",
  REFUSED: "REFUSED",
  CHECKING: "CHECKING",
} as const;

export type BankState = (typeof BANK_STATE)[keyof typeof BANK_STATE];

/** What a scripted Before row says; the Flow rows say a `BANK_STATE` or `DISARMED`. */
export const BEFORE_STATE = {
  pending: "pending",
  noAnswer: "no answer",
  timerSet: "timer set",
  timerStill: "timer still set",
  fired: "fired after leaving",
} as const;

export const DISARMED = "disarmed on exit";

// One attempt on the tape: a click, how long it waited and flew, and how it ended. Times are
// virtual milliseconds from the start of the card's scenario. `id` is the trace's attempt label (or
// the seq of the event that ended a click that never became an attempt); `sentAt` is null when the
// click never left the screen; `reason` is the trace's own reason for a mark; `record` is the trace
// record behind the mark, as the caption shows it; `source` is `scripted` for a tape the card
// scripts on the same timings and `trace` for one the Story's trace gave.
const Span = Schema.Struct({
  id: Schema.String,
  reason: Schema.String,
  row: Schema.String,
  sub: Schema.Number,
  clickAt: Schema.Number,
  sentAt: Schema.NullOr(Schema.Number),
  endAt: Schema.NullOr(Schema.Number),
  mark: Schema.NullOr(MarkKind),
  record: Schema.String,
  source: Schema.Literals(["trace", "scripted"]),
});

export type Span = typeof Span.Type;

// A value a row shows at a time: its state name, its balance, or how many of its calls landed.
const Fact = Schema.Struct({
  at: Schema.Number,
  row: Schema.String,
  kind: Schema.Literals(["state", "bank", "landed"]),
  value: Schema.String,
});

export type Fact = typeof Fact.Type;

// A labelled tick on the shared axis (the user leaving).
const Tick = Schema.Struct({ at: Schema.Number, label: Schema.String, record: Schema.String });

export type Tick = typeof Tick.Type;

// What the narration line says at a time, and which code lines lit when it happened.
const Note = Schema.Struct({
  at: Schema.Number,
  key: Schema.String,
  args: Schema.Record(Schema.String, Schema.String),
  lights: Schema.Array(Schema.String),
});

export type Note = typeof Note.Type;

const Recording = Schema.Struct({
  card: Schema.String,
  axisMs: Schema.Number,
  spans: Schema.Array(Span),
  facts: Schema.Array(Fact),
  ticks: Schema.Array(Tick),
  notes: Schema.Array(Note),
});

export type Recording = typeof Recording.Type;

/**
 * A recording read from its generated JSON, decoded once at the boundary. Two spans in one tape
 * slot (`row` and `sub`) would draw on top of each other, so that is refused here.
 */
export const recordingOf = (json: unknown) => {
  const recording = Schema.decodeUnknownSync(Recording)(json);
  const slots = recording.spans.map((span) => `${span.row}/${span.sub}`);

  if (new Set(slots).size !== slots.length)
    throw new Error(`${recording.card}: two spans share a tape slot`);

  return recording;
};

export const factKey = (row: string, kind: Fact["kind"]) => `${row}/${kind}`;

// Every instant something shows: the frames of the card, in order.
export const frameTimes = (recording: Recording) => {
  const all = new Set<number>();

  for (const span of recording.spans) {
    all.add(span.clickAt);

    if (span.sentAt !== null) all.add(span.sentAt);

    if (span.endAt !== null) all.add(span.endAt);
  }

  for (const fact of recording.facts) all.add(fact.at);

  for (const tick of recording.ticks) all.add(tick.at);

  for (const note of recording.notes) all.add(note.at);

  return [...all].toSorted((a, b) => a - b);
};

// A span as one frame shows it. `queued` is the dashed stretch from the click to the send, up to the
// frame's time; `flying` the solid stretch from the send, running until it ends or the frame's time.
const spanView = (span: Span, at: number) => {
  const sent = span.sentAt !== null && span.sentAt <= at ? span.sentAt : null;
  const endedAt = span.endAt !== null && span.endAt <= at ? span.endAt : null;
  const waited = span.sentAt !== null && span.sentAt > span.clickAt ? span.sentAt : null;

  return {
    span,
    queued: waited === null ? null : { from: span.clickAt, to: Math.min(at, waited) },
    flying: sent === null ? null : { from: sent, to: endedAt ?? at, open: endedAt === null },
    marked: endedAt !== null && span.mark !== null,
  };
};

export type SpanView = ReturnType<typeof spanView>;

/**
 * The card at one frame: the spans started by then, the latest value of each row's facts, the
 * narration and the code lines that lit at that instant. A pure function of the recording and the
 * frame's index.
 */
export const frameView = (recording: Recording, index: number) => {
  const times = frameTimes(recording);
  const at = times[Math.min(Math.max(index, 0), times.length - 1)] ?? 0;
  const facts = new Map<string, string>();

  for (const fact of recording.facts)
    if (fact.at <= at) facts.set(factKey(fact.row, fact.kind), fact.value);

  const here = recording.notes.filter((note) => note.at === at);
  const before = recording.notes.filter((note) => note.at <= at);

  return {
    at,
    spans: recording.spans.filter((span) => span.clickAt <= at).map((span) => spanView(span, at)),
    ticks: recording.ticks.filter((tick) => tick.at <= at),
    facts,
    note: here.at(-1) ?? before.at(-1),
    lights: new Set(here.flatMap((item) => item.lights)),
  };
};

export type FrameView = ReturnType<typeof frameView>;

export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

// How long each card's frame stays up, in milliseconds: 600 to 900, so nothing that matters flashes
// by, and a run of at most 8 s (checked by `scripts/cards.test.ts`).
export const HOP_MS = {
  "every-ending": 800,
  "lost-reply": 900,
  "writes-lanes": 800,
  schedules: 800,
} as const;

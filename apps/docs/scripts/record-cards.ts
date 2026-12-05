import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { traceView } from "flow-state/testing";
import { BankServer } from "../examples/bank/parts/fake.ts";
import {
  endingClickedTwice,
  endingDeclined,
  endingOk,
  endingReplyLost,
  leavesBeforeTheTimer,
} from "../examples/bank/parts/stories.ts";
import { AccountServer } from "../examples/cards/parts/account.ts";
import { BACK_TO_FORM_MS } from "../examples/cards/parts/before-timer.tsx";
import { threeFastClicks } from "../examples/cards/parts/stories.ts";
import {
  BANK_STATE,
  BEFORE_STATE,
  type BankState,
  DISARMED,
  seconds,
} from "../src/components/card-recording.ts";
import type {
  Fact,
  MarkKind,
  Note,
  Recording,
  Span,
  Tick,
} from "../src/components/card-recording.ts";

// The full view: only it carries each attempt's own id, which the default rows leave out.
const traceOf = (run: Parameters<typeof traceView>[0]) => traceView(run, { all: true });

type View = ReturnType<typeof traceOf>;

type TraceEvent = View["events"][number];

type TaskEvent = Extract<TraceEvent, { readonly kind: "task" }>;

// Each card starts its rows this far apart on the shared clock.
const STAGGER_MS = 400;

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const topState = (state: string): BankState => {
  const top = Object.values(BANK_STATE).find(
    (name) => state === name || state.startsWith(`${name}.`),
  );

  if (top === undefined) throw new Error(`the Bank has no top-level state for "${state}"`);

  return top;
};

const at = (ms: number) => ` · at ${seconds(ms)}`;

const endedRecord = (channel: string, reason: string) =>
  `ended · ${channel}${reason === channel ? "" : ` ${reason}`}`;

const markOfEnded = (channel: string, reason: string): MarkKind => {
  if (channel === "success") return "ok";

  if (channel === "failure") return "err";

  if (channel === "unknown") return reason === "Cancelled" ? "cancelled" : "unknown";

  return "denied";
};

type Fate =
  | { readonly tag: "attempt"; readonly attemptId: string; readonly label: string }
  | {
      readonly tag: "mark";
      readonly id: string;
      readonly mark: MarkKind;
      readonly reason: string;
      readonly record: string;
      readonly endAt: number;
    };

type Click = {
  readonly at: number;
  readonly step: number;
  readonly seq: number;
  fate: Fate | undefined;
};

type Attempt = {
  sentAt: number | undefined;
  ended: { at: number; mark: MarkKind; reason: string; record: string } | undefined;
};

type Lane = {
  readonly row: string;
  readonly actor: string;
  readonly op: string;
  readonly clickEvents: ReadonlyArray<string>;
  readonly offset: number;
};

// The attempts of one write on one actor, one span per click. A click ends one of four ways, and
// the trace says which: a minted attempt with its own `sent` and `ended`, an `ended` notSent, a
// `denied` guard or a `lane` Superseded. Attempts are keyed by the trace's attempt id (hashed afresh each run, so a span keeps the readable label) and an
// answer found at its click's own step is matched to that click. The trace names no click for a
// Superseded (its attempt is null) or for the mint of a click that waited in a lane, so those two
// follow the queue's order: a mint takes the oldest waiting click and a Superseded the click queued
// before the newest. The counts must tie out or the recording fails.
const spansOfLane = (events: View["events"], lane: Lane): ReadonlyArray<Span> => {
  const clicks: Array<Click> = [];
  const attempts = new Map<string, Attempt>();

  const waiting = () => clicks.filter((click) => click.fate === undefined);

  const clickAtStep = (step: number) => waiting().find((click) => click.step === step);

  for (const event of events) {
    if (
      event.kind === "turn" &&
      event.actor === lane.actor &&
      lane.clickEvents.includes(event.event)
    )
      clicks.push({ at: event.now, step: event.step, seq: event.seq, fate: undefined });
    else if (
      event.kind === "denied" &&
      event.actor === lane.actor &&
      lane.clickEvents.includes(event.event)
    ) {
      const reason = event.reasons.join(", ");

      clicks.push({
        at: event.now,
        step: event.step,
        seq: event.seq,
        fate: {
          tag: "mark",
          id: String(event.seq),
          mark: "denied",
          reason,
          record: `denied · ${reason}`,
          endAt: event.now,
        },
      });
    } else if (event.kind === "minted" && event.actor === lane.actor && event.op === lane.op) {
      const click = clickAtStep(event.step) ?? waiting()[0];

      if (click === undefined) throw new Error(`${lane.row}: an attempt with no click`);

      click.fate = { tag: "attempt", attemptId: event.attemptId, label: event.attempt };
      attempts.set(event.attemptId, { sentAt: undefined, ended: undefined });
    } else if (event.kind === "sent" && event.op === lane.op) {
      const attempt = attempts.get(event.attemptId);

      if (attempt) attempt.sentAt = event.now;
    } else if (event.kind === "ended" && event.op === lane.op && event.actor === lane.actor) {
      const mark = markOfEnded(event.channel, event.reason);
      const record = endedRecord(event.channel, event.reason);

      if (event.attemptId === null) {
        const click = clickAtStep(event.step) ?? waiting().at(-1);

        if (click === undefined) throw new Error(`${lane.row}: a refusal with no click`);

        click.fate = {
          tag: "mark",
          id: String(event.seq),
          mark,
          reason: event.reason,
          record,
          endAt: event.now,
        };
      } else {
        const attempt = attempts.get(event.attemptId);

        if (attempt) attempt.ended = { at: event.now, mark, reason: event.reason, record };
      }
    } else if (event.kind === "lane" && event.op === lane.op && event.laneKind === "Superseded") {
      const queued = waiting();
      const newest = clickAtStep(event.step) ?? queued.at(-1);
      const replaced = newest === undefined ? undefined : queued[queued.indexOf(newest) - 1];

      if (replaced === undefined)
        throw new Error(`${lane.row}: a replacement with no queued click`);

      replaced.fate = {
        tag: "mark",
        id: String(event.seq),
        mark: "superseded",
        reason: event.laneKind,
        record: "lane · Superseded",
        endAt: event.now,
      };
    }
  }

  if (waiting().length > 0) throw new Error(`${lane.row}: a click the trace never accounts for`);

  return clicks.map((click, sub): Span => {
    const shift = (ms: number) => ms + lane.offset;
    const base = { row: lane.row, sub, source: "trace" as const, clickAt: shift(click.at) };
    const fate = click.fate;

    if (fate?.tag === "mark")
      return {
        ...base,
        id: fate.id,
        reason: fate.reason,
        sentAt: null,
        endAt: shift(fate.endAt),
        mark: fate.mark,
        record: `${fate.record}${at(shift(fate.endAt))}`,
      };

    const attempt = fate === undefined ? undefined : attempts.get(fate.attemptId);

    if (fate === undefined || attempt === undefined)
      throw new Error(`${lane.row}: a click with no fate`);

    return {
      ...base,
      id: fate.label,
      reason: attempt.ended?.reason ?? "",
      sentAt: attempt.sentAt === undefined ? null : shift(attempt.sentAt),
      endAt: attempt.ended === undefined ? null : shift(attempt.ended.at),
      mark: attempt.ended?.mark ?? null,
      record:
        attempt.ended === undefined ? "" : `${attempt.ended.record}${at(shift(attempt.ended.at))}`,
    };
  });
};

// The top-level state a row shows: where the first click found the actor, then each move.
const statesOf = (
  events: View["events"],
  actor: string,
  row: string,
  offset: number,
): ReadonlyArray<Fact> => {
  const facts: Array<Fact> = [];

  for (const event of events) {
    if (event.kind !== "turn" || event.actor !== actor) continue;

    const from = topState(event.from);
    const to = topState(event.to);
    const last = facts.at(-1);

    if (facts.length === 0 && event.event !== "Offline" && event.event !== "BalanceLoaded")
      facts.push({ at: event.now + offset, row, kind: "state", value: from });

    if (from !== to && last?.value !== to)
      facts.push({ at: event.now + offset, row, kind: "state", value: to });
  }

  return facts;
};

// What the bank's own truth held at a checkpoint: read from the Fake, not from the trace.
type BankCut = Awaited<ReturnType<typeof endingOk.run>>["checkpoints"]["start"];

const bankFact = (cut: BankCut, row: string, offset: number): Fact => ({
  at: cut.now + offset,
  row,
  kind: "bank",
  value: dollars(cut.read(BankServer).balance),
});

const refusalOf = (view: View) => {
  for (const event of view.events)
    if (event.kind === "published" && event.diff["refusalCode"] !== undefined) {
      const change = event.diff["refusalCode"] as { to: string };

      return change.to;
    }

  return "";
};

// The balance reads that succeeded after `after`: what a lost reply's CHECKING state re-reads.
const balanceReads = (view: View, after: number) =>
  view.events.flatMap((event) =>
    event.kind === "ended" &&
    event.op === "balance" &&
    event.channel === "success" &&
    event.now > after
      ? [event]
      : [],
  );

const rereadSpan = (row: string, sub: number, event: TraceEvent, offset: number): Span => {
  const time = event.now + offset;

  return {
    id: String(event.seq),
    reason: "success",
    row,
    sub,
    clickAt: time,
    sentAt: time,
    endAt: time,
    mark: "ok",
    record: `ended · success (balance re-read)${at(time)}`,
    source: "trace",
  };
};

const DEPOSIT = "Bank/Deposit/main";

const depositLane = (row: string, offset: number): Lane => ({
  row,
  actor: DEPOSIT,
  op: "deposit",
  clickEvents: ["Send"],
  offset,
});

const recording = (card: string, parts: Omit<Recording, "card" | "axisMs">): Recording => {
  const times = parts.notes.map((item) => item.at);

  if (new Set(times).size !== times.length)
    throw new Error(`${card}: two notes at one instant would hide each other`);

  const keys = parts.spans.map((span) => `${span.row}/${span.sub}`);

  if (new Set(keys).size !== keys.length) throw new Error(`${card}: two spans share a tape slot`);

  return {
    card,
    axisMs: Math.max(
      ...parts.spans.flatMap((span) => [span.clickAt, span.sentAt ?? 0, span.endAt ?? 0]),
      ...parts.ticks.map((tick) => tick.at),
    ),
    ...parts,
  };
};

const note = (
  atMs: number,
  key: string,
  args: Readonly<Record<string, string>>,
  lights: ReadonlyArray<string>,
): Note => ({ at: atMs, key, args, lights });

let lostRun: ReturnType<typeof endingReplyLost.run> | undefined;

const replyLost = () => (lostRun ??= endingReplyLost.run());

// Every ending lands: four deposits, each on its own Fake, started 400 ms apart.
const everyEnding = async (): Promise<Recording> => {
  const [ok, declined, twice, lost] = await Promise.all([
    endingOk.run(),
    endingDeclined.run(),
    endingClickedTwice.run(),
    replyLost(),
  ]);

  const rows = [
    { id: "ok", start: ok.checkpoints.start, landed: ok.checkpoints.end, run: ok },
    {
      id: "declined",
      start: declined.checkpoints.start,
      landed: declined.checkpoints.end,
      run: declined,
    },
    { id: "twice", start: twice.checkpoints.start, landed: twice.checkpoints.end, run: twice },
    { id: "lost", start: lost.checkpoints.start, landed: lost.checkpoints.landed, run: lost },
  ].map((row, index) => ({ ...row, view: traceOf(row.run), offset: index * STAGGER_MS }));

  const spans = rows.flatMap(({ id, view, offset }) =>
    spansOfLane(view.events, depositLane(id, offset)),
  );

  const lostRow = rows[3];

  if (lostRow === undefined) throw new Error("every-ending: the lost row is missing");

  const reread = balanceReads(lostRow.view, 0);

  const readSpans = reread.map((event) => rereadSpan("lost", 1, event, lostRow.offset));

  const facts = [
    ...rows.flatMap(({ id, view, offset }) => statesOf(view.events, DEPOSIT, id, offset)),
    ...rows.flatMap(({ id, start, landed, offset }) => [
      bankFact(start, id, offset),
      bankFact(landed, id, offset),
    ]),
    ...(reread.length === 0 ? [] : [bankFact(lost.checkpoints.end, "lost", lostRow.offset)]),
  ];

  const endOf = (id: string) => {
    const span = spans.find((item) => item.row === id && item.sub === 0);

    if (span === undefined || span.endAt === null)
      throw new Error(`every-ending: ${id} never ended`);

    return span.endAt;
  };

  const denied = spans.find((item) => item.row === "twice" && item.mark === "denied");

  if (denied === undefined) throw new Error("every-ending: the second click was not denied");

  const lastRead = readSpans.at(-1);

  if (lastRead === undefined) throw new Error("every-ending: the lost reply was never re-read");

  const declinedRow = rows[1];

  if (declinedRow === undefined) throw new Error("every-ending: the declined row is missing");

  const notes = [
    note(0, "start", {}, []),
    note(endOf("ok"), "ok", {}, ["success"]),
    note(denied.clickAt, "denied", { reason: denied.reason }, ["idle"]),
    note(endOf("declined"), "declined", { code: refusalOf(declinedRow.view) }, ["declined"]),
    note(endOf("twice"), "twiceDone", {}, ["success"]),
    note(endOf("lost"), "lost", {}, ["unknown"]),
    note(lastRead.clickAt, "all", {}, ["unknown"]),
  ];

  return recording("every-ending", { spans: [...spans, ...readSpans], facts, ticks: [], notes });
};

// Reply lost on the wire: the page's own Before beside Flow, one click, one clock.
const lostReply = async (): Promise<Recording> => {
  const run = await replyLost();
  const view = traceOf(run);
  const flow = spansOfLane(view.events, depositLane("flow", 0));
  const first = flow[0];

  if (first === undefined || first.endAt === null || first.sentAt === null)
    throw new Error("lost-reply: the deposit never ended");

  const read = balanceReads(view, first.endAt)[0];

  if (read === undefined) throw new Error("lost-reply: the balance was never re-read");

  // The Before's `useMutation` hears the same lost reply at the same instant; it never reads again.
  const react: Span = {
    id: "scripted:react",
    reason: first.reason,
    row: "react",
    sub: 0,
    clickAt: first.clickAt,
    sentAt: first.sentAt,
    endAt: first.endAt,
    mark: "unknown",
    record: `scripted · onError sets mayHaveLanded, nothing re-reads${at(first.endAt)}`,
    source: "scripted",
  };

  const before = bankFact(run.checkpoints.start, "bank", 0);
  const after = bankFact(run.checkpoints.landed, "bank", 0);

  const facts: ReadonlyArray<Fact> = [
    ...statesOf(view.events, DEPOSIT, "flow", 0),
    { at: first.clickAt, row: "react", kind: "state", value: BEFORE_STATE.pending },
    { at: first.endAt, row: "react", kind: "state", value: BEFORE_STATE.noAnswer },
    before,
    after,
  ];

  const notes = [
    note(0, "sent", { before: before.value }, []),
    note(first.endAt, "lost", { after: after.value }, ["on-error", "unknown", "checking"]),
    note(read.now, "settled", {}, ["settle"]),
  ];

  return recording("lost-reply", {
    spans: [react, ...flow, rereadSpan("flow", 1, read, 0)],
    facts,
    ticks: [],
    notes,
  });
};

// Four lanes: three fast clicks, 400 ms apart, on a connection that takes 1.5 s a request.
const writesLanes = async (): Promise<Recording> => {
  const run = await threeFastClicks.run();
  const view = traceOf(run);
  const actor = "Cards/Lanes/main";

  const lane = (row: string, op: string, event: string): Lane => ({
    row,
    actor,
    op,
    clickEvents: [event],
    offset: 0,
  });

  const lanes = [
    lane("reject", "deposit", "Send"),
    lane("latest", "save", "Save"),
    lane("serialize", "transfer", "Move"),
    lane("cancel", "rename", "Rename"),
  ];

  const spans = lanes.flatMap((item) => spansOfLane(view.events, item));
  const cut = run.checkpoints.end;
  const truth = cut.read(AccountServer);
  const bank = cut.read(BankServer);

  // What reached each server, from its own truth; the tape must agree with it.
  const landedOn = {
    reject: Object.keys(bank.receipts).length,
    latest: truth.settings,
    serialize: truth.transfers,
    cancel: truth.renames,
  } as const;

  const used = ["reject", "latest", "serialize", "cancel"] as const;

  const landings = used.flatMap((row) => {
    const landed = spans
      .filter((span) => span.row === row && span.mark === "ok" && span.endAt !== null)
      .toSorted((a, b) => (a.endAt ?? 0) - (b.endAt ?? 0));

    if (landed.length !== landedOn[row])
      throw new Error(
        `${row}: the tape shows ${landed.length} landings, the server took ${landedOn[row]}`,
      );

    return landed.map((span, index): Fact => ({
      at: span.endAt ?? 0,
      row,
      kind: "landed",
      value: String(index + 1),
    }));
  });

  const lastEnd = Math.max(...spans.map((span) => span.endAt ?? 0));
  const clicks = [...new Set(spans.map((span) => span.clickAt))].toSorted((a, b) => a - b);
  const [first, second, third] = clicks;
  const landed = Math.min(
    ...spans.flatMap((span) => (span.mark === "ok" ? [span.endAt ?? 0] : [])),
  );

  if (first === undefined || second === undefined || third === undefined)
    throw new Error("writes-lanes: expected three clicks");

  // A lane lights when it decides: it refused, replaced or cut a click, or ran the next one waiting.
  const deciding = (time: number) =>
    used.filter((row) =>
      spans.some(
        (span) =>
          span.row === row &&
          ((span.endAt === time &&
            (span.mark === "denied" || span.mark === "superseded" || span.mark === "cancelled")) ||
            (span.sentAt === time && span.sentAt > span.clickAt)),
      ),
    );

  const notes = [
    note(first, "first", {}, used),
    note(second, "second", {}, deciding(second)),
    note(third, "third", {}, deciding(third)),
    note(landed, "landing", {}, deciding(landed)),
    note(lastEnd, "all", {}, deciding(lastEnd)),
  ];

  return recording("writes-lanes", { spans, facts: landings, ticks: [], notes });
};

// The timer dies with its screen: the user leaves before `autoReset` fires. The `setTimeout` row is
// scripted on the Before's own constant; the Flow row is the actor's own `autoReset` schedule.
const schedules = async (): Promise<Recording> => {
  const run = await leavesBeforeTheTimer.run();
  // A state's exit emits no `disarm` record (only `disarmOn` does), so the routine `alarm` task the
  // arm started is the only record of the timer its exit cancels, and only `all: true` shows it.
  const view = traceOf(run);
  const flowSpans = spansOfLane(view.events, depositLane("flow", 0));
  const landed = flowSpans[0]?.endAt;

  const arm = view.events.find(
    (event) =>
      event.kind === "schedule" && event.schedule === "autoReset" && event.action === "arm",
  );

  const reset = view.events.find((event) => event.kind === "turn" && event.event === "Reset");

  if (landed === undefined || landed === null || arm?.kind !== "schedule")
    throw new Error("schedules: the run lacks the deposit or the autoReset arm");

  if (reset === undefined) throw new Error("schedules: the run lacks the leave");

  const started = view.events.find(
    (event) =>
      event.kind === "task" &&
      event.key === "alarm" &&
      event.phase === "started" &&
      event.seq > arm.seq,
  );

  const interrupted =
    started?.kind === "task"
      ? view.events.find(
          (event): event is TaskEvent =>
            event.kind === "task" && event.task === started.task && event.phase === "Interrupted",
        )
      : undefined;

  if (interrupted === undefined)
    throw new Error("schedules: the autoReset alarm was never cancelled");

  const dueAt = arm.now + BACK_TO_FORM_MS;

  const deposit: Span = {
    id: "scripted:deposit",
    reason: "success",
    row: "deposit",
    sub: 0,
    clickAt: 0,
    sentAt: 0,
    endAt: landed,
    mark: "ok",
    record: `ended · success${at(landed)}`,
    source: "trace",
  };

  const flow: Span = {
    id: String(interrupted.seq),
    reason: interrupted.phase,
    row: "flow",
    sub: 0,
    clickAt: arm.now,
    sentAt: arm.now,
    endAt: interrupted.now,
    mark: "denied",
    record: `task · autoReset alarm Interrupted by the exit${at(interrupted.now)}`,
    source: "trace",
  };

  const react: Span = {
    id: "scripted:react",
    reason: "never cleared",
    row: "react",
    sub: 0,
    clickAt: arm.now,
    sentAt: arm.now,
    endAt: dueAt,
    mark: "err",
    record: `scripted · setTimeout(…, ${BACK_TO_FORM_MS}) is never cleared${at(dueAt)}`,
    source: "scripted",
  };

  const ticks: ReadonlyArray<Tick> = [
    { at: reset.now, label: "user left", record: `turn · Reset exits DONE${at(reset.now)}` },
  ];

  const facts: ReadonlyArray<Fact> = [
    ...statesOf(view.events, DEPOSIT, "flow", 0),
    { at: interrupted.now, row: "flow", kind: "state", value: DISARMED },
    { at: arm.now, row: "react", kind: "state", value: BEFORE_STATE.timerSet },
    { at: reset.now, row: "react", kind: "state", value: BEFORE_STATE.timerStill },
    { at: dueAt, row: "react", kind: "state", value: BEFORE_STATE.fired },
  ];

  const notes = [
    note(0, "sent", {}, []),
    note(landed, "done", {}, ["arm", "react-timer"]),
    note(reset.now, "left", {}, ["exit"]),
    note(dueAt, "fired", {}, ["react-timer"]),
  ];

  return recording("schedules", { spans: [deposit, react, flow], facts, ticks, notes });
};

export const recordings = async (): Promise<ReadonlyArray<Recording>> => [
  await everyEnding(),
  await lostReply(),
  await writesLanes(),
  await schedules(),
];

export const cardFiles = async (): Promise<ReadonlyMap<string, string>> =>
  new Map(
    (await recordings()).map((card) => [`${card.card}.json`, `${JSON.stringify(card, null, 2)}\n`]),
  );

if (import.meta.main) {
  const dir = process.argv[2];

  if (dir === undefined) throw new Error("usage: bun record-cards.ts <output directory>");

  mkdirSync(dir, { recursive: true });

  for (const [name, text] of await cardFiles()) writeFileSync(join(dir, name), text);
}

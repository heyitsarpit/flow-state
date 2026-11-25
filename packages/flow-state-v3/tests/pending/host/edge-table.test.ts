import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";

// The edge's one table (Host R6, I8 to I10, I19, I20; the edge algorithm), one row per cell: the
// pure `transition(phase, occasion, page)` from `src/host/edge.ts`, its next phase, whether it
// issues a batch, and the tickets it answers. The rows for a head refused `closed` or `fenced`
// follow the edge table's refused row (Host R16): an absorbing refusal closes the edge, as a
// `Second` Runtime starts closed (Host R16). Unreachable cells (wake in Quiet or Closed, hidden
// in Closed, an answer outside Out and Closed) have no row.

const edge = () => import("../../../src/host/edge.ts");

const NOW = 1000;
const C = 5000;

const marked = { marked: true, tickets: [], again: [] };
const ticketed = { marked: false, tickets: ["t9"], again: [] };
const head = { tickets: ["t1"], marks: ["k1"] };
const second = { tickets: ["t2"], marks: ["k2"] };

type PhaseOf = (P: Record<string, (fields?: object) => unknown>) => unknown;

type Row = {
  readonly cell: string;
  readonly from: PhaseOf;
  readonly occasion: (O: Record<string, (fields?: object) => unknown>) => unknown;
  readonly hidden?: boolean;
  readonly tag: "Quiet" | "Marked" | "Out" | "Backoff" | "Closed";
  readonly issues: boolean;
  readonly fields?: Record<string, unknown>;
  readonly answered?: ReadonlyArray<readonly [string, boolean]>;
};

const quiet: PhaseOf = (P) => P.Quiet();
const markedAt =
  (at: number): PhaseOf =>
  (P) =>
    P.Marked({ at, waiting: marked });
const out =
  (
    o: {
      flying?: ReadonlyArray<unknown>;
      waiting?: unknown;
      at?: number;
      hiddenRetried?: boolean;
    } = {},
  ): PhaseOf =>
  (P) =>
    P.Out({
      flying: o.flying ?? [head],
      waiting: o.waiting === undefined ? Option.none() : Option.some(o.waiting),
      at: o.at === undefined ? Option.none() : Option.some(o.at),
      hiddenRetried: o.hiddenRetried ?? false,
    });
const backoff =
  (hiddenRetried = false, waiting: unknown = marked): PhaseOf =>
  (P) =>
    P.Backoff({ until: NOW + C, waiting, hiddenRetried });
const closed: PhaseOf = (P) => P.Closed();

const later = (O: Record<string, (fields?: object) => unknown>) => O.AcceptLater();
const now = (O: Record<string, (fields?: object) => unknown>) => O.AcceptNow({ ticket: "t9" });
const wake = (O: Record<string, (fields?: object) => unknown>) => O.Wake();
const hidden = (O: Record<string, (fields?: object) => unknown>) => O.Hidden();
const shown = (O: Record<string, (fields?: object) => unknown>) => O.Shown();
const landed = (O: Record<string, (fields?: object) => unknown>) => O.HeadLanded();
const refused = (reason: string) => (O: Record<string, (fields?: object) => unknown>) =>
  O.HeadRefused({ reason });
const close = (O: Record<string, (fields?: object) => unknown>) => O.Close();
const pagehide = (O: Record<string, (fields?: object) => unknown>) => O.Pagehide();

const ROWS: ReadonlyArray<Row> = [
  {
    cell: "accept Later, Quiet",
    from: quiet,
    occasion: later,
    tag: "Marked",
    issues: false,
    fields: { at: NOW + C },
  },
  {
    cell: "accept Later, Quiet, hidden",
    from: quiet,
    occasion: later,
    hidden: true,
    tag: "Out",
    issues: true,
  },
  {
    cell: "accept Later, Marked",
    from: markedAt(NOW + 100),
    occasion: later,
    tag: "Marked",
    issues: false,
    fields: { at: NOW + 100 },
  },
  {
    cell: "accept Later, Marked, hidden",
    from: markedAt(NOW + 100),
    occasion: later,
    hidden: true,
    tag: "Out",
    issues: true,
  },
  {
    cell: "accept Later, Out",
    from: out(),
    occasion: later,
    tag: "Out",
    issues: false,
    fields: { at: Option.some(NOW + C) },
  },
  {
    cell: "accept Later, Out, hidden: issued behind the flying batch",
    from: out(),
    occasion: later,
    hidden: true,
    tag: "Out",
    issues: true,
  },
  {
    cell: "accept Later, Backoff",
    from: backoff(),
    occasion: later,
    tag: "Backoff",
    issues: false,
  },
  {
    cell: "accept Later, Backoff, hidden, not hiddenRetried",
    from: backoff(false),
    occasion: later,
    hidden: true,
    tag: "Out",
    issues: true,
    fields: { hiddenRetried: true },
  },
  {
    cell: "accept Later, Backoff, hidden, hiddenRetried",
    from: backoff(true),
    occasion: later,
    hidden: true,
    tag: "Backoff",
    issues: false,
  },
  { cell: "accept Later, Closed", from: closed, occasion: later, tag: "Closed", issues: false },
  { cell: "accept Now, Quiet", from: quiet, occasion: now, tag: "Out", issues: true },
  {
    cell: "accept Now, Marked",
    from: markedAt(NOW + 100),
    occasion: now,
    tag: "Out",
    issues: true,
  },
  {
    cell: "accept Now, Out: waits for the last flying batch",
    from: out(),
    occasion: now,
    tag: "Out",
    issues: false,
  },
  { cell: "accept Now, Backoff", from: backoff(), occasion: now, tag: "Out", issues: true },
  {
    cell: "accept Now, Closed: the ticket is answered false",
    from: closed,
    occasion: now,
    tag: "Closed",
    issues: false,
    answered: [["t9", false]],
  },
  { cell: "wake, Marked", from: markedAt(NOW), occasion: wake, tag: "Out", issues: true },
  {
    cell: "wake, Out: issued behind the flying batch",
    from: out({ waiting: marked, at: NOW }),
    occasion: wake,
    tag: "Out",
    issues: true,
  },
  { cell: "wake, Backoff", from: backoff(), occasion: wake, tag: "Out", issues: true },
  {
    cell: "hidden, Quiet",
    from: quiet,
    occasion: hidden,
    hidden: true,
    tag: "Quiet",
    issues: false,
  },
  {
    cell: "hidden, Marked",
    from: markedAt(NOW + 100),
    occasion: hidden,
    hidden: true,
    tag: "Out",
    issues: true,
  },
  {
    cell: "hidden, Out with waiting",
    from: out({ waiting: marked, at: NOW + C }),
    occasion: hidden,
    hidden: true,
    tag: "Out",
    issues: true,
  },
  {
    cell: "hidden, Out with none waiting",
    from: out(),
    occasion: hidden,
    hidden: true,
    tag: "Out",
    issues: false,
  },
  {
    cell: "hidden, Backoff, not hiddenRetried",
    from: backoff(false),
    occasion: hidden,
    hidden: true,
    tag: "Out",
    issues: true,
    fields: { hiddenRetried: true },
  },
  {
    cell: "hidden, Backoff, hiddenRetried",
    from: backoff(true),
    occasion: hidden,
    hidden: true,
    tag: "Backoff",
    issues: false,
  },
  { cell: "shown, Quiet", from: quiet, occasion: shown, tag: "Quiet", issues: false },
  {
    cell: "shown, Marked",
    from: markedAt(NOW + 100),
    occasion: shown,
    tag: "Marked",
    issues: false,
  },
  { cell: "shown, Out", from: out(), occasion: shown, tag: "Out", issues: false },
  { cell: "shown, Backoff", from: backoff(), occasion: shown, tag: "Backoff", issues: false },
  { cell: "shown, Closed", from: closed, occasion: shown, tag: "Closed", issues: false },
  {
    cell: "head landed, others flying",
    from: out({ flying: [head, second] }),
    occasion: landed,
    tag: "Out",
    issues: false,
    answered: [["t1", true]],
    fields: { hiddenRetried: false },
  },
  {
    cell: "head landed, none flying, none waiting",
    from: out(),
    occasion: landed,
    tag: "Quiet",
    issues: false,
    answered: [["t1", true]],
  },
  {
    cell: "head landed, none flying, a ticket waits",
    from: out({ waiting: ticketed }),
    occasion: landed,
    tag: "Out",
    issues: true,
    answered: [["t1", true]],
  },
  {
    cell: "head landed, none flying, its at passed",
    from: out({ waiting: marked, at: NOW }),
    occasion: landed,
    tag: "Out",
    issues: true,
  },
  {
    cell: "head landed, none flying, at ahead, shown",
    from: out({ waiting: marked, at: NOW + C }),
    occasion: landed,
    tag: "Marked",
    issues: false,
    fields: { at: NOW + C },
  },
  {
    cell: "head landed, none flying, at ahead, hidden",
    from: out({ waiting: marked, at: NOW + C }),
    occasion: landed,
    hidden: true,
    tag: "Out",
    issues: true,
  },
  {
    cell: "head landed, Closed: ignored",
    from: closed,
    occasion: landed,
    tag: "Closed",
    issues: false,
  },
  {
    cell: "head refused, others flying",
    from: out({ flying: [head, second] }),
    occasion: refused("failed"),
    tag: "Out",
    issues: false,
    answered: [["t1", false]],
    fields: { at: Option.some(NOW + C) },
  },
  {
    cell: "head refused, none flying, a ticket waits",
    from: out({ waiting: ticketed }),
    occasion: refused("failed"),
    tag: "Out",
    issues: true,
    answered: [["t1", false]],
    fields: { hiddenRetried: false },
  },
  {
    cell: "head refused, none flying, hidden, not hiddenRetried",
    from: out(),
    occasion: refused("failed"),
    hidden: true,
    tag: "Out",
    issues: true,
    fields: { hiddenRetried: true },
  },
  {
    cell: "head refused, none flying, shown",
    from: out(),
    occasion: refused("failed"),
    tag: "Backoff",
    issues: false,
    fields: { until: NOW + C },
  },
  {
    cell: "head refused, none flying, hidden, hiddenRetried",
    from: out({ hiddenRetried: true }),
    occasion: refused("failed"),
    hidden: true,
    tag: "Backoff",
    issues: false,
  },
  {
    cell: "head refused quota, none flying, shown: a refusal like any other",
    from: out(),
    occasion: refused("quota"),
    tag: "Backoff",
    issues: false,
    fields: { until: NOW + C },
  },
  {
    cell: "head refused aborted, none flying, shown: a refusal like any other",
    from: out(),
    occasion: refused("aborted"),
    tag: "Backoff",
    issues: false,
    fields: { until: NOW + C },
  },
  {
    cell: "head refused, Closed: ignored",
    from: closed,
    occasion: refused("failed"),
    tag: "Closed",
    issues: false,
  },
  {
    cell: "head refused closed: the edge closes and every ticket is answered false",
    from: out({ flying: [head, second], waiting: ticketed }),
    occasion: refused("closed"),
    tag: "Closed",
    issues: false,
    answered: [
      ["t1", false],
      ["t2", false],
      ["t9", false],
    ],
  },
  {
    cell: "head refused fenced: the edge closes and every ticket is answered false",
    from: out({ waiting: ticketed }),
    occasion: refused("fenced"),
    tag: "Closed",
    issues: false,
    answered: [
      ["t1", false],
      ["t9", false],
    ],
  },
  {
    cell: "pagehide, Quiet",
    from: quiet,
    occasion: pagehide,
    hidden: true,
    tag: "Quiet",
    issues: false,
  },
  {
    cell: "pagehide, Marked",
    from: markedAt(NOW + 100),
    occasion: pagehide,
    hidden: true,
    tag: "Out",
    issues: true,
  },
  {
    cell: "pagehide, Out with waiting: issued behind the flying batch",
    from: out({ waiting: marked, at: NOW + C }),
    occasion: pagehide,
    hidden: true,
    tag: "Out",
    issues: true,
  },
  {
    cell: "pagehide, Out with none waiting",
    from: out(),
    occasion: pagehide,
    hidden: true,
    tag: "Out",
    issues: false,
  },
  {
    cell: "pagehide, Backoff, not hiddenRetried",
    from: backoff(false),
    occasion: pagehide,
    hidden: true,
    tag: "Out",
    issues: true,
  },
  {
    cell: "pagehide, Backoff, hiddenRetried: the death issues what the hidden row would not",
    from: backoff(true),
    occasion: pagehide,
    hidden: true,
    tag: "Out",
    issues: true,
  },
  {
    cell: "pagehide, Closed",
    from: closed,
    occasion: pagehide,
    hidden: true,
    tag: "Closed",
    issues: false,
  },
  { cell: "close, Quiet", from: quiet, occasion: close, tag: "Closed", issues: false },
  {
    cell: "close, Marked with a ticket",
    from: (P) => P.Marked({ at: NOW + C, waiting: ticketed }),
    occasion: close,
    tag: "Closed",
    issues: false,
    answered: [["t9", false]],
  },
  {
    cell: "close, Out: flying and waiting tickets false",
    from: out({ waiting: ticketed }),
    occasion: close,
    tag: "Closed",
    issues: false,
    answered: [
      ["t1", false],
      ["t9", false],
    ],
  },
  {
    cell: "close, Backoff with a ticket",
    from: backoff(false, ticketed),
    occasion: close,
    tag: "Closed",
    issues: false,
    answered: [["t9", false]],
  },
];

const stepOf = async (row: Row) => {
  const { EdgePhase, Occasion, transition } = await edge();

  return transition(row.from(EdgePhase), row.occasion(Occasion), {
    hidden: row.hidden ?? false,
    now: NOW,
    interval: C,
  });
};

describe("a batch issued behind carries the flying batches' marks (Host I9; the committed prefix)", () => {
  it("Host I9: a hidden accept in Out issues a batch whose marks include the flying head's, so a refused head never leaves its keys out of a later landed batch", async () => {
    const { EdgePhase, Occasion, transition } = await edge();
    const result = transition(out()(EdgePhase), later(Occasion), {
      hidden: true,
      now: NOW,
      interval: C,
    });

    expect(
      Option.map(result.issue, (w: { readonly again: ReadonlyArray<string> }) => [...w.again]),
    ).toEqual(Option.some(["k1"]));
  });
});

describe("the edge's table (Host R6; the edge algorithm)", () => {
  for (const row of ROWS)
    it(`Host R6: ${row.cell} goes ${row.tag}${row.issues ? " and issues" : ""}`, async () => {
      const result = await stepOf(row);

      expect(result.phase._tag).toBe(row.tag);
      expect(Option.isSome(result.issue)).toBe(row.issues);

      for (const [name, value] of Object.entries(row.fields ?? {}))
        expect((result.phase as Record<string, unknown>)[name]).toEqual(value);

      if (row.answered !== undefined)
        expect([...result.answered].map(([t, ok]) => [t, ok]).toSorted()).toEqual(
          [...row.answered].toSorted(),
        );
    });

  it("Host I20: no row leaves Out with a waiting batch that has no ticket and no at", async () => {
    const broken: Array<string> = [];

    for (const row of ROWS) {
      const { phase } = await stepOf(row);

      if (phase._tag !== "Out") continue;
      const waiting = phase.waiting as Option.Option<{ readonly tickets: ReadonlyArray<string> }>;

      if (
        Option.exists(waiting, (w) => w.tickets.length === 0) &&
        Option.isNone(phase.at as Option.Option<number>)
      )
        broken.push(row.cell);
    }

    expect(broken).toEqual([]);
  });
});

import { Data, Option } from "effect";
import type { StorageReason } from "../core/catalog.ts";

/**
 * What waits for the next batch: whether a step marked records, the tickets of commits awaiting a
 * save, and the keys of refused batches to capture again. Never empty in a phase that holds one.
 */
export type Waiting = {
  readonly marked: boolean;
  readonly tickets: ReadonlyArray<string>;
  readonly again: ReadonlyArray<string>;
};

/**
 * One batch in flight: the tickets it answers, the keys it carries, and whether its capture ran,
 * so its keys are all known.
 */
export type Carried = {
  readonly tickets: ReadonlyArray<string>;
  readonly marks: ReadonlyArray<string>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a batch the table issues is not captured yet; only the capture's own occasion sets it
  readonly captured?: boolean;
};

/**
 * The persistence edge's one phase, each holding only what is pending in it.
 *
 * **Details**
 *
 * `Marked` waits for its one due time `at`; `Out` has batches in flight, in issue order, and what
 * waits behind them with its due time; `Backoff` waits out a refusal until `until`; `Closed`
 * writes nothing again. `hiddenRetried` says a hidden page already skipped this run of refusals'
 * backoff once.
 */
export type EdgePhase = Data.TaggedEnum<{
  Quiet: {};
  Marked: { at: number; waiting: Waiting };
  Out: {
    flying: ReadonlyArray<Carried>;
    waiting: Option.Option<Waiting>;
    at: Option.Option<number>;
    hiddenRetried: boolean;
  };
  Backoff: { until: number; waiting: Waiting; hiddenRetried: boolean };
  Closed: {};
}>;

/**
 * Constructors and matchers for {@link EdgePhase}.
 */
export const EdgePhase = Data.taggedEnum<EdgePhase>();

/**
 * What happens to the edge: a step's marks due later, a commit's ticket, the due time, the page
 * hidden, shown or going away, the head batch's answer, a captured batch's keys, and the services'
 * end.
 */
export type Occasion = Data.TaggedEnum<{
  AcceptLater: {};
  AcceptNow: { ticket: string };
  Wake: {};
  Hidden: {};
  Shown: {};
  Pagehide: {};
  HeadLanded: {};
  HeadRefused: { reason: StorageReason };
  Capturing: {};
  Captured: { marks: ReadonlyArray<string> };
  Close: {};
}>;

/**
 * Constructors and matchers for {@link Occasion}.
 */
export const Occasion = Data.taggedEnum<Occasion>();

/**
 * What the page and clock are when an occasion happens: whether the page is hidden, the instant,
 * and the capture interval.
 */
export type Page = { readonly hidden: boolean; readonly now: number; readonly interval: number };

/**
 * One step of the edge: its next phase, the batch it issues, if any, and each ticket it answers.
 */
export type Stepped = {
  readonly phase: EdgePhase;
  readonly issue: Option.Option<Waiting>;
  readonly answered: ReadonlyArray<readonly [string, boolean]>;
};

const nothing: Waiting = { marked: false, tickets: [], again: [] };

/**
 * Two key lists as one, each key once, in first-seen order.
 */
export const union = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) => [
  ...new Set([...a, ...b]),
];

// RETURN_TYPE: a Waiting, its arrays joined.
const join = (a: Waiting, b: Partial<Waiting>): Waiting => ({
  marked: a.marked || (b.marked ?? false),
  tickets: [...a.tickets, ...(b.tickets ?? [])],
  again: union(a.again, b.again ?? []),
});

// RETURN_TYPE: the Stepped contract every row of the table gives.
const stay = (phase: EdgePhase): Stepped => ({ phase, issue: Option.none(), answered: [] });

// Issues what waits as one batch behind the flying ones; it carries their marks too, so a refused
// head never leaves the store holding a later batch's keys without its own.
// RETURN_TYPE: the Stepped contract every row of the table gives.
const issue = (
  waiting: Waiting,
  flying: ReadonlyArray<Carried>,
  hiddenRetried: boolean,
): Stepped => {
  const carried = union(
    flying.flatMap((f) => f.marks),
    waiting.again,
  );

  const issued = { ...waiting, again: carried };

  return {
    phase: EdgePhase.Out({
      flying: [...flying, { tickets: waiting.tickets, marks: carried, captured: false }],
      waiting: Option.none(),
      at: Option.none(),
      hiddenRetried,
    }),
    issue: Option.some(issued),
    answered: [],
  };
};

// Every ticket a phase holds, answered false: the edge writes nothing again.
// RETURN_TYPE: the Stepped contract every row of the table gives.
const closing = (tickets: ReadonlyArray<string>): Stepped => ({
  phase: EdgePhase.Closed(),
  issue: Option.none(),
  answered: tickets.map((t) => [t, false] as const),
});

const ticketsOf = (phase: EdgePhase) =>
  EdgePhase.$match(phase, {
    Quiet: () => [],
    Marked: ({ waiting }) => waiting.tickets,
    Out: ({ flying, waiting }) => [
      ...flying.flatMap((f) => f.tickets),
      ...Option.match(waiting, { onNone: () => [], onSome: (w) => w.tickets }),
    ],
    Backoff: ({ waiting }) => waiting.tickets,
    Closed: () => [],
  });

type Out = Extract<EdgePhase, { readonly _tag: "Out" }>;

// What waits in Out, joined with more.
const waitingIn = (out: Out, more: Partial<Waiting>) =>
  join(
    Option.getOrElse(out.waiting, () => nothing),
    more,
  );

// The head landed, or a waiting batch was issued: what an Out with no batch left in flight does
// with what waits.
// RETURN_TYPE: the Stepped contract every row of the table gives.
const drained = (out: Out, page: Page, retried: boolean): Stepped =>
  Option.match(out.waiting, {
    onNone: () => stay(EdgePhase.Quiet()),
    onSome: (waiting) => {
      const at = Option.getOrElse(out.at, () => page.now + page.interval);

      if (waiting.tickets.length > 0 || at <= page.now || page.hidden)
        return issue(waiting, [], retried);

      return stay(EdgePhase.Marked({ at, waiting }));
    },
  });

// The head batch's answer in Out.
// RETURN_TYPE: the Stepped contract every row of the table gives.
const headLanded = (out: Out, page: Page): Stepped => {
  const [head, ...rest] = out.flying;
  const answered = (head?.tickets ?? []).map((t) => [t, true] as const);

  const left = EdgePhase.Out({ ...out, flying: rest, hiddenRetried: false });

  const due = Option.filter(
    out.waiting,
    () => page.hidden || Option.exists(out.at, (a) => a <= page.now),
  );

  const next =
    rest.length > 0
      ? Option.match(due, {
          onNone: () => stay(left),
          onSome: (waiting) => issueBehind(left, waiting),
        })
      : drained(out, page, false);

  return { ...next, answered: [...answered, ...next.answered] };
};

const emptyWaiting = (waiting: Waiting) =>
  !waiting.marked && waiting.tickets.length === 0 && waiting.again.length === 0;

// With no batch left in flight, what a refusal leaves waiting: a ticket goes at once, a hidden
// page skips the backoff once, else it waits out the backoff.
const afterRefusal = (out: Out, waiting: Waiting, page: Page) => {
  if (emptyWaiting(waiting)) return stay(EdgePhase.Quiet());

  if (waiting.tickets.length > 0) return issue(waiting, [], out.hiddenRetried);

  if (page.hidden && !out.hiddenRetried) return issue(waiting, [], true);

  return stay(
    EdgePhase.Backoff({
      until: page.now + page.interval,
      waiting,
      hiddenRetried: out.hiddenRetried,
    }),
  );
};

// RETURN_TYPE: the Stepped contract every row of the table gives.
const headRefused = (out: Out, reason: StorageReason, page: Page): Stepped => {
  // Both refusals are for good: a retry only parks the tickets.
  if (reason === "closed" || reason === "fenced") return closing(ticketsOf(out));

  const [head, ...rest] = out.flying;
  const answered = (head?.tickets ?? []).map((t) => [t, false] as const);
  const waiting = waitingIn(out, { again: head?.marks ?? [] });

  const at = Option.some(
    Option.match(out.at, {
      onNone: () => page.now + page.interval,
      onSome: (a) => Math.min(a, page.now + page.interval),
    }),
  );

  if (rest.length > 0)
    return {
      phase: EdgePhase.Out({
        ...out,
        flying: rest,
        waiting: emptyWaiting(waiting) ? Option.none() : Option.some(waiting),
        at: emptyWaiting(waiting) ? Option.none() : at,
      }),
      issue: Option.none(),
      answered,
    };

  return { ...afterRefusal(out, waiting, page), answered };
};

/**
 * Whether an Out phase has room for a batch behind its head: while the head is out, at most one
 * batch is out behind it.
 *
 * **Details**
 *
 * A later issue waits, its marks joined to what waits, so the one capture that issues next carries
 * every earlier mark; memory is bounded by the state, not by how long a batch hangs. With no room,
 * nothing is due until the head lands.
 */
export const roomBehind = (out: Pick<Out, "flying">) => out.flying.length < 2;

// An issue behind the flying batches when there is room; else what waits stays, to go when the
// flying batches land.
// RETURN_TYPE: the Stepped contract every row of the table gives.
const issueBehind = (out: Out, waiting: Waiting): Stepped =>
  roomBehind(out)
    ? issue(waiting, out.flying, out.hiddenRetried)
    : stay(EdgePhase.Out({ ...out, waiting: Option.some(waiting) }));

// A due time in Out, the earlier of the one it has and `at`.
const earlier = (out: Out, at: number) =>
  Option.some(Option.match(out.at, { onNone: () => at, onSome: (a) => Math.min(a, at) }));

/**
 * The edge's one table: the next phase for an occasion, the batch it issues, and the tickets it
 * answers. Pure; the edge performs the issue and the answers.
 */
// RETURN_TYPE: the Stepped contract every row of the table gives.
export const transition = (phase: EdgePhase, occasion: Occasion, page: Page): Stepped =>
  Occasion.$match(occasion, {
    AcceptLater: () =>
      EdgePhase.$match(phase, {
        Quiet: () =>
          page.hidden
            ? issue({ ...nothing, marked: true }, [], false)
            : stay(
                EdgePhase.Marked({
                  at: page.now + page.interval,
                  waiting: { ...nothing, marked: true },
                }),
              ),
        Marked: ({ at, waiting }) =>
          page.hidden
            ? issue({ ...waiting, marked: true }, [], false)
            : stay(
                EdgePhase.Marked({
                  at: Math.min(at, page.now + page.interval),
                  waiting: { ...waiting, marked: true },
                }),
              ),
        Out: (out) =>
          page.hidden
            ? issueBehind(out, waitingIn(out, { marked: true }))
            : stay(
                EdgePhase.Out({
                  ...out,
                  waiting: Option.some(waitingIn(out, { marked: true })),
                  at: earlier(out, page.now + page.interval),
                }),
              ),
        Backoff: (b) =>
          page.hidden && !b.hiddenRetried
            ? issue({ ...b.waiting, marked: true }, [], true)
            : stay(EdgePhase.Backoff({ ...b, waiting: { ...b.waiting, marked: true } })),
        Closed: () => stay(phase),
      }),
    AcceptNow: ({ ticket }) =>
      EdgePhase.$match(phase, {
        Quiet: () => issue({ ...nothing, tickets: [ticket] }, [], false),
        Marked: ({ waiting }) => issue(join(waiting, { tickets: [ticket] }), [], false),
        // Waits for the last flying batch to land.
        Out: (out) =>
          stay(
            EdgePhase.Out({ ...out, waiting: Option.some(waitingIn(out, { tickets: [ticket] })) }),
          ),
        Backoff: (b) => issue(join(b.waiting, { tickets: [ticket] }), [], b.hiddenRetried),
        Closed: () => closing([ticket]),
      }),
    Wake: () =>
      EdgePhase.$match(phase, {
        Quiet: () => stay(phase),
        Marked: ({ waiting }) => issue(waiting, [], false),
        Out: (out) =>
          Option.match(out.waiting, {
            onNone: () => stay(phase),
            onSome: (waiting) =>
              Option.exists(out.at, (a) => a <= page.now) ? issueBehind(out, waiting) : stay(phase),
          }),
        Backoff: (b) => issue(b.waiting, [], b.hiddenRetried),
        Closed: () => stay(phase),
      }),
    Hidden: () =>
      EdgePhase.$match(phase, {
        Quiet: () => stay(phase),
        Marked: ({ waiting }) => issue(waiting, [], false),
        Out: (out) =>
          Option.match(out.waiting, {
            onNone: () => stay(phase),
            onSome: (waiting) => issueBehind(out, waiting),
          }),
        Backoff: (b) => (b.hiddenRetried ? stay(phase) : issue(b.waiting, [], true)),
        Closed: () => stay(phase),
      }),
    Shown: () => stay(phase),
    // A page's death is its last chance to save: every waiting mark is issued, even in a backoff
    // whose hidden retry is spent.
    Pagehide: () =>
      EdgePhase.$match(phase, {
        Quiet: () => stay(phase),
        Marked: ({ waiting }) => issue(waiting, [], false),
        Out: (out) =>
          Option.match(out.waiting, {
            onNone: () => stay(phase),
            onSome: (waiting) => issue(waiting, out.flying, out.hiddenRetried),
          }),
        Backoff: (b) => issue(b.waiting, [], b.hiddenRetried),
        Closed: () => stay(phase),
      }),
    HeadLanded: () =>
      EdgePhase.$match(phase, {
        Quiet: () => stay(phase),
        Marked: () => stay(phase),
        Out: (out) => headLanded(out, page),
        Backoff: () => stay(phase),
        Closed: () => stay(phase),
      }),
    HeadRefused: ({ reason }) =>
      EdgePhase.$match(phase, {
        Quiet: () => stay(phase),
        Marked: () => stay(phase),
        Out: (out) => headRefused(out, reason, page),
        Backoff: () => stay(phase),
        Closed: () => stay(phase),
      }),
    // A batch's capture is about to run, after the step that issued it: when it is the last one
    // issued, what waits since joins it, as the capture reads every mark there is.
    Capturing: () =>
      EdgePhase.$match(phase, {
        Quiet: () => stay(phase),
        Marked: () => stay(phase),
        Out: (out) => {
          const at = out.flying.findIndex((f) => f.captured !== true);

          return at !== out.flying.length - 1 || Option.isNone(out.waiting)
            ? stay(phase)
            : stay(
                EdgePhase.Out({
                  ...out,
                  flying: out.flying.map((f, n) =>
                    n === at
                      ? Option.match(out.waiting, {
                          onNone: () => f,
                          onSome: (w) => ({
                            ...f,
                            tickets: [...f.tickets, ...w.tickets],
                            marks: union(f.marks, w.again),
                          }),
                        })
                      : f,
                  ),
                  waiting: Option.none(),
                  at: Option.none(),
                }),
              );
        },
        Backoff: () => stay(phase),
        Closed: () => stay(phase),
      }),
    // The keys a batch carries, once its capture wrote them: captures run in issue order, so it
    // is the first batch in flight not captured yet.
    Captured: ({ marks }) =>
      EdgePhase.$match(phase, {
        Quiet: () => stay(phase),
        Marked: () => stay(phase),
        Out: (out) => {
          const at = out.flying.findIndex((f) => f.captured !== true);

          return stay(
            EdgePhase.Out({
              ...out,
              flying: out.flying.map((f, n) =>
                n === at ? { ...f, marks: union(f.marks, marks), captured: true } : f,
              ),
            }),
          );
        },
        Backoff: () => stay(phase),
        Closed: () => stay(phase),
      }),
    Close: () => closing(ticketsOf(phase)),
  });

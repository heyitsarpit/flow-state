import { Clock, Context, Duration, Effect, Option } from "effect";
import type { StorageReason } from "../core/catalog.ts";
import { RuntimeDefaults } from "../core/defaults.ts";
import {
  Due,
  type Mark,
  type Marks,
  type Ticket,
  type TicketId,
  type Write,
} from "../core/world.ts";
import { EdgePhase, Occasion, roomBehind, transition, union, type Waiting } from "./edge-table.ts";
import { Ending, type Owner, sleepUntil } from "./owners/owners.ts";
import { BatchFacts, Host, PageResume, type Platform, type Purpose } from "./host.ts";
import { StorageFailure, type Store } from "./store.ts";

export { EdgePhase, Occasion, transition } from "./edge-table.ts";

export type { Carried, Page, Stepped, Waiting } from "./edge-table.ts";

// RETURN_TYPE: a batch purpose, which the literals alone would widen.
const purposeOf = (tickets: ReadonlyArray<Ticket>): Purpose => {
  if (tickets.some((t) => t.purpose === "capture")) return "capture";

  return tickets.some((t) => t.purpose === "acknowledge") ? "acknowledge" : "flush";
};

const WAKE = "wake";

// The occasions whose issue captures at once: a page hiding or going away, which may freeze next,
// and a wake, already in a task of its own.
const AT_ONCE: ReadonlySet<Occasion["_tag"]> = new Set(["Hidden", "Pagehide", "Wake"]);

/**
 * The persistence edge: it runs the edge's one table over the Runtime's scope, arms its one wake,
 * issues captures and writes their batches in order.
 *
 * **Details**
 *
 * - The core reports when a step's marks are due; an issue runs the core's Capture step, and the
 *   batch it returns is written as one Store write behind any in flight.
 * - Each ticket's answer is passed to `answered`, which runs a step of the core; a ticket whose
 *   batch has nothing to write is answered as landed.
 * - A head refused `closed` or `fenced` closes the edge: `lost` tells the core it runs without
 *   persistence from then on.
 */
export const makeEdge = (
  platform: Platform,
  work: Owner,
  options: {
    readonly captureMs: number;
    readonly store: () => Store["Service"];
    // `now` when the page is going away: the capture cannot wait for a later task.
    readonly capture: (tickets: ReadonlyArray<Ticket>, again: Marks, now: boolean) => void;
    readonly answered: (ticket: TicketId, landed: boolean) => void;
    readonly lost: () => void;
    readonly onPagehide: () => void;
    readonly onPageshow: () => void;
  },
) => {
  const host = Context.get(platform, Host);
  const clock = Context.get(platform, Clock.Clock);

  // The edge's one phase, written only by `step`; the tickets and marks its ids and keys name;
  // how many captures and writes it started, each its own task.
  let phase: EdgePhase = EdgePhase.Quiet();
  let captures = 0;
  const waitingCaptures: Array<Waiting> = [];
  const tickets = new Map<string, Ticket>();
  const marks = new Map<string, Mark>();

  const step = (occasion: Occasion, hidden = host.hidden(), interval = options.captureMs) => {
    const next = transition(phase, occasion, {
      hidden,
      now: clock.currentTimeMillisUnsafe(),
      interval,
    });

    const closed = !EdgePhase.$is("Closed")(phase) && EdgePhase.$is("Closed")(next.phase);
    phase = next.phase;

    for (const [id, landed] of next.answered) {
      const ticket = tickets.get(id);
      tickets.delete(id);

      if (ticket !== undefined) options.answered(ticket.id, landed);
    }

    arm();

    if (closed) options.lost();

    if (Option.isSome(next.issue)) {
      waitingCaptures.push(next.issue.value);

      // A page hiding or going away captures inside its own listener call, as it may freeze
      // next, and a wake in its own task; an issue a step asked for captures in the next host
      // task, after that step.
      if (AT_ONCE.has(occasion._tag)) captureWaiting(!Occasion.$is("Wake")(occasion));
      else {
        captures += 1;
        work.fork(`capture#${String(captures)}`, Effect.yieldNow, (ending) => {
          if (Ending.$is("Done")(ending)) captureWaiting(false);
        });
      }
    }
  };

  // Each issued batch's capture, in issue order. It runs outside a step, so every batch issued
  // before it has been captured, and it carries their keys as they then stand: a refused head
  // never leaves the store holding a later batch's keys without its own.
  const captureWaiting = (now: boolean) => {
    for (
      let issued = waitingCaptures.shift();
      issued !== undefined;
      issued = waitingCaptures.shift()
    ) {
      step(Occasion.Capturing());
      const flying = EdgePhase.$is("Out")(phase) ? phase.flying : [];
      const at = flying.findIndex((f) => f.captured !== true);
      const own = Option.fromUndefinedOr(flying[at]);

      const keys = union(
        flying.slice(0, Math.max(0, at)).flatMap((f) => f.marks),
        union(issued.again, Option.match(own, { onNone: () => [], onSome: (f) => f.marks })),
      );

      options.capture(
        Option.match(own, { onNone: () => issued.tickets, onSome: (f) => f.tickets }).flatMap(
          (id) => Option.toArray(Option.fromUndefinedOr(tickets.get(id))),
        ),
        new Map(
          keys.flatMap((key) =>
            Option.toArray(
              Option.map(Option.fromUndefinedOr(marks.get(key)), (m) => [key, m] as const),
            ),
          ),
        ),
        now,
      );
    }
  };

  // The one wake, at the phase's due time; replaced by the next arm, so a stale one never fires.
  const arm = () => {
    const at = EdgePhase.$match(phase, {
      Quiet: () => Option.none<number>(),
      Marked: ({ at: due }) => Option.some(due),
      // With no room behind the head, the head's answer is the next due time.
      Out: (out) => (roomBehind(out) ? out.at : Option.none<number>()),
      Backoff: ({ until }) => Option.some(until),
      Closed: () => Option.none<number>(),
    });

    Option.match(at, {
      onNone: () => work.cancel(WAKE),
      // A due time already reached wakes in the next host task.
      onSome: (due) =>
        work.fork(
          WAKE,
          due <= clock.currentTimeMillisUnsafe() ? Effect.yieldNow : sleepUntil(clock, due),
          (ending) => {
            if (Ending.$is("Done")(ending)) step(Occasion.Wake());
          },
        ),
    });
  };

  let listening = false;

  // A hidden page captures at once whatever waits; a page going away issues every waiting mark.
  const listen = () => {
    if (listening) return;

    listening = true;
    work.finalize(
      host.onHidden((why) => {
        if (why === "pagehide") options.onPagehide();
        step(why === "pagehide" ? Occasion.Pagehide() : Occasion.Hidden(), true);
      }),
    );
    work.finalize(Context.get(platform, PageResume)(options.onPageshow));
  };

  const answer = (ending: Ending<void>) =>
    Ending.$match(ending, {
      Done: () => step(Occasion.HeadLanded()),
      Failed: ({ error }) => refusal(error instanceof StorageFailure ? error.reason : "failed"),
      Died: () => refusal("failed"),
      // An interrupted write is unanswered, as a hung store is: it may have landed. Its cleanup's
      // failure is its Owner's.
      Interrupted: () => undefined,
    });

  // A refused batch waits at least one default capture interval, so a store that keeps refusing
  // is never retried in a loop, even with `captureMs` at 0.
  const refusal = (reason: StorageReason) =>
    step(
      Occasion.HeadRefused({ reason }),
      host.hidden(),
      Math.max(options.captureMs, Duration.toMillis(RuntimeDefaults.captureInterval)),
    );

  let issued = 0;

  return {
    /**
     * Whether every record a step marked has landed: nothing waiting and nothing in flight.
     */
    settled: () => EdgePhase.$is("Quiet")(phase),
    /**
     * The edge's phase and every key a capture gave it, for the test tooling's cut.
     */
    view: () => ({ phase, issued: new Set(marks.keys()) }),
    /**
     * A step's marks: when they are due, and the tickets refused before any batch.
     */
    accept: (when: Due, refused: ReadonlyArray<TicketId>) => {
      for (const ticket of refused) options.answered(ticket, false);

      Due.$match(when, {
        Later: () => step(Occasion.AcceptLater()),
        // Due now: a mark whose due time is the instant itself.
        Now: () => step(Occasion.AcceptLater(), host.hidden(), 0),
        // A ticket's batch captures every mark there is: it waits behind a batch in flight, as a
        // disposal's last save waits behind a hung one.
        Awaited: ({ tickets: awaited }) => {
          for (const ticket of awaited) {
            tickets.set(ticket.id, ticket);
            step(Occasion.AcceptNow({ ticket: ticket.id }));
          }
        },
      });
    },
    /**
     * A captured batch: its keys join the batch in flight, and it is written as one Store write
     * behind any other; a ticket refused at capture is answered so at once.
     */
    write: (
      writes: ReadonlyArray<Write>,
      captured: Marks,
      carried: ReadonlyArray<Ticket>,
      refused: ReadonlyArray<TicketId>,
    ) => {
      // A ticket its capture refused is answered at once, and never again by its batch.
      for (const ticket of refused) {
        tickets.delete(ticket);
        options.answered(ticket, false);
      }

      for (const [key, mark] of captured) marks.set(key, mark);
      step(Occasion.Captured({ marks: [...captured.keys()] }));

      const head = EdgePhase.$is("Out")(phase) && phase.flying.length === 1;

      if (writes.length === 0 && head) return step(Occasion.HeadLanded());

      issued += 1;
      work.fork(
        `store#${String(issued)}`,
        options
          .store()
          .write(writes.map((w) => ({ key: w.key, value: w.record })))
          .pipe(
            Effect.provideService(BatchFacts, {
              purpose: purposeOf(carried),
              acknowledges: carried.flatMap((t) =>
                t.purpose === "acknowledge" ? [t.attempt] : [],
              ),
            }),
          ),
        answer,
      );
    },
    /**
     * Attaches the host visibility and pagehide listeners onto the Runtime's work Owner once boot
     * begins.
     */
    listen,
    /**
     * The services end: every ticket waiting or in flight is answered false.
     */
    close: () => step(Occasion.Close()),
  };
};

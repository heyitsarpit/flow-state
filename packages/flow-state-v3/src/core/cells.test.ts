import assert from "node:assert/strict";
import { Brand, Option } from "effect";
import { describe, it } from "vite-plus/test";
import { Cue, cell, LaneState, Move, table } from "./cells.ts";
import { attempt } from "./test/ids.ts";
import { type CallId, OwnedBy, Phase, sentBefore, type TicketId } from "./world.ts";

const ticket = Brand.nominal<TicketId>()("ticket-1");

const call = Brand.nominal<CallId>()("call-1");

const head = (phase: Phase, sent = false) => ({
  id: attempt("att-1"),
  input: { tone: "a" },
  retryCount: sent ? 1 : 0,
  owner: OwnedBy.Root(),
  phase,
  progress: Option.none(),
  started: Option.none(),
  claims: [],
});

const phases = {
  Acknowledging: Phase.Acknowledging({ ticket }),
  Unsent: Phase.Unsent(),
  Withdrawing: Phase.Withdrawing({ ticket }),
  Recapturing: Phase.Recapturing({ ticket }),
  Resending: Phase.Resending(),
  OnWire: Phase.OnWire({ call }),
  Cancelling: Phase.Cancelling({ call }),
  Held: Phase.Held(),
  WaitRecord: Phase.WaitRecord(),
};

type StateName = "Idle" | keyof typeof phases;

const states: ReadonlyArray<StateName> = [
  "Idle",
  "Acknowledging",
  "Unsent",
  "Withdrawing",
  "Recapturing",
  "Resending",
  "OnWire",
  "Cancelling",
  "Held",
  "WaitRecord",
];

const stateOf = (name: StateName, sent = false) =>
  name === "Idle"
    ? LaneState.Idle()
    : LaneState.Head({ head: head(phases[name], sent || name === "Held"), queued: 0 });

// A move as the row states it: its tag and the fields the Spec rule fixes.
const shown = (move: Move) =>
  Move.$match(move, {
    Stay: () => "Stay",
    Mint: () => "Mint",
    Decline: ({ why }) => `Decline ${why}`,
    Queue: ({ latest }) => (latest ? "Queue latest" : "Queue"),
    Replace: ({ ended }) => `Replace ${ended._tag}`,
    Displace: ({ owed }) => (owed ? "Displace owed" : "Displace evidence"),
    Become: ({ phase }) => `Become ${phase._tag}`,
    Owe: () => "Owe",
    Withdraw: () => "Withdraw",
    EndUnsent: ({ why }) => `EndUnsent ${why}`,
    Release: () => "Release",
    Interrupt: () => "Interrupt",
    Flush: ({ purpose }) => `Flush ${purpose}`,
    Send: () => "Send",
    Resend: () => "Resend",
    HoldRefused: () => "HoldRefused",
    Yield: () => "Yield",
    StepAside: () => "StepAside",
    Answer: ({ channel, reason, interrupt }) =>
      `Answer ${channel} ${reason}${Option.isSome(interrupt) ? " interrupt" : ""}`,
    Impossible: () => "Impossible",
  });

const allOf = (move: string) => Object.fromEntries(states.map((s) => [s, move]));

// Each row is written from WriteLanes `algorithm` `cell` (the Spec's input on the left, in
// today's cue and move names), for the cells that exist under reject and the cancel policy.
// A Kept row's decline and its let-go on cancel come before the table (WriteLanes R6, R14).
// A WaitRecord head is a never-sent head as Unsent is, except that its turn's end sends nothing.
const waitRecordOf = (row: {
  readonly cue: string;
  readonly expected: Readonly<Record<string, string>>;
}) => (row.cue === "turn-ended" ? "Stay" : (row.expected["Unsent"] ?? "Stay"));

const rows: ReadonlyArray<{
  readonly cue: string;
  readonly of: Cue;
  readonly sent: boolean;
  readonly expected: Record<string, string>;
}> = [
  // commit under reject: Idle mints; every other phase declines NotSent { Rejected } (R7). The
  // Kept row's decline is R6's, before the cell.
  {
    cue: "commit",
    sent: false,
    of: Cue.CommitReject({ input: {}, owner: OwnedBy.Root() }),
    expected: { ...allOf("Decline Rejected"), Idle: "Mint" },
  },
  // commit under latest: Idle mints; Acknowledging and Unsent end the head Superseded and the
  // commit becomes the head; every other phase queues it, ending a queued commit Superseded (R7).
  {
    cue: "commit-latest",
    sent: false,
    of: Cue.CommitLatest({ input: {}, owner: OwnedBy.Root() }),
    expected: {
      ...allOf("Queue latest"),
      Idle: "Mint",
      Acknowledging: "Replace Superseded",
      Unsent: "Replace Superseded",
    },
  },
  // commit under serialize: Idle mints; every other phase appends it to W, however many wait (R7).
  {
    cue: "commit-serialize",
    sent: false,
    of: Cue.CommitSerialize({ input: {}, owner: OwnedBy.Root() }),
    expected: { ...allOf("Queue"), Idle: "Mint" },
  },
  // commit under cancel: Idle mints; Acknowledging and Unsent end the head Superseded;
  // Recapturing, Resending and Held release it; OnWire is interrupted and displaced, its ending
  // evidence; Withdrawing and Cancelling are displaced with their ending owed; the commit mints.
  {
    cue: "commit-cancel",
    sent: false,
    of: Cue.CommitCancel({ input: {}, owner: OwnedBy.Root() }),
    expected: {
      Idle: "Mint",
      Acknowledging: "Replace Superseded",
      Unsent: "Replace Superseded",
      Withdrawing: "Displace owed",
      Recapturing: "Replace Released",
      Resending: "Replace Released",
      OnWire: "Displace evidence",
      Cancelling: "Displace owed",
      Held: "Replace Released",
    },
  },
  // retry: Held owes its re-send; Idle gives NothingToResend and every other phase InFlight, as
  // evidence, with no move (R8).
  {
    cue: "retry",
    sent: false,
    of: Cue.Retry({ owner: OwnedBy.Root() }),
    expected: { ...allOf("Stay"), Held: "Owe" },
  },
  // cancel: Idle nothing; Acknowledging goes Withdrawing; Unsent ends NotSent { Cancelled };
  // Recapturing, Resending and Held are released; OnWire is interrupted; Withdrawing and
  // Cancelling stay (R14). An Idle lane's Kept rows are let go outside the cell (R14).
  {
    cue: "cancel",
    sent: false,
    of: Cue.Cancel(),
    expected: {
      Idle: "Stay",
      Acknowledging: "Withdraw",
      Unsent: "EndUnsent Cancelled",
      Withdrawing: "Stay",
      Recapturing: "Release",
      Resending: "Release",
      OnWire: "Interrupt",
      Cancelling: "Stay",
      Held: "Release",
    },
  },
  // invoked after the turn: Unsent is acknowledged, then sent; Resending is captured, then
  // re-sent (R5, R8; WriteAhead R13); nothing elsewhere.
  {
    cue: "turn-ended",
    sent: false,
    of: Cue.TurnEnded(),
    expected: { ...allOf("Stay"), Unsent: "Flush acknowledge", Resending: "Flush capture" },
  },
  // stored: Acknowledging is sent; Recapturing is re-sent; Withdrawing ends NotSent
  // { Cancelled }; impossible elsewhere.
  {
    cue: "stored",
    sent: false,
    of: Cue.Stored(),
    expected: {
      ...allOf("Impossible"),
      Acknowledging: "Send",
      Withdrawing: "EndUnsent Cancelled",
      Recapturing: "Resend",
    },
  },
  // refused: Acknowledging and Withdrawing end NotSent { StorageFailure }; Recapturing goes Held
  // with unknown { StorageFailure }; impossible elsewhere (WriteAhead R13).
  {
    cue: "refused",
    sent: false,
    of: Cue.Refused(),
    expected: {
      ...allOf("Impossible"),
      Acknowledging: "EndUnsent StorageFailure",
      Withdrawing: "EndUnsent StorageFailure",
      Recapturing: "HoldRefused",
    },
  },
  // answered, in the step the call settles: OnWire owes the call's own ending (a success drops
  // the lane, an unknown holds it); Cancelling owes unknown { Cancelled } (today's; I41's as-is
  // delivery is not built yet); impossible elsewhere (R2, R10).
  {
    cue: "answered-success",
    sent: false,
    of: Cue.Answered({ channel: "success", reason: "success", value: 1, outcome: false }),
    expected: {
      ...allOf("Impossible"),
      OnWire: "Answer success success",
      Cancelling: "Answer unknown Cancelled",
    },
  },
  {
    cue: "answered-outcome-unknown",
    sent: false,
    of: Cue.Answered({
      channel: "unknown",
      reason: "Cancelled",
      value: { why: "api" },
      outcome: true,
    }),
    expected: {
      ...allOf("Impossible"),
      OnWire: "Answer unknown Cancelled",
      Cancelling: "Answer unknown Cancelled",
    },
  },
  // a definite failure after an earlier send of the Attempt is unknown StillUnknown (R2, I36).
  {
    cue: "answered-failure-after-send",
    of: Cue.Answered({ channel: "failure", reason: "CardDeclined", value: 1, outcome: false }),
    sent: true,
    expected: {
      ...allOf("Impossible"),
      OnWire: "Answer unknown StillUnknown",
      Cancelling: "Answer unknown Cancelled",
    },
  },
  // a definite failure of a first send is owed as it is.
  {
    cue: "answered-failure",
    of: Cue.Answered({ channel: "failure", reason: "CardDeclined", value: 1, outcome: false }),
    sent: false,
    expected: {
      ...allOf("Impossible"),
      OnWire: "Answer failure CardDeclined",
      Cancelling: "Answer unknown Cancelled",
    },
  },
  // disposal starts: Acknowledging, Unsent and Withdrawing end NotSent { Disposed };
  // Recapturing and Resending go Held; OnWire, Cancelling, Held and Idle stay (Actors R22).
  {
    cue: "disposal-starts",
    sent: false,
    of: Cue.DisposalStarts(),
    expected: {
      ...allOf("Stay"),
      Acknowledging: "EndUnsent Disposed",
      Unsent: "EndUnsent Disposed",
      Withdrawing: "EndUnsent Disposed",
      Recapturing: "Become Held",
      Resending: "Become Held",
    },
  },
  // the bound passes: OnWire and Cancelling end unknown { Disposed } and are interrupted;
  // nothing elsewhere.
  {
    cue: "bound-passed",
    sent: false,
    of: Cue.BoundPassed(),
    expected: {
      ...allOf("Stay"),
      OnWire: "Answer unknown Disposed interrupt",
      Cancelling: "Answer unknown Disposed interrupt",
    },
  },
  // release on leave (WriteLanes R16): a head on the wire, cancelled or not, steps aside to await
  // its interrupted call, recorded; every other head is released; Idle stays.
  {
    cue: "leave",
    sent: false,
    of: Cue.Leave(),
    expected: {
      ...allOf("Release"),
      Idle: "Stay",
      OnWire: "StepAside",
      Cancelling: "StepAside",
    },
  },
  // a ready domain write behind an unbound hold (EntityStore Q7): the held head yields; every
  // other state stays.
  {
    cue: "yield",
    sent: false,
    of: Cue.Yield(),
    expected: { ...allOf("Stay"), Held: "Yield" },
  },
  // a waiting domain write first in every record queue it joined (EntityStore RecordQueueTable):
  // a WaitRecord head is acknowledged and a retry waiting behind another holder is captured;
  // every other state stays.
  {
    cue: "record-free",
    sent: false,
    of: Cue.RecordFree(),
    expected: { ...allOf("Stay"), WaitRecord: "Flush acknowledge", Resending: "Flush capture" },
  },
].map((row) =>
  row.cue === "record-free"
    ? row
    : { ...row, expected: { ...row.expected, WaitRecord: waitRecordOf(row) } },
);

describe("the write lane's table (WriteLanes algorithm cell)", () => {
  for (const row of rows)
    for (const state of states)
      it(`cell.${state}-${row.cue}`, () => {
        assert.strictEqual(shown(cell(stateOf(state, row.sent), row.of)), row.expected[state]);
      });

  it("every cue of today's table has a row", () => {
    assert.deepStrictEqual(
      [...new Set(rows.map((r) => r.of._tag))].toSorted(),
      Object.keys(table).toSorted(),
    );
  });

  it("Move.Answer preserves outcome=true only on OnWire outcome unknowns, clearing StillUnknown/Cancelling", () => {
    const onWireOutcome = cell(
      stateOf("OnWire", false),
      Cue.Answered({ channel: "unknown", reason: "Cancelled", value: { k: 1 }, outcome: true }),
    );

    assert.equal(Move.$is("Answer")(onWireOutcome) && onWireOutcome.outcome, true);

    const cancellingOutcome = cell(
      stateOf("Cancelling", false),
      Cue.Answered({ channel: "unknown", reason: "Cancelled", value: { k: 1 }, outcome: true }),
    );

    assert.equal(Move.$is("Answer")(cancellingOutcome) && cancellingOutcome.outcome, false);

    const stillUnknown = cell(
      stateOf("OnWire", true),
      Cue.Answered({ channel: "failure", reason: "Declined", value: 1, outcome: false }),
    );

    assert.equal(Move.$is("Answer")(stillUnknown) && stillUnknown.outcome, false);
  });
});

// WriteLanes I36's table, written from its text: an Attempt was sent before when its retryCount
// is above 0, or its head is Held, Recapturing or Resending. Nothing else counts.
const sentBeforeRows: ReadonlyArray<readonly [keyof typeof phases, number, boolean]> = [
  ["Acknowledging", 0, false],
  ["Unsent", 0, false],
  ["Withdrawing", 0, false],
  ["Recapturing", 0, true],
  ["Resending", 0, true],
  ["OnWire", 0, false],
  ["Cancelling", 0, false],
  ["Held", 0, true],
  ["Acknowledging", 1, true],
  ["OnWire", 1, true],
  ["Cancelling", 2, true],
];

describe("sentBefore (WriteLanes I36)", () => {
  for (const [phase, retryCount, expected] of sentBeforeRows)
    it(`sentBefore.${phase}-retryCount-${retryCount}`, () => {
      assert.strictEqual(
        sentBefore({ ...head(phases[phase]), retryCount }),
        expected,
        `a ${phase} head with retryCount ${retryCount} was sent before: ${expected}`,
      );
    });
});

// Operations R16, I27: a call a cancel interrupted ends by its fiber's Exit, so only the
// interruption winning is unknown Cancelled. Inverted until the Cancelling cell delivers a definite
// answer as it is; the rows above that read "Answer unknown Cancelled" on Cancelling flip with it.
// A Story cannot yet put the call's answer in the mailbox ahead of the interrupt.
describe("the definite answer beats the cancel (Operations R16, I27)", () => {
  const answered = (state: LaneState, cue: Cue) => {
    const move = cell(state, cue);

    return Move.$is("Answer")(move) ? `${move.channel} ${move.reason}` : move._tag;
  };

  it.fails("Operations I27: a success answered before the interrupt is owed as a success", () => {
    assert.equal(
      answered(
        stateOf("Cancelling"),
        Cue.Answered({ channel: "success", reason: "success", value: 1, outcome: false }),
      ),
      "success success",
    );
  });

  it.fails("Operations I27: a first send's failure answered first is owed as that failure", () => {
    assert.equal(
      answered(
        stateOf("Cancelling"),
        Cue.Answered({ channel: "failure", reason: "Declined", value: 1, outcome: false }),
      ),
      "failure Declined",
    );
  });

  it.fails("Operations I27: a failure after an unknown send is StillUnknown, as on the wire", () => {
    assert.equal(
      answered(
        stateOf("Cancelling", true),
        Cue.Answered({ channel: "failure", reason: "Declined", value: 1, outcome: false }),
      ),
      "unknown StillUnknown",
    );
  });

  it.fails("Operations I27: the call's own unknown is owed as its own", () => {
    assert.equal(
      answered(
        stateOf("Cancelling"),
        Cue.Answered({ channel: "unknown", reason: "NoResponse", value: {}, outcome: true }),
      ),
      "unknown NoResponse",
    );
  });

  // The displaced call's success writes are applied on `lanes.ts`' displaced settle, which a Story
  // reaches only once frames can order the answer ahead of the interrupt: owed until Story frames.
  it.fails("Operations I27: a displaced Cancelling call that answers success delivers that success", () => {
    assert.equal(
      answered(
        stateOf("Cancelling"),
        Cue.Answered({
          channel: "success",
          reason: "success",
          value: { head: "h1" },
          outcome: false,
        }),
      ),
      "success success",
    );
  });

  it("Operations I27: the interruption winning ends unknown Cancelled", () => {
    assert.equal(
      answered(
        stateOf("Cancelling"),
        Cue.Answered({
          channel: "unknown",
          reason: "Interrupted",
          value: undefined,
          outcome: false,
        }),
      ),
      "unknown Cancelled",
    );
  });
});

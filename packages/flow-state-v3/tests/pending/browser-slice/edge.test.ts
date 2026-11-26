import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { EdgePhase, Occasion, transition } from "../../../src/host/internals.ts";

// The edge's page-death cells a real page reaches (Host R16, R6; I20): the one batch a pagehide
// issues past the bound (a guard: built, never tested), and the empty write a refused tickets-only
// head leaves behind (red).

const page = { hidden: false, now: 1000, interval: 5000 };
const hiddenPage = { ...page, hidden: true };

const head = { tickets: ["t1"], marks: ["k1"] };
const second = { tickets: ["t2"], marks: ["k2"] };
const marked = { marked: true, tickets: [], again: [] };

const full = EdgePhase.Out({
  flying: [head, second],
  waiting: Option.some(marked),
  at: Option.some(6000),
  hiddenRetried: false,
});

const flyingOf = (phase: EdgePhase) => (EdgePhase.$is("Out")(phase) ? phase.flying.length : 0);

describe("a pagehide with two batches in flight and one waiting (Host R16)", () => {
  it("Host R16: the pagehide issues the waiting batch past the bound, so three are in flight", () => {
    const next = transition(full, Occasion.Pagehide(), hiddenPage);

    expect(Option.isSome(next.issue)).toBe(true);
    expect(flyingOf(next.phase)).toBe(3);
  });
});

describe("a refused head that carried only tickets, with another in flight (Host R6, I20)", () => {
  const ticketsOnly = EdgePhase.Out({
    flying: [{ tickets: ["t1"], marks: [] }, second],
    waiting: Option.none(),
    at: Option.none(),
    hiddenRetried: false,
  });

  it("Host I20: nothing waits after the refusal, so no wake is armed for an empty write", () => {
    const next = transition(ticketsOnly, Occasion.HeadRefused({ reason: "quota" }), page);

    expect(next.answered).toEqual([["t1", false]]);
    expect(EdgePhase.$is("Out")(next.phase) && Option.isNone(next.phase.waiting)).toBe(true);
    expect(EdgePhase.$is("Out")(next.phase) && Option.isNone(next.phase.at)).toBe(true);
  });

  it("Host R6: once the other batch lands, no batch is issued that writes nothing", () => {
    const refused = transition(ticketsOnly, Occasion.HeadRefused({ reason: "quota" }), page);
    const landed = transition(refused.phase, Occasion.HeadLanded(), page);
    const woke = transition(landed.phase, Occasion.Wake(), { ...page, now: 7000 });
    const issued = [landed.issue, woke.issue].flatMap(Option.toArray);

    expect(
      issued.filter((w) => !w.marked && w.tickets.length === 0 && w.again.length === 0),
    ).toEqual([]);
  });
});

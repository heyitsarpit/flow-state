import { Duration, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { mainCustomer } from "../../../fixtures/transfers/app.ts";
import { Customer } from "../../../fixtures/transfers/machines/customer.ts";
import { quietStory } from "../../../fixtures/transfers/stories/visibility.ts";
import { EdgePhase, Occasion, transition } from "../../../src/host/internals.ts";
import { Fake } from "../../../src/host/testing/index.ts";
import { RuntimeDefaults } from "../../../src/index.ts";

// The edge's page-death cells a real page reaches (Host R16, R6; I20): the one batch a pagehide
// issues past the bound (table guard + Story), and the empty write a refused tickets-only head
// leaves behind (red).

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

  const CAPTURE = Duration.toMillis(RuntimeDefaults.captureInterval);
  const choose = (account: string) => Customer.E.Choose({ account });

  const withTwoFlyingAndOneWaiting = (id: string) =>
    quietStory(id)
      .world(Fake.storage.hold())
      .send(mainCustomer, choose("acct-1"))
      .advance(Duration.millis(CAPTURE))
      .world(Fake.storage.hold())
      .send(mainCustomer, choose("acct-2"))
      .advance(Duration.millis(CAPTURE))
      .checkpoint("twoFlying")
      .send(mainCustomer, choose("acct-3"))
      .checkpoint("oneWaiting");

  it('Host R16, R5: Story closeTab under inflight "land" issues the waiting 3rd batch beyond the 2-batch bound and lands it', async () => {
    const run = await withTwoFlyingAndOneWaiting("edge/pagehide-two-flying-land")
      .closeTab({ inflight: "land" })
      .run();

    // quietStory commits 1 initial batch before the 2 held inflight batches and 1 waiting batch.
    expect(run.checkpoints.twoFlying.records.batches).toHaveLength(3);
    expect(run.checkpoints.twoFlying.records.batches.map((b) => b.status)).toEqual([
      "landed",
      "held",
      "held",
    ]);
    expect(run.checkpoints.oneWaiting.records.batches).toHaveLength(3);
    expect(run.end.records.batches).toHaveLength(4);
    expect(run.end.records.batches.map((b) => b.status)).toEqual([
      "landed",
      "landed",
      "landed",
      "landed",
    ]);
    expect(run.end.records.stored.get("actor/Bank/Customer/me")).toContain("acct-3");
  });

  it('Host R16, R5, I11: Story closeTab under inflight "abort" issues the waiting 3rd batch and aborts all 3 open batches', async () => {
    const run = await withTwoFlyingAndOneWaiting("edge/pagehide-two-flying-abort")
      .closeTab({ inflight: "abort" })
      .run();

    expect(run.end.records.batches).toHaveLength(4);
    expect(run.end.records.batches.map((b) => b.status)).toEqual([
      "landed",
      "aborted",
      "aborted",
      "aborted",
    ]);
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

    expect(issued).toEqual([]);
  });

  it("Host R6, I20 (rest === 0): when the sole batch is tickets-only and refused with nothing waiting, transition leaves Quiet rather than Backoff and Wake emits no empty batch", () => {
    const singleTicketsOnly = EdgePhase.Out({
      flying: [{ tickets: ["t1"], marks: [] }],
      waiting: Option.none(),
      at: Option.none(),
      hiddenRetried: false,
    });

    const refused = transition(singleTicketsOnly, Occasion.HeadRefused({ reason: "quota" }), page);
    const woke = transition(refused.phase, Occasion.Wake(), { ...page, now: 7000 });

    expect(refused.answered).toEqual([["t1", false]]);
    expect(EdgePhase.$is("Quiet")(refused.phase)).toBe(true);
    expect([refused.issue, woke.issue].flatMap(Option.toArray)).toEqual([]);
  });

  it("Host R6, I20 (rest === 0 on hiddenPage): sole tickets-only refusal while hidden leaves Quiet rather than issuing an empty retry batch", () => {
    const singleTicketsOnly = EdgePhase.Out({
      flying: [{ tickets: ["t1"], marks: [] }],
      waiting: Option.none(),
      at: Option.none(),
      hiddenRetried: false,
    });

    const refused = transition(
      singleTicketsOnly,
      Occasion.HeadRefused({ reason: "quota" }),
      hiddenPage,
    );

    expect(refused.answered).toEqual([["t1", false]]);
    expect(EdgePhase.$is("Quiet")(refused.phase)).toBe(true);
    expect(Option.isNone(refused.issue)).toBe(true);
  });
});

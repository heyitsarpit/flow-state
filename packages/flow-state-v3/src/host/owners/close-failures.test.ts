import assert from "node:assert/strict";
import { Brand, Cause, Effect, Exit, Option, Scope } from "effect";
import { TestClock } from "effect/testing";
import { describe, it } from "vite-plus/test";
import { Due, Mark, type TicketId } from "../../core/world.ts";
import { makeEdge } from "../edge.ts";
import { Host } from "../host.ts";
import { Store } from "../store.ts";
import { tabClock } from "../testing/clock.ts";
import { makeOwner, OwnerRecord } from "./owners.ts";

// An Owner's own failures at its close (Actors R23, I47, I48; Operations I17; Restore R10): its
// Scope's finalizers, its callbacks that throw, and a store write of the edge it owns whose
// cleanup dies, over a tab whose fibers run on `settle`.

const tabOver = () =>
  tabClock(
    Host.of({
      hidden: () => false,
      onHidden: () => () => undefined,
      sessionSeed: "1".padStart(32, "0"),
      digestKey: new Uint8Array(32),
      freezeValues: true,
      workClock: Option.none(),
      report: () => undefined,
    }),
    0,
    () => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a test whose fibers never settle is a broken test
      throw new Error("the close did not settle within 100,000 tasks");
    },
  );

const died = new Error("the cleanup died");

const ticket = Brand.nominal<TicketId>();

// An Effect that never ends on its own; once interrupted it runs `cleanup`.
const hung = <E>(cleanup: Effect.Effect<void, E>) =>
  Effect.onInterrupt(Effect.never, () => cleanup);

// Whether a Cause keeps a cleanup's own failure: its typed error or its defect, the same value.
// FLOW_STATE_ALLOW_UNKNOWN: a cleanup fails with whatever it was given.
const keeps = (cause: Cause.Cause<unknown>, failure: unknown) =>
  cause.reasons.some(
    (r) =>
      (Cause.isFailReason(r) && r.error === failure) ||
      (Cause.isDieReason(r) && r.defect === failure),
  );

describe("an Owner's own Scope (Actors R23, I47, I48)", () => {
  it("Actors R23, I47, I48: an Owner whose own finalizer dies traces its Scope's release as one failed task, judges it once, and its closer hears it", () => {
    const tab = tabOver();
    const records: Array<OwnerRecord> = [];
    // FLOW_STATE_ALLOW_UNKNOWN: a cleanup fails with whatever it threw.
    const judged: Array<Cause.Cause<unknown>> = [];
    // FLOW_STATE_ALLOW_UNKNOWN: a cleanup fails with whatever it threw.
    const heard: Array<Cause.Cause<unknown>> = [];

    // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- the test owns the Owner's parent Scope, which the Owner's close releases from
    const owner = makeOwner(
      Scope.makeUnsafe(),
      () => tab.platform,
      (failure) => void judged.push(failure.cause),
      "work",
      Option.some((record) => void records.push(record)),
    );

    owner.finalize(() => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a finalizer that dies is what this test plants
      throw died;
    });
    owner.stop((found) => void heard.push(...found.map((f) => f.cause)));
    tab.settle();

    const scopeTasks = records.filter((r) => OwnerRecord.$is("Task")(r) && r.key === "scope");

    assert.deepStrictEqual(
      scopeTasks.map((r) => (OwnerRecord.$is("Task")(r) ? [r.phase, r.failed] : [])),
      [
        ["started", false],
        ["Died", true],
      ],
    );
    assert.equal(judged.length, 1, "judged once");
    assert.ok(
      heard.length === 1 && heard.every((cause) => keeps(cause, died)),
      "its closer heard it",
    );
    assert.deepStrictEqual(
      records.flatMap((r) => (OwnerRecord.$is("Report")(r) ? [r.causes] : [])),
      [1],
      "its report counts it",
    );
  });
});

describe("an Owner whose own callbacks throw (Actors R23; Operations I17)", () => {
  // An Owner over a tab with every failure it judged and every failure its closer heard.
  const ownerOver = () => {
    const tab = tabOver();
    // FLOW_STATE_ALLOW_UNKNOWN: a cleanup fails with whatever it threw.
    const judged: Array<Cause.Cause<unknown>> = [];

    // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- the test owns the Owner's parent Scope, which the Owner's close releases from
    const owner = makeOwner(
      Scope.makeUnsafe(),
      () => tab.platform,
      (failure) => void judged.push(failure.cause),
      "work",
      Option.none(),
    );

    return { tab, owner, judged };
  };

  it("Operations I17: a nested Owner whose finalizer dies does not stop the close: the parent's own finalizer still runs, and its closer hears the failure", () => {
    const { tab, owner } = ownerOver();
    const ran: Array<string> = [];
    // FLOW_STATE_ALLOW_UNKNOWN: a cleanup fails with whatever it threw.
    const heard: Array<Cause.Cause<unknown>> = [];

    owner.finalize(() => void ran.push("parent"));
    owner.child("reads").finalize(() => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a finalizer that dies is what this test plants
      throw died;
    });
    owner.stop((found) => void heard.push(...found.map((f) => f.cause)));
    tab.settle();

    assert.deepStrictEqual(ran, ["parent"]);
    assert.ok(
      heard.length === 1 && heard.every((cause) => keeps(cause, died)),
      "its closer heard the nested failure once",
    );
  });

  it("Actors R23: a closer whose hearer throws still ends the close, so a later closer does not wait for ever", () => {
    const { tab, owner } = ownerOver();

    owner.stop(() => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a hearer that throws is what this test plants
      throw died;
    });
    tab.settle();

    const later = Effect.runFork(owner.end(() => undefined));
    tab.settle();

    assert.ok(Option.exists(Option.fromUndefinedOr(later.pollUnsafe()), Exit.isSuccess));
  });

  it("Actors R23: a task whose ending callback throws is judged as a failed cleanup, and the close still ends", () => {
    const { tab, owner, judged } = ownerOver();
    // FLOW_STATE_ALLOW_UNKNOWN: a cleanup fails with whatever it threw.
    const heard: Array<Cause.Cause<unknown>> = [];

    owner.fork("task", Effect.never, () => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- an ending callback that throws is what this test plants
      throw died;
    });
    tab.settle();

    const closing = Effect.runFork(
      owner.end((found) => void heard.push(...found.map((f) => f.cause))),
    );

    tab.settle();

    assert.ok(Option.exists(Option.fromUndefinedOr(closing.pollUnsafe()), Exit.isSuccess));
    assert.ok(
      heard.length === 1 && heard.every((cause) => keeps(cause, died)) && judged.length === 1,
      "the throw is judged once and heard by the closer",
    );
  });
});

describe("a store write interrupted at the close (Restore R10, Actors R23)", () => {
  it("Actors R23: a store write whose interrupt cleanup dies is never answered as refused, so no lane hears that a write which may have landed was not sent", () => {
    const tab = tabOver();

    // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- the test owns the edge's Scope, which its Owner closes
    const work = makeOwner(
      Scope.makeUnsafe(),
      () => tab.platform,
      () => undefined,
      "work",
      Option.none(),
    );

    const answers: Array<boolean> = [];
    // FLOW_STATE_ALLOW_UNKNOWN: a cleanup fails with whatever it threw.
    const heard: Array<Cause.Cause<unknown>> = [];

    const edge = makeEdge(tab.platform, work, {
      captureMs: 0,
      store: () =>
        Store.of({
          load: Effect.succeed(new Map()),
          write: () => hung(Effect.die(died)),
          clear: Effect.void,
        }),
      capture: () => undefined,
      answered: (_, landed) => void answers.push(landed),
      lost: () => undefined,
      onPagehide: () => undefined,
      onPageshow: () => undefined,
    });

    edge.write(
      [{ key: "k", record: Option.some("v") }],
      new Map(),
      [{ id: ticket("t1"), purpose: "flush" }],
      [],
    );
    tab.settle();
    work.stop((found) => void heard.push(...found.map((f) => f.cause)));
    tab.settle();

    assert.deepStrictEqual(answers, []);
    assert.ok(
      heard.length === 1 && heard.every((cause) => keeps(cause, died)),
      "its closer heard the cleanup's failure",
    );
  });
});

describe("a cancel by key (Actors R23; Restore R10)", () => {
  it("Actors R23: a cancel on an Owner interrupts the task under its key in a nested Owner, whose cleanup runs at once", () => {
    const tab = tabOver();
    const cleaned: Array<string> = [];

    // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- the test owns the Owner's parent Scope
    const owner = makeOwner(
      Scope.makeUnsafe(),
      () => tab.platform,
      () => undefined,
      "work",
      Option.none(),
    );

    const nested = owner.child("run 0");

    nested.fork("call/c1", hung(Effect.sync(() => void cleaned.push("c1"))), () => undefined);
    tab.settle();
    owner.cancel("call/c1");
    tab.settle();

    assert.deepStrictEqual(cleaned, ["c1"]);
  });

  it("Restore R10: a store write interrupted while its edge still runs is unanswered, as a hung store is: it may have landed, so its batch stays in flight as captured and no ticket is told it was refused", () => {
    const tab = tabOver();

    // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- the test owns the edge's Scope, which its Owner closes
    const work = makeOwner(
      Scope.makeUnsafe(),
      () => tab.platform,
      () => undefined,
      "work",
      Option.none(),
    );

    const answers: Array<boolean> = [];
    const interrupted: Array<string> = [];

    const edge = makeEdge(tab.platform, work, {
      captureMs: 0,
      store: () =>
        Store.of({
          load: Effect.succeed(new Map()),
          write: () => hung(Effect.sync(() => void interrupted.push("k"))),
          clear: Effect.void,
        }),
      capture: () => undefined,
      answered: (_, landed) => void answers.push(landed),
      lost: () => undefined,
      onPagehide: () => undefined,
      onPageshow: () => undefined,
    });

    edge.accept(Due.Now(), []);
    tab.settle();
    edge.write(
      [{ key: "k", record: Option.some("v") }],
      new Map([["k", Mark.Entry({ saved: Option.none() })]]),
      [{ id: ticket("t1"), purpose: "flush" }],
      [],
    );
    tab.settle();
    const flying = edge.view().phase;
    work.cancel("store#1");
    tab.settle();
    tab.perform(TestClock.adjust(60_000));

    assert.deepStrictEqual(interrupted, ["k"]);
    assert.deepStrictEqual(answers, []);
    assert.deepStrictEqual(edge.view().phase, flying);
  });
});

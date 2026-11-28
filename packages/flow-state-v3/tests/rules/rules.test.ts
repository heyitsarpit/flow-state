import { Brand, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { checkout } from "../../fixtures/shop/app.ts";
import { shopStory } from "../../fixtures/shop/stories/usual.ts";
import { general, me } from "../../fixtures/chat/grown-app.ts";
import { Thread } from "../../fixtures/chat/machines/thread.ts";
import { Uploads } from "../../fixtures/chat/server/uploads.ts";
import { composerStory } from "../../fixtures/chat/stories/fragments.ts";
import { cancelClient, latestClient, serializeClient } from "../../fixtures/lanes/app.ts";
import { Cancel, Latest, Serialize } from "../../fixtures/lanes/machines/clients.ts";
import { lanesStory } from "../../fixtures/lanes/stories/usual.ts";
import { Git } from "../../fixtures/services/git/server/git.ts";
import { lostThenReload } from "../../fixtures/transfers/stories/usual.ts";
import type { ActorKey, AttemptId, RuntimeCut } from "../../src/host/inspect.ts";
import { Evidence, StepData } from "../../src/host/internals.ts";
import {
  buildRunIndex,
  type Cut,
  Fake,
  type Rule,
  Step,
  type StoryRun,
  type TabOpen as Tab,
} from "../../src/host/testing/index.ts";
import { TraceRecord } from "../../src/host/trace.ts";
import { acknowledgedBeforeSent, answersInOrder } from "./batches.ts";
import { acknowledgedHeardAgain, everyCommitEndsOnce } from "./commits.ts";
import { onlyActorsWithheld, recordKinds } from "./records.ts";
import {
  brokenOf,
  endingChannels,
  endingDeliveredOnce,
  nothingAfterDefinite,
  nothingInvokedDisposing,
  oneIdOneInput,
  publishedOnce,
  publishedPlainData,
} from "./rules.ts";
import { owingRestoredLive } from "./owing.ts";
import { oneStart, ownedRowsSaved } from "./starts.ts";
import { refusedTurnIssueOnly } from "./refusals.ts";
import { mailboxOrder } from "./mailbox.ts";
import { unchangedPartsKept } from "./memory.ts";
import { everyTaskAccounted } from "./owners.ts";

const brokenOfRule = (rule: Rule, run: StoryRun) => rule.broken(run, buildRunIndex(run));

const summaryOfRule = (rule: Rule, run: StoryRun) => brokenOfRule(rule, run).map((b) => b.summary);

const who = { machine: "Checkout/Pay", name: "checkout-1" };

// RETURN_TYPE: the one tab a Story runs in, at an open.
const mainTabAt = (open: number): Tab => ({ name: "main", open });

const attempt = "att-6d61696e3a31-1";

type Placed =
  | { readonly evidence: Evidence; readonly open: number }
  | { readonly write: "landed"; readonly open: number };

// A run whose evidence and writes are the given records, in order, over a real run's end cut.
const crafted = async (records: ReadonlyArray<Placed>, calls: StoryRun["end"]["calls"] = []) => {
  const real = await shopStory("rules/crafted").ensure(checkout).run();

  const events = records.map((r, n) => ({
    sequence: n + 1,
    step: 0,
    now: 0,
    tab: mainTabAt(r.open),
    record:
      "evidence" in r
        ? TraceRecord.Runtime({ evidence: r.evidence })
        : TraceRecord.Write({
            purpose: "flush",
            keys: [`actor/${who.machine}/${who.name}`],
            removes: [],
            acknowledges: [],
            status: r.write,
            reason: Option.none(),
          }),
  }));

  return {
    ...real,
    steps: [],
    checkpoints: {},
    evidence: records.flatMap((r) => ("evidence" in r ? [r.evidence] : [])),
    end: { ...real.end, calls },
    trace: { ...real.trace, storyId: "rules/crafted", events },
  } satisfies StoryRun;
};

const at = (open: number) => (evidence: Evidence) => ({ evidence, open });

const ended = (channel: "success" | "failure" | "unknown", reason: string) =>
  Evidence.Ended({ operation: "pay", attempt: Option.some(attempt), channel, reason, actor: who });

const delivered = Evidence.Delivered({
  operation: "pay",
  attempt: Option.some(attempt),
  event: "Paid",
  actor: who,
});

const published = (memory: Readonly<Record<string, unknown>>, why: "Begin" | "Turn" = "Turn") =>
  Evidence.Published({
    actor: who,
    incarnation: "inc-1",
    why,
    state: "IDLE",
    memory,
    instances: [],
  });

describe("run rules over crafted runs", () => {
  it("Actors I19: one actor's endings heard out of the order they were owed is a breach; in order it is not", async () => {
    const second = "att-6d61696e3a31-2";

    const endedOf = (id: string) =>
      at(1)(
        Evidence.Ended({
          operation: "pay",
          attempt: Option.some(id),
          channel: "success",
          reason: "success",
          actor: who,
        }),
      );

    const heard = (id: string) =>
      at(1)(
        Evidence.Delivered({
          operation: "pay",
          attempt: Option.some(id),
          event: "Paid",
          actor: who,
        }),
      );

    const inOrder = await crafted([
      endedOf(attempt),
      endedOf(second),
      heard(attempt),
      heard(second),
    ]);

    const reversed = await crafted([
      endedOf(attempt),
      endedOf(second),
      heard(second),
      heard(attempt),
    ]);

    expect(brokenOfRule(mailboxOrder, inOrder)).toEqual([]);
    expect(brokenOfRule(mailboxOrder, reversed)).toHaveLength(1);
  });

  it("Turn I30: after a Denied turn, an unchanged memory field republished as a new object is a breach; the same object is not", async () => {
    const list = ["a"];
    const memory = { list };
    const denied = at(1)(Evidence.Denied({ actor: who, event: "Go", reasons: [] }));
    const kept = await crafted([at(1)(published(memory)), denied, at(1)(published(memory))]);

    const copied = await crafted([
      at(1)(published(memory)),
      denied,
      at(1)(published({ list: ["a"] })),
    ]);

    expect(brokenOfRule(unchangedPartsKept, kept)).toEqual([]);
    expect(brokenOfRule(unchangedPartsKept, copied)).toHaveLength(1);
  });

  it("Turn I30: a memory whose every field is the same value is the same object, after any turn", async () => {
    const list = ["a"];
    const moved = at(1)(Evidence.Unhandled({ actor: who, event: "Go" }));
    const copied = await crafted([at(1)(published({ list })), moved, at(1)(published({ list }))]);
    const changed = await crafted([at(1)(published({ list })), at(1)(published({ list: [] }))]);

    expect(brokenOfRule(unchangedPartsKept, copied)).toHaveLength(1);
    expect(summaryOfRule(unchangedPartsKept, copied)[0]).toContain(
      "memory is unchanged but a new object",
    );
    expect(brokenOfRule(unchangedPartsKept, changed)).toEqual([]);
  });

  it("WriteLanes I3: an unsent Attempt's unknown Restored outside its actor's start is a breach; at a start it is not", async () => {
    const restored = ended("unknown", "Restored");
    const outside = await crafted([at(2)(restored)]);
    const atStart = await crafted([at(2)(Evidence.Incarnated({ actor: who })), at(2)(restored)]);

    expect(brokenOfRule(endingChannels, outside)).toHaveLength(1);
    expect(brokenOfRule(endingChannels, atStart)).toEqual([]);
  });

  it("WriteLanes I16: unknown Restored after a delivered success is allowed only in a later open, before the success was saved", async () => {
    const sent = Evidence.Sent({ operation: "pay", attempt });
    const success = [at(1)(sent), at(1)(ended("success", "success")), at(1)(delivered)];

    const restore = [
      at(2)(Evidence.Incarnated({ actor: who })),
      at(2)(ended("unknown", "Restored")),
      at(2)(delivered),
    ];

    const unsaved = await crafted([...success, ...restore]);
    const saved = await crafted([...success, { write: "landed", open: 1 }, ...restore]);

    expect(brokenOfRule(nothingAfterDefinite, unsaved)).toEqual([]);
    expect(brokenOfRule(nothingAfterDefinite, saved)).toHaveLength(1);
  });

  it("WriteLanes I3: after a crash forgot a delivered failure, a later unknown ending of the restored Attempt is not a breach", async () => {
    const sent = Evidence.Sent({ operation: "pay", attempt });

    const run = await crafted([
      at(1)(sent),
      at(1)(ended("failure", "Declined")),
      at(1)(delivered),
      at(2)(Evidence.Incarnated({ actor: who })),
      at(2)(ended("unknown", "Restored")),
      at(2)(delivered),
      at(2)(ended("unknown", "NoResponse")),
      at(2)(delivered),
    ]);

    expect(brokenOfRule(endingChannels, run)).toEqual([]);
  });

  it("WriteLanes I15: a delivered Superseded ending is a breach, since it is recorded as evidence only", async () => {
    const run = await crafted([at(1)(ended("unknown", "Superseded")), at(1)(delivered)]);

    expect(summaryOfRule(endingDeliveredOnce, run).some((b) => b.includes("Superseded"))).toBe(
      true,
    );
  });

  it("Turn I9: two snapshots after one incarnation are a breach", async () => {
    const run = await crafted([
      at(1)(Evidence.Incarnated({ actor: who })),
      at(1)(published({ n: 1 }, "Begin")),
      at(1)(published({ n: 2 }, "Begin")),
    ]);

    expect(brokenOfRule(publishedOnce, run)).toHaveLength(1);
  });

  it("Turn I14: an event's refused turn that mints is a breach", async () => {
    const run = await crafted([
      at(1)(Evidence.Issue({ code: "InvalidTurn", ending: Option.none(), slot: Option.none() })),
      at(1)(
        Evidence.Published({
          actor: who,
          incarnation: "inc-1",
          why: "Other",
          state: "PAYING",
          memory: {},
          instances: [],
        }),
      ),
      at(1)(Evidence.Minted({ operation: "pay", attempt, actor: who, key: {} })),
    ]);

    expect(
      summaryOfRule(refusedTurnIssueOnly, run).map((b) => b.includes("also gave Minted")),
    ).toEqual([true]);
  });

  it("Turn I14: an event's refused turn is judged on its own actor's records, not on another actor's later Minted and Sent", async () => {
    const other = { machine: "Lanes/serialize", name: "serialize-1" };
    const queued = "att-6d61696e3a31-2";

    const run = await crafted([
      at(1)(Evidence.Issue({ code: "InvalidTurn", ending: Option.none(), slot: Option.none() })),
      at(1)(
        Evidence.Published({
          actor: who,
          incarnation: "inc-1",
          why: "Other",
          state: "IDLE",
          memory: {},
          instances: [],
        }),
      ),
      at(1)(Evidence.Minted({ operation: "sync", attempt: queued, actor: other, key: {} })),
      at(1)(Evidence.Sent({ operation: "sync", attempt: queued })),
    ]);

    expect(brokenOfRule(refusedTurnIssueOnly, run)).toEqual([]);
  });

  it("WriteLanes I6: a request carrying an id of an Attempt's shape that was never minted is a breach", async () => {
    const run = await crafted(
      [at(1)(Evidence.Minted({ operation: "pay", attempt, actor: who, key: {} }))],
      [
        {
          server: "Shop",
          endpoint: "confirm",
          input: { key: "att-6d61696e3a31-9" },
          tab: mainTabAt(1),
          step: 0,
          status: "answered",
        },
      ],
    );

    expect(brokenOfRule(oneIdOneInput, run)).toHaveLength(1);
  });
});

describe("run rules over the fake store's batches", () => {
  const batch = (
    step: number,
    answered: Option.Option<number>,
    acknowledges: Array<string> = [],
  ) => {
    const base = {
      tab: mainTabAt(1),
      purpose: acknowledges.length > 0 ? ("acknowledge" as const) : ("flush" as const),
      keys: [`actor/${who.machine}/${who.name}`],
      removes: [],
      acknowledges,
      step,
      answered,
    };

    // The store lands batches in issue order, so a landed batch's place is its issuing step.
    return Option.isSome(answered)
      ? { ...base, status: "landed" as const, landing: step }
      : { ...base, status: "held" as const };
  };

  // A run whose store received the given batches and whose trace is the given events.
  // A run whose store received the given batches and whose fake servers received the given calls,
  // after one Minted report of the Attempt.
  const stored = async (
    batches: ReadonlyArray<ReturnType<typeof batch>>,
    calls: StoryRun["end"]["calls"] = [],
  ) => {
    const real = await shopStory("rules/stored").ensure(checkout).run();

    return {
      ...real,
      evidence: [Evidence.Minted({ operation: "pay", attempt, actor: who, key: {} })],
      end: { ...real.end, calls, records: { ...real.end.records, batches } },
    } satisfies StoryRun;
  };

  it("Host I8: a batch answered while the one issued ahead of it is held, or before its answer, is a breach; one answered at or after it is not", async () => {
    const held = await stored([batch(2, Option.none()), batch(3, Option.some(3))]);
    const early = await stored([batch(2, Option.some(5)), batch(3, Option.some(4))]);
    const inOrder = await stored([batch(2, Option.some(4)), batch(3, Option.some(4))]);

    expect(brokenOfRule(answersInOrder, held)).toHaveLength(1);
    expect(brokenOfRule(answersInOrder, early)).toHaveLength(1);
    expect(brokenOfRule(answersInOrder, inOrder)).toEqual([]);
  });

  it("Host I8: a batch a death's fate lands before one issued ahead of it is a breach, though neither was answered", async () => {
    const fated = (step: number, landing: number) => ({
      ...batch(step, Option.none()),
      status: "landed" as const,
      landing,
    });

    expect(summaryOfRule(answersInOrder, await stored([fated(2, 1), fated(3, 0)]))).toEqual([
      "Host I8: batch 1 of tab main:1 landed before a batch issued ahead of it",
    ]);
    expect(brokenOfRule(answersInOrder, await stored([fated(2, 0), fated(3, 1)]))).toEqual([]);
  });

  it("WriteAhead I15: a request naming a persisted Attempt before its acknowledging batch landed is a breach; after it, not", async () => {
    const sentAt = (step: number) => [
      {
        server: "Shop",
        endpoint: "confirm",
        input: { intentId: "pi1", key: attempt },
        tab: mainTabAt(1),
        step,
        status: "answered" as const,
      },
    ];

    const early = await stored([batch(1, Option.some(5), [attempt])], sentAt(4));
    const late = await stored([batch(1, Option.some(4), [attempt])], sentAt(4));

    expect(brokenOfRule(acknowledgedBeforeSent, early)).toHaveLength(1);
    expect(brokenOfRule(acknowledgedBeforeSent, late)).toEqual([]);
  });

  it("WriteAhead I15: a request whose Attempt rode a batch captured after its mint, which wrote its identity's work record and landed, is no breach though the acknowledgement's own batch had nothing left to write; without that work write it is", async () => {
    const run = await lanesStory("rules/carried-attempt")
      .world(Git.sync.hold())
      .ensure(latestClient)
      .ensure(serializeClient)
      .ensure(cancelClient)
      .send(serializeClient, Serialize.E.RetryCommit({ repo: "flow" }))
      .world(Fake.storage.hold())
      .send(latestClient, Latest.E.CancelCommit({ repo: "" }))
      .world(Fake.storage.hold())
      .send(serializeClient, Serialize.E.Retry({ repo: "flow" }))
      .hide()
      .send(latestClient, Latest.E.Commit({ repo: "flow" }))
      .show()
      .send(cancelClient, Cancel.E.Twice({ repo: "flow" }))
      .send(serializeClient, Serialize.E.Twice({ repo: "flow" }))
      .hide()
      .world(Git.sync.release())
      .world(Fake.storage.release())
      .world(Fake.storage.release())
      .run();

    const batches = run.end.records.batches;
    const minted = run.evidence.flatMap((e) => (Evidence.$is("Minted")(e) ? [e.attempt] : []));

    const unacknowledged = run.end.calls.flatMap((c) =>
      Object.values(c.input).filter(
        (v) =>
          minted.some((a) => a === v) && !batches.some((b) => b.acknowledges.includes(String(v))),
      ),
    );

    const withoutWork = {
      ...run,
      end: {
        ...run.end,
        records: {
          ...run.end.records,
          batches: batches.map((b) => ({
            ...b,
            keys: b.keys.filter((k) => !k.startsWith("work/Lanes/serialize/")),
          })),
        },
      },
    };

    expect(unacknowledged.length > 0).toBe(true);
    expect(brokenOfRule(acknowledgedBeforeSent, run)).toEqual([]);
    expect(brokenOfRule(acknowledgedBeforeSent, withoutWork).length > 0).toBe(true);
  });
});

// A real run with its evidence record `at` repeated `times` times (0 removes it), in its evidence
// and its trace alike, so each record keeps its place.
const repeatedAt = (run: StoryRun, at: number, times: number) => {
  const runtime = run.trace.events.flatMap((e, n) =>
    TraceRecord.$is("Runtime")(e.record) ? [n] : [],
  );

  const n = runtime[at] ?? -1;
  const event = run.trace.events[n];
  const record = run.evidence[at];

  return event === undefined || record === undefined
    ? run
    : ({
        ...run,
        evidence: run.evidence.toSpliced(at, 1, ...Array.from({ length: times }, () => record)),
        trace: {
          ...run.trace,
          events: run.trace.events.toSpliced(n, 1, ...Array.from({ length: times }, () => event)),
        },
      } satisfies StoryRun);
};

// A real run whose end cut is changed by `edit`.
const endedWith = (run: StoryRun, edit: (end: Cut) => Cut) => ({
  ...run,
  end: edit(run.end),
});

const owedRow = (delivery: RuntimeCut["owed"][number]["delivery"]) => ({
  actor: Brand.nominal<ActorKey>()("Transfers/Account/main"),
  operation: "transfer",
  attempt: Option.none<AttemptId>(),
  channel: "success" as const,
  reason: "success",
  delivery,
});

describe("run rules over crafted runs, each rule seen firing", () => {
  it("Actors R10: a row unparked outside a start is a breach; right after its Incarnated it is not", async () => {
    const unparked = Evidence.Unparked({ operation: "pay", attempt: Option.some(attempt) });
    const outside = await crafted([at(1)(unparked)]);
    const started = await crafted([at(1)(Evidence.Incarnated({ actor: who })), at(1)(unparked)]);

    expect(brokenOfRule(oneStart, outside)).toHaveLength(1);
    expect(brokenOfRule(oneStart, started)).toEqual([]);
  });

  it("WriteAhead I20: a Queued row at a cut is a breach; a Kept one is not", async () => {
    const real = await crafted([]);

    const queued = endedWith(real, (end) => ({
      ...end,
      inspection: { ...end.inspection, owed: [owedRow("Queued")] },
    }));

    const kept = endedWith(real, (end) => ({
      ...end,
      inspection: { ...end.inspection, owed: [owedRow("Kept")] },
    }));

    expect(brokenOfRule(ownedRowsSaved, queued)).toHaveLength(1);
    expect(brokenOfRule(ownedRowsSaved, kept)).toEqual([]);
  });

  it("Turn R24: a published memory field that is not plain data is a breach; JSON and a Map are not", async () => {
    const symbol = await crafted([at(1)(published({ tag: Symbol("tag") }))]);
    const plain = await crafted([at(1)(published({ list: ["a"], index: new Map([["a", 1]]) }))]);

    expect(brokenOfRule(publishedPlainData, symbol)).toHaveLength(1);
    expect(brokenOfRule(publishedPlainData, plain)).toEqual([]);
  });

  it("Actors I30: a commit sent from its open's disposeRuntime step on is a breach, and so is a call arriving before its RuntimeDisposed record; a call before or after them is not", async () => {
    const run = await lostThenReload.run();
    expect(brokenOf(run)).toEqual([]);
    const tab = mainTabAt(1);

    const disposing = {
      sequence: 0,
      step: 0,
      now: 0,
      tab,
      record: TraceRecord.Step({ index: 0, step: Step.disposeRuntime({ forget: false }) }),
    };

    const disposed = {
      sequence: 0,
      step: 0,
      now: 0,
      tab,
      record: TraceRecord.Runtime({ evidence: Evidence.RuntimeDisposed() }),
    };

    const traced = (events: StoryRun["trace"]["events"]) => ({
      ...run,
      trace: { ...run.trace, events },
    });

    const firstOpen = run.trace.events.filter(
      (e) => e.tab.open === 1 && TraceRecord.$is("Request")(e.record),
    );

    const sent = run.trace.events.filter(
      (e) =>
        e.tab.open === 1 &&
        TraceRecord.$is("Runtime")(e.record) &&
        Evidence.$is("Sent")(e.record.evidence),
    );

    // Calls after the first open's first turn: a turn may have invoked them.
    const firstTurn = run.trace.events.findIndex(
      (e) =>
        e.tab.open === 1 &&
        TraceRecord.$is("Runtime")(e.record) &&
        Evidence.$is("Turn")(e.record.evidence),
    );

    const afterTurn = firstOpen.filter((e) => run.trace.events.indexOf(e) > firstTurn);

    expect(firstOpen.length > 0 && sent.length > 0 && firstTurn >= 0).toBe(true);
    expect(
      brokenOfRule(nothingInvokedDisposing, traced([disposing, ...run.trace.events])),
    ).toHaveLength(firstOpen.length + sent.length);
    expect(
      brokenOfRule(nothingInvokedDisposing, traced([disposing, disposed, ...run.trace.events])),
    ).toHaveLength(afterTurn.length + sent.length);
    expect(brokenOfRule(nothingInvokedDisposing, run)).toEqual([]);
  });

  it("Actors I30: a read a turn invoked in the step that ends the disposal is a breach though it arrives after RuntimeDisposed; a cleanup's call with no turn since the disposal began is not", async () => {
    const run = await lostThenReload.run();
    expect(brokenOf(run)).toEqual([]);
    const tab = mainTabAt(1);

    const disposing = {
      sequence: 0,
      step: 0,
      now: 0,
      tab,
      record: TraceRecord.Step({ index: 0, step: Step.disposeRuntime({ forget: false }) }),
    };

    const disposed = {
      sequence: 0,
      step: 0,
      now: 0,
      tab,
      record: TraceRecord.Runtime({ evidence: Evidence.RuntimeDisposed() }),
    };

    const traced = (events: StoryRun["trace"]["events"]) => ({
      ...run,
      trace: { ...run.trace, events },
    });

    const turn = run.trace.events
      .filter(
        (e) =>
          e.tab.open === 1 &&
          TraceRecord.$is("Runtime")(e.record) &&
          Evidence.$is("Turn")(e.record.evidence),
      )
      .slice(0, 1);

    const call = run.trace.events
      .filter((e) => e.tab.open === 1 && TraceRecord.$is("Request")(e.record))
      .slice(0, 1);

    expect([turn.length, call.length]).toEqual([1, 1]);
    expect(
      brokenOfRule(nothingInvokedDisposing, traced([disposing, ...turn, disposed, ...call])),
    ).toHaveLength(1);
    expect(brokenOfRule(nothingInvokedDisposing, traced([disposing, disposed, ...call]))).toEqual(
      [],
    );
  });

  it("Actors I30: the calls an upload sent before the disposal began makes once its held chunk is released are its own, no breach; a turn since the disposal began still makes such a call one", async () => {
    const run = await composerStory("rules/upload-out-at-disposal")
      .ensure(me)
      .ensure(general)
      .world(Uploads.chunk.hold())
      .send(general, Thread.E.Attach({ ref: "b", chunks: 3 }))
      .disposeRuntime({ forget: true })
      .world(Uploads.chunk.release())
      .run();

    const begun = run.trace.events.findIndex(
      (e) => TraceRecord.$is("Step")(e.record) && StepData.$is("disposeRuntime")(e.record.step),
    );

    const chunks = run.trace.events.filter(
      (e, n) => n > begun && TraceRecord.$is("Request")(e.record),
    );

    const turn = run.trace.events.filter(
      (e) => TraceRecord.$is("Runtime")(e.record) && Evidence.$is("Turn")(e.record.evidence),
    );

    const events = run.trace.events;

    const turned = {
      ...run,
      trace: {
        ...run.trace,
        events: [...events.slice(0, begun + 1), ...turn.slice(0, 1), ...events.slice(begun + 1)],
      },
    };

    expect(chunks.length > 0 && turn.length > 0).toBe(true);
    expect(brokenOfRule(nothingInvokedDisposing, run)).toEqual([]);
    expect(brokenOfRule(nothingInvokedDisposing, turned)).toHaveLength(chunks.length);
  });

  it("Restore I1: after a reload, an owed row of an identity with an actor record and no incarnation is a breach; with no row, or after a load the store refused, it is not", async () => {
    const real = await crafted([]);
    const reloaded = { ...real, steps: [Step.reload({ reattach: true, inflight: "abort" })] };

    const asleep = endedWith(reloaded, (end) => ({
      ...end,
      inspection: { ...end.inspection, actors: [], owed: [owedRow("Waiting")] },
      records: {
        ...end.records,
        stored: new Map([["actor/Transfers/Account/main", "{}"]]),
      },
    }));

    const nothingOwed = endedWith(asleep, (end) => ({
      ...end,
      inspection: { ...end.inspection, owed: [] },
    }));

    const unloaded = {
      ...asleep,
      trace: {
        ...asleep.trace,
        events: [
          {
            sequence: 1,
            step: 0,
            now: 0,
            tab: mainTabAt(2),
            record: TraceRecord.Step({
              index: 0,
              step: asleep.steps[0] ?? Step.checkpoint({ name: "-" }),
            }),
          },
          {
            sequence: 2,
            step: 0,
            now: 0,
            tab: mainTabAt(2),
            record: TraceRecord.Runtime({
              evidence: Evidence.Reported({
                code: "StorageFailure",
                record: Option.none(),
                reason: "refused",
              }),
            }),
          },
        ],
      },
    };

    expect(brokenOfRule(owingRestoredLive, asleep)).toHaveLength(1);
    expect(brokenOfRule(owingRestoredLive, nothingOwed)).toEqual([]);
    expect(brokenOfRule(owingRestoredLive, unloaded)).toEqual([]);
  });

  it("WriteLanes I27: an Attempt minted twice for one admitted commit is a breach; the run as it ran is not", async () => {
    const run = await lostThenReload.run();
    expect(brokenOf(run)).toEqual([]);
    const minted = run.evidence.findIndex(Evidence.$is("Minted"));

    expect(minted >= 0).toBe(true);
    expect(brokenOfRule(everyCommitEndsOnce, repeatedAt(run, minted, 2))).toHaveLength(1);
    expect(brokenOfRule(everyCommitEndsOnce, run)).toEqual([]);
  });

  it("WriteAhead I17: an acknowledged Attempt no later open hears is a breach; heard as unknown Restored it is not", async () => {
    const run = await lostThenReload.run();
    expect(brokenOf(run)).toEqual([]);

    const restored = run.evidence.findIndex(
      (e) => Evidence.$is("Ended")(e) && e.reason === "Restored",
    );

    expect(restored >= 0).toBe(true);
    expect(brokenOfRule(acknowledgedHeardAgain, repeatedAt(run, restored, 0))).toHaveLength(1);
    expect(brokenOfRule(acknowledgedHeardAgain, run)).toEqual([]);
  });

  it("WriteAhead I17: an acknowledged Attempt a later open hears as notSent Restored is a breach: it may have applied", async () => {
    const run = await lostThenReload.run();
    expect(brokenOf(run)).toEqual([]);

    const restored = run.evidence.findIndex(
      (e) => Evidence.$is("Ended")(e) && e.reason === "Restored",
    );

    const notSent = {
      ...run,
      evidence: run.evidence.map((e, n) =>
        n === restored && Evidence.$is("Ended")(e) ? { ...e, channel: "notSent" as const } : e,
      ),
    };

    expect(restored >= 0).toBe(true);
    expect(brokenOfRule(acknowledgedHeardAgain, notSent)).toHaveLength(1);
  });

  it("Records I2: a stored key of no record kind is a breach; the Runtime's own records are not", async () => {
    const run = await lostThenReload.run();
    expect(brokenOf(run)).toEqual([]);

    const stray = endedWith(run, (end) => ({
      ...end,
      records: { ...end.records, stored: new Map([...end.records.stored, ["stray/x", "{}"]]) },
    }));

    expect(run.end.records.stored.size > 0).toBe(true);
    expect(brokenOfRule(recordKinds, stray)).toHaveLength(1);
    expect(brokenOfRule(recordKinds, run)).toEqual([]);
  });

  it("Records I2: a position's timer with both dueAt and left is a breach; an idle timer is not", async () => {
    const run = await lostThenReload.run();
    expect(brokenOf(run)).toEqual([]);

    const [key, text] = [...run.end.records.stored].find(([k]) => k.startsWith("actor/")) ?? [
      "",
      "{}",
    ];

    // The record with its timers replaced by these, written as canonical text (Codec R2).
    const withTimers = (timers: string) =>
      endedWith(run, (end) => ({
        ...end,
        records: {
          ...end.records,
          stored: new Map([
            ...end.records.stored,
            [
              key,
              text.replace(
                /"schedules":\{[^]*?\},"slots"/u,
                `"schedules":{"ON":{"t":${timers}}},"slots"`,
              ),
            ],
          ]),
        },
      }));

    const both = '{"arming":{"_tag":"Due","armedAt":0,"attempt":0,"dueAt":5,"left":5}}';

    expect(text.includes('"format":9')).toBe(true);
    expect(key.startsWith("actor/")).toBe(true);
    expect(brokenOfRule(recordKinds, withTimers(both))).toHaveLength(1);
    expect(brokenOfRule(recordKinds, withTimers('{"arming":{"_tag":"Idle"}}'))).toEqual([]);
  });

  it("WriteAhead I21: an UnencodableValue withholding a work record is a breach; one withholding an actor record is not", async () => {
    const reported = (record: string) =>
      at(1)(
        Evidence.Reported({
          code: "UnencodableValue",
          record: Option.some(record),
          reason: "withheld: nonFinite at memory.total",
        }),
      );

    const lane = await crafted([reported("work/Transfers/Account/main")]);
    const actor = await crafted([reported("actor/Transfers/Account/main")]);

    expect(brokenOfRule(onlyActorsWithheld, lane)).toHaveLength(1);
    expect(brokenOfRule(onlyActorsWithheld, actor)).toEqual([]);
  });

  it("Actors R23, I47, I48: a report while a task runs, a failed cleanup the report misses, or one with no Issue is a breach; every task ended and heard is not", async () => {
    const real = await shopStory("rules/owners").ensure(checkout).run();

    const task = (n: number, phase: "started" | "Interrupted", failed = false) =>
      TraceRecord.Task({ owner: "work", task: n, key: `call/c${n}`, phase, failed });

    // An Owner's own Scope released as its task `scope`.
    const scope = (owner: string, n: number, phase: "started" | "Died" | "Done", failed = false) =>
      TraceRecord.Task({ owner, task: n, key: "scope", phase, failed });

    const report = (causes: number, owner = "work", parent = Option.none<string>()) =>
      TraceRecord.Report({
        owner,
        parent,
        heardBy: Option.isSome(parent) ? "parent" : "closer",
        causes,
      });

    const issue = TraceRecord.Runtime({
      evidence: Evidence.Issue({
        code: "CleanupFailed",
        ending: Option.none(),
        slot: Option.none(),
      }),
    });

    const traced = (records: ReadonlyArray<TraceRecord>) =>
      ({
        ...real,
        trace: {
          ...real.trace,
          storyId: "rules/owners",
          events: records.map((record, n) => ({
            sequence: n + 1,
            step: 0,
            now: 0,
            tab: mainTabAt(1),
            record,
          })),
        },
      }) satisfies StoryRun;

    const heard = traced([task(0, "started"), task(0, "Interrupted", true), issue, report(1)]);
    const running = traced([task(0, "started"), report(0)]);
    const missed = traced([task(0, "started"), task(0, "Interrupted", true), issue, report(0)]);
    const unseen = traced([task(0, "started"), task(0, "Interrupted", true), report(1)]);
    const twice = traced([task(0, "started"), task(0, "Interrupted"), task(0, "Interrupted")]);

    expect(brokenOfRule(everyTaskAccounted, heard)).toEqual([]);
    expect(brokenOfRule(everyTaskAccounted, running)).toHaveLength(1);
    expect(brokenOfRule(everyTaskAccounted, missed)).toHaveLength(1);
    expect(brokenOfRule(everyTaskAccounted, unseen)).toHaveLength(1);
    expect(brokenOfRule(everyTaskAccounted, twice)).toHaveLength(1);

    // An Owner's own Scope failing: counted from its Task records, never from the report.
    const ownHeard = traced([
      scope("work", 0, "started"),
      scope("work", 0, "Died", true),
      issue,
      report(1),
    ]);

    const ownDropped = traced([
      scope("work", 0, "started"),
      scope("work", 0, "Died", true),
      issue,
      report(0),
    ]);

    expect(brokenOfRule(everyTaskAccounted, ownHeard)).toEqual([]);
    expect(brokenOfRule(everyTaskAccounted, ownDropped)).toHaveLength(1);

    // A nested Owner's causes count again in the report of the parent whose close ended it.
    const child = (causes: number) => report(causes, "work/child", Option.some("work"));

    const nestedHeard = traced([
      scope("work/child", 0, "started"),
      scope("work/child", 0, "Died", true),
      issue,
      child(1),
      scope("work", 0, "started"),
      scope("work", 0, "Done"),
      report(1),
    ]);

    const nestedDropped = traced([
      scope("work/child", 0, "started"),
      scope("work/child", 0, "Died", true),
      issue,
      child(1),
      scope("work", 0, "started"),
      scope("work", 0, "Done"),
      report(0),
    ]);

    expect(brokenOfRule(everyTaskAccounted, nestedHeard)).toEqual([]);
    expect(brokenOfRule(everyTaskAccounted, nestedDropped)).toHaveLength(1);
  });
});

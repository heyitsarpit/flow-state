import { Effect, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { account, bankSetup } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { Bank } from "../../fixtures/transfers/server/bank.ts";
import { BankFake } from "../../fixtures/transfers/server/layer.ts";
import { runRules } from "../../fixtures/rules.ts";
import { imageShared } from "../../fixtures/draft/stories/fragments.ts";
import {
  askThenThinking,
  askWhileThinkingTogether,
} from "../../fixtures/chat/stories/story-words.ts";
import { general } from "../../fixtures/chat/app.ts";
import {
  nextNonePaused,
  nextSkipsPaused,
  showAndWaitTogether,
  showThenWait,
  suspendedExpiry,
} from "../../fixtures/kanban/stories/story-words.ts";
import { toasterStory } from "../../fixtures/kanban/stories/toaster.ts";
import { toaster } from "../../fixtures/kanban/ui-app.ts";
import { Toaster } from "../../fixtures/kanban/machines/toaster.ts";
import { Workspaces } from "../../fixtures/kanban/server/workspace.ts";
import { plain } from "../../fixtures/kanban/stories/toaster.ts";
import { Evidence, TraceRecord } from "../../src/host/internals.ts";
import {
  type Cut,
  forkReloads,
  Step,
  Story,
  type StoryRun,
  turnsOf,
} from "../../src/host/testing/index.ts";

type Trace = StoryRun["trace"];

import { played } from "../rules/played.ts";
import { endingOf } from "./rejection.ts";

// Frames, together and the time words (Stories R19, R20, R21, I24 to I26; Testing O2, O4). Each
// expected value is read from the rule, never from a run.

// The sequence of each ending of `operation` in the trace, in order: a fragment's operation is
// named by its address, so a trait's `putImage` ends as `parts.picture.putImage`.
const endingSequences = (trace: Trace, operation: string) =>
  trace.events.flatMap((e) =>
    TraceRecord.$is("Runtime")(e.record) &&
    Evidence.$is("Ended")(e.record.evidence) &&
    e.record.evidence.operation.split(".").at(-1) === operation
      ? [e.sequence]
      : [],
  );

const toastIds = (cut: Cut) => (cut.read(toaster)?.memory.toasts ?? []).map((t) => t.id);

describe("frames (Stories R19, I24)", () => {
  it("Stories R19: two uploads released in one step are two frames, each caused by its own ending (wrong ending: one frame for both)", async () => {
    const run = await played(imageShared);
    const landed = run.steps.length - 2;
    const inStep = run.frames.filter((f) => f.step === landed);

    const endings = endingSequences(run.trace, "putImage").slice(-2);

    expect(endings).toHaveLength(2);
    expect(inStep.map((f) => f.cause)).toEqual(endings);
  });

  it("Stories R19: a frame's inspection reads its own commit: each actor's snapshot is the one the frame reads, never the run's last (wrong ending: every frame shows the live Runtime)", async () => {
    const run = await played(suspendedExpiry());

    const key = (f: (typeof run.frames)[number]) =>
      f.inspection.actors.find((a) => a.snapshot === f.read(toaster))?.snapshot.memory;

    const shown = run.frames.filter((f) => (f.read(toaster)?.memory.toasts.length ?? 0) > 0);

    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((f) => f.inspection.now === f.now)).toBe(true);
    expect(shown.map(key)).toEqual(shown.map((f) => f.read(toaster)?.memory));
  });

  it("Stories R19: a frame's inspection names its own publication's version and revisions, never the one before (wrong ending: each frame lags one publication)", async () => {
    const run = await played(suspendedExpiry());
    const last = run.frames.at(-1);

    const toasterRow = (cut: {
      readonly actors: ReadonlyArray<{ readonly actor: string; readonly revision: number }>;
    }) => cut.actors.find((a) => a.actor.startsWith("Kanban/Toaster"))?.revision;

    expect(last?.inspection.version).toBe(run.end.inspection.version);
    expect(Option.map(Option.fromUndefinedOr(last), (f) => toasterRow(f.inspection))).toEqual(
      Option.some(toasterRow(run.end.inspection)),
    );
  });

  it("Stories I24: every frame's cause is a trace sequence, causes never decrease, and a step that publishes nothing adds no frame", async () => {
    const run = await played(imageShared);
    const sequences = new Set(run.trace.events.map((e) => e.sequence));
    const causes = run.frames.map((f) => f.cause);

    expect(causes.length).toBeGreaterThan(0);
    expect(causes.every((c) => sequences.has(c))).toBe(true);
    expect(causes).toEqual(causes.toSorted((a, b) => a - b));
    expect(run.frames.filter((f) => f.step === run.steps.length - 3)).toEqual([]);
  });
});

describe("together (Stories R20, I25)", () => {
  it("Stories R20: a control in together changes truth before the question's turn, so the assistant is Busy (wrong ending: it answers)", async () => {
    const together = await played(askWhileThinkingTogether());
    const apart = await played(askThenThinking());

    expect(together.checkpoints.asked.read(general)?.memory.notice).toBe("assistant busy");
    expect(apart.checkpoints.asked.read(general)?.memory.answer).toContain("standup");
  });

  it("Stories R20: a show and five seconds in one together: the show runs at 5 s, so the toast is still showing (wrong ending: it expired)", async () => {
    const together = await played(showAndWaitTogether());
    const apart = await played(showThenWait());

    expect(together.checkpoints.after.now).toBe(5000);
    expect(toastIds(together.checkpoints.after)).toEqual(["a"]);
    expect(toastIds(apart.checkpoints.after)).toEqual([]);
  });

  it("Stories R20: the trace shows one step for the whole together", async () => {
    const run = await played(showAndWaitTogether());

    expect(run.trace.events.filter((e) => TraceRecord.$is("Step")(e.record))).toHaveLength(
      showAndWaitTogether().steps.length,
    );
  });
});

describe("the advance forms (Stories R21, I26)", () => {
  it("Stories R21: advance({ next }) skips the paused toast and lands on the running one's deadline; an hour on, the paused one is still showing (wrong ending: the paused toast expires)", async () => {
    const run = await played(nextSkipsPaused());

    expect(run.checkpoints["b expired"].now).toBe(5000);
    expect(toastIds(run.checkpoints["b expired"])).toEqual(["a"]);
    expect(toastIds(run.checkpoints["an hour on"])).toEqual(["a"]);
  });

  it("Stories R21: with every matching deadline paused, advance({ next }) rejects NoDeadline before time moves", async () => {
    expect(await endingOf(nextNonePaused().run())).toBe("StoryInvalidCommand NoDeadline at 0");
  });

  it("Stories R21: a suspended page's overdue toast expires at the resume instant, 10 s, not at its 5 s deadline", async () => {
    const run = await played(suspendedExpiry());
    const expired = run.frames.filter((f) => f.read(toaster)?.memory.toasts.length === 0);

    expect(toastIds(run.checkpoints.resumed)).toEqual([]);
    expect(expired[0]?.now).toBe(10_000);
  });

  it("Stories R21: advance({ to }) moves to an epoch millisecond; one before now rejects InvalidDuration, as does a negative duration", async () => {
    const run = await played(toasterStory("kanban/to").advance({ to: 2500 }).checkpoint("at"));

    expect(run.checkpoints.at.now).toBe(2500);
    expect(
      await endingOf(
        toasterStory("kanban/to-back").advance("3 seconds").advance({ to: 1000 }).run(),
      ),
    ).toBe("InvalidDuration at 3000");
    expect(await endingOf(toasterStory("kanban/negative").advance(-1).run())).toBe(
      "InvalidDuration at 0",
    );
  });
});

describe("a suspended window's due order (Stories R21; TimeCursor, CallState)", () => {
  const lateBy = (id: string, after: "20 seconds" | "30 seconds" | "40 seconds") =>
    Story.app(bankSetup, { id, fixtures: [BankFake], runRules })
      .ensure(account)
      .world(Bank.transfer.late(after))
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .advance("60 seconds", { suspended: true });

  // The transfer's ending and the time it was recorded at.
  const ended = (trace: Trace) =>
    trace.events.flatMap((e) =>
      TraceRecord.$is("Runtime")(e.record) &&
      Evidence.$is("Ended")(e.record.evidence) &&
      e.record.evidence.operation === "transfer"
        ? [`${e.record.evidence.channel} ${e.record.evidence.reason} at ${String(e.now)}`]
        : [],
    );

  it("Stories R21: an answer due at 20 s comes before the commit's 30 s deadline, both at the resume instant", async () => {
    const run = await played(lateBy("bank/suspended-late-20", "20 seconds"));

    expect(ended(run.trace)).toEqual(["success success at 60000"]);
  });

  it("Stories R21: a commit deadline due at 30 s comes before an answer due at 40 s: TimedOut at the resume instant (wrong ending: success)", async () => {
    const run = await played(lateBy("bank/suspended-late-40", "40 seconds"));

    expect(ended(run.trace)).toEqual(["unknown TimedOut at 60000"]);
  });

  it("Stories R21: due together at 30 s, the commit's deadline, armed first, comes before its own late answer", async () => {
    const run = await played(lateBy("bank/suspended-late-30", "30 seconds"));

    expect(ended(run.trace)).toEqual(["unknown TimedOut at 60000"]);
  });
});

describe("a timer against a late answer in a suspended window (Stories R21; TimeCursor, CallState)", () => {
  it("Stories R21: an archive's answer due at 3 s comes before the toasts' expiry due at 5 s, both at the resume instant (wrong ending: the expiry first)", async () => {
    const run = await played(
      toasterStory("kanban/toaster-suspended-late")
        .world(Workspaces.archive.late("3 seconds"))
        .send(toaster, plain("a"))
        .send(toaster, Toaster.E.Archive({ id: "b", card: "card-1", title: "Card" }))
        .advance("10 seconds", { suspended: true }),
    );

    // Each ending of the archive and each expiry turn, with the time it was recorded at.
    const expiries = new Set<unknown>(turnsOf(run, Toaster.E.Expired));

    const order = run.trace.events.flatMap((e) => {
      if (!TraceRecord.$is("Runtime")(e.record)) return [];

      const { evidence } = e.record;

      if (Evidence.$is("Ended")(evidence) && evidence.operation === "archiveCard")
        return [`archived at ${String(e.now)}`];

      return expiries.has(evidence) ? [`expired at ${String(e.now)}`] : [];
    });

    expect(order[0]).toBe("archived at 10000");
    expect(order.slice(1).every((o) => o === "expired at 10000")).toBe(true);
    expect(order.length).toBeGreaterThan(1);
  });
});

describe("frames survive a fork (Stories R18)", () => {
  it("Stories R18: a fork's frames equal the replay's, and neither is empty", async () => {
    const at = imageShared.steps.length;
    const reload = Step.reload({ reattach: true, inflight: "abort" });
    const forked: Array<ReadonlyArray<number>> = [];

    await Effect.runPromise(
      forkReloads(imageShared, (position, fork) =>
        position === at
          ? fork(reload, []).pipe(
              Effect.map((run) => void forked.push(run.frames.map((f) => f.cause))),
              Effect.orDie,
            )
          : Effect.void,
      ),
    );

    const replay = await imageShared.run({ steps: [...imageShared.steps, reload] });

    expect(forked[0]?.length ?? 0).toBeGreaterThan(0);
    expect(forked[0]).toEqual(replay.frames.map((f) => f.cause));
  });
});

import { describe, expect, it } from "vite-plus/test";
import { imageShared } from "../../../fixtures/draft/stories/fragments.ts";
import {
  askThenThinking,
  askWhileThinkingTogether,
} from "../../../fixtures/chat/pending/story-words.ts";
import { general } from "../../../fixtures/chat/app.ts";
import {
  nextNonePaused,
  nextSkipsPaused,
  showAndWaitTogether,
  showThenWait,
  suspendedExpiry,
} from "../../../fixtures/kanban/pending/story-words.ts";
import { toasterStory } from "../../../fixtures/kanban/stories/toaster.ts";
import { toaster } from "../../../fixtures/kanban/ui-app.ts";
import { Evidence, TraceRecord } from "../../../src/host/internals.ts";
import type { Cut, StoryRun } from "../../../src/host/testing/index.ts";

type Trace = StoryRun["trace"];

import { played } from "../../rules/played.ts";
import { endingOf } from "./rejection.ts";

// Frames, together and the time words (Stories R19, R20, R21, I24 to I26; Testing O2, O4). Each
// expected value is read from the rule, never from a run.

// The sequence of each ending of `operation` in the trace, in order.
const endingSequences = (trace: Trace, operation: string) =>
  trace.events.flatMap((e) =>
    TraceRecord.$is("Runtime")(e.record) &&
    Evidence.$is("Ended")(e.record.evidence) &&
    e.record.evidence.operation === operation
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

import { Data, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../fixtures/rules.ts";
import type { EvidenceOf } from "../../src/host/inspect.ts";
import { Evidence } from "../../src/host/internals.ts";
import {
  buildRunIndex,
  type Rule,
  Step,
  type StoryRun,
  type TabOpen,
} from "../../src/host/testing/index.ts";
import { type TraceEvent, TraceRecord } from "../../src/host/trace.ts";
import { loose } from "../../src/test/loose.ts";

// Synthetic wrong-ending unit tests for all four React run rules in `fixtures/rules.ts`
// (React O2-O5; Host R3, I4; Changes R19, R20, I5, I16; Stories R31, I35, I36).

type Who = { readonly machine: string; readonly name: string };

const TAB: TabOpen = { name: "main", open: 1 };

const PartCauseEnum = Data.taggedEnum<EvidenceOf<"Turn">["parts"][number]["cause"]>();

// RETURN_TYPE: centralizes TraceEvent wrapper so test builders avoid repeated explicit TraceEvent annotations.
const eventAt = (sequence: number, step: number, record: TraceRecord, now = 0): TraceEvent => ({
  sequence,
  step,
  now,
  tab: TAB,
  record,
});

const stepEvent = (sequence: number, step: number, now: number) =>
  eventAt(
    sequence,
    step,
    TraceRecord.Step({ index: step, step: Step.advance({ duration: 0 }) }),
    now,
  );

const turnEvent = (
  sequence: number,
  step: number,
  actor: Who,
  emits: ReadonlyArray<string>,
  now = 0,
) =>
  eventAt(
    sequence,
    step,
    TraceRecord.Runtime({
      evidence: Evidence.Turn({
        actor,
        event: "Go",
        from: "READY",
        to: "READY",
        parts: [
          {
            at: "",
            node: "root",
            target: "self",
            address: "",
            cause: PartCauseEnum.Source(),
            emits,
          },
        ],
        steps: [],
        skipped: [],
        members: [],
      }),
    }),
    now,
  );

const publishedEvent = (
  sequence: number,
  step: number,
  actor: Who,
  why: EvidenceOf<"Published">["why"] = "Turn",
  now = 0,
  state = "READY",
) =>
  eventAt(
    sequence,
    step,
    TraceRecord.Runtime({
      evidence: Evidence.Published({
        actor,
        incarnation: "i1",
        why,
        state,
        memory: {},
        instances: [],
      }),
    }),
    now,
  );

const emittedEvent = (sequence: number, step: number, actor: Who, name: string) =>
  eventAt(
    sequence,
    step,
    TraceRecord.Runtime({
      evidence: Evidence.Emitted({ actor, address: "", name, payload: { text: name } }),
    }),
  );

const commitEvent = (
  sequence: number,
  step: number,
  now: number,
  version: number,
  frame: Option.Option<number>,
  cause: number,
  nowReads: ReadonlyArray<number> = [],
) => eventAt(sequence, step, TraceRecord.Commit({ version, frame, cause, nowReads }), now);

const heardEvent = (
  sequence: number,
  step: number,
  actor: Who,
  name: string,
  handler: number,
  turn: number,
  commit: number,
) =>
  eventAt(
    sequence,
    step,
    TraceRecord.Runtime({
      evidence: Evidence.Heard({
        actor,
        address: "",
        name,
        payload: { text: name },
        handler,
        turn,
        commit,
      }),
    }),
  );

const selectorThrowEvent = (
  sequence: number,
  step: number,
  actor: Who,
  selector: number,
  snapshot: number,
  cached: boolean,
) => eventAt(sequence, step, TraceRecord.SelectorThrow({ actor, selector, snapshot, cached }));

const propsEvent = (sequence: number, step: number, actor: Who, max: number) =>
  eventAt(
    sequence,
    step,
    TraceRecord.Runtime({
      evidence: Evidence.PropsChanged({ actor, props: { value: 1, max } }),
    }),
  );

const incarnatedEvent = (sequence: number, step: number, actor: Who) =>
  eventAt(sequence, step, TraceRecord.Runtime({ evidence: Evidence.Incarnated({ actor }) }));

const finishedEvent = (sequence: number, step: number, actor: Who) =>
  eventAt(sequence, step, TraceRecord.Runtime({ evidence: Evidence.Finished({ actor }) }));

// RETURN_TYPE: typed StoryRun contract over synthetic TraceEvent slices for Rule.broken checks.
const makeSyntheticRun = (events: ReadonlyArray<TraceEvent>): StoryRun => {
  const evidence = events.flatMap((e) =>
    TraceRecord.$is("Runtime")(e.record) ? [e.record.evidence] : [],
  );

  return loose({
    steps: [],
    evidence,
    checkpoints: {},
    end: {
      now: 0,
      inspection: {
        app: "synthetic",
        actors: [],
        writes: [],
        streams: [],
        diagnostics: [],
        issues: [],
        life: "Open",
        store: { pending: false },
      },
      read: () => undefined,
    },
    frames: [],
    tabs: [TAB],
    trace: {
      app: "synthetic",
      story: "synthetic",
      fingerprint: "f",
      seed: Option.none(),
      events,
      end: Option.none(),
      failure: Option.none(),
      cleanup: true,
    },
    disposals: [],
    reports: [],
    payloads: {},
  });
};

const board = { machine: "Kanban/Board", name: "roadmap" };

const stepper = { machine: "Number/Stepper", name: "local-1" };

const pager = { machine: "Search/SearchPage", name: "page" };

const signIn = { machine: "Auth/SignIn", name: "screen" };

const ruleByTag = (tag: string) => runRules.find((r) => r.rule.includes(tag));

const checkRule = (rule: Rule, events: ReadonlyArray<TraceEvent>) => {
  const run = makeSyntheticRun(events);

  return rule.broken(run, buildRunIndex(run));
};

describe("React O2-O5 run rules in fixtures/rules.ts (Stories R31, I35, I36)", () => {
  it("React O3 / I35 (emits after commit): passes valid commit-ordered Heard with numeric handler ordinal, and catches pre-commit, stale commit version, reversed order, duplicate StrictMode, and post-finish calls", () => {
    const rule = ruleByTag("React O3");

    expect(rule).toBeDefined();

    if (rule === undefined) return;

    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        turnEvent(2, 0, board, ["A", "B"]),
        publishedEvent(3, 0, board),
        emittedEvent(4, 0, board, "A"),
        emittedEvent(5, 0, board, "B"),
        commitEvent(6, 0, 0, 1, Option.some(0), 2),
        heardEvent(7, 0, board, "A", 1, 2, 6),
        heardEvent(8, 0, board, "B", 1, 2, 6),
      ]),
    ).toEqual([]);

    // Pre-commit Heard (commit sequence precedes turn sequence).
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        commitEvent(2, 0, 0, 1, Option.none(), 0),
        turnEvent(3, 0, board, ["A"]),
        publishedEvent(4, 0, board),
        emittedEvent(5, 0, board, "A"),
        heardEvent(6, 0, board, "A", 1, 3, 2),
      ]),
    ).not.toEqual([]);

    // Commit happened AFTER turn in trace sequence, yet its publication version < turn's publication.
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        publishedEvent(2, 0, board, "Begin", 0, "INIT"),
        turnEvent(3, 0, board, ["A"]),
        publishedEvent(4, 0, board, "Turn", 0, "READY"),
        emittedEvent(5, 0, board, "A"),
        commitEvent(6, 0, 0, 1, Option.some(0), 2),
        heardEvent(7, 0, board, "A", 1, 3, 6),
      ]),
    ).not.toEqual([]);

    // Reversed emit order within one turn (`B` heard before `A`).
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        turnEvent(2, 0, board, ["A", "B"]),
        publishedEvent(3, 0, board),
        emittedEvent(4, 0, board, "A"),
        emittedEvent(5, 0, board, "B"),
        commitEvent(6, 0, 0, 1, Option.some(0), 2),
        heardEvent(7, 0, board, "B", 1, 2, 6),
        heardEvent(8, 0, board, "A", 1, 2, 6),
      ]),
    ).not.toEqual([]);

    // Duplicate Heard for one handler ordinal on one emit (Strict Mode leak).
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        turnEvent(2, 0, board, ["A"]),
        publishedEvent(3, 0, board),
        emittedEvent(4, 0, board, "A"),
        commitEvent(5, 0, 0, 1, Option.some(0), 2),
        heardEvent(6, 0, board, "A", 1, 2, 5),
        heardEvent(7, 0, board, "A", 1, 2, 5),
      ]),
    ).not.toEqual([]);

    // Post-finish Heard.
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        turnEvent(2, 0, board, ["A"]),
        publishedEvent(3, 0, board),
        emittedEvent(4, 0, board, "A"),
        finishedEvent(5, 0, board),
        commitEvent(6, 0, 0, 2, Option.some(1), 2),
        heardEvent(7, 0, board, "A", 1, 2, 6),
      ]),
    ).not.toEqual([]);

    // Post-RuntimeDisposed Heard.
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        turnEvent(2, 0, board, ["A"]),
        publishedEvent(3, 0, board),
        emittedEvent(4, 0, board, "A"),
        eventAt(5, 0, TraceRecord.Runtime({ evidence: Evidence.RuntimeDisposed() })),
        commitEvent(6, 0, 0, 2, Option.some(1), 2),
        heardEvent(7, 0, board, "A", 1, 2, 6),
      ]),
    ).not.toEqual([]);
  });

  it("React O2 / I36 (props from a render): passes layout PropsChanged after Commit before passive Turn, and catches discarded renders, mount-commit PropsChanged, equal props, and late props", () => {
    const rule = ruleByTag("React O2");

    expect(rule).toBeDefined();

    if (rule === undefined) return;

    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        commitEvent(2, 0, 0, 0, Option.none(), 0),
        incarnatedEvent(3, 0, stepper),
        publishedEvent(4, 0, stepper, "Begin"),
        stepEvent(5, 1, 0),
        commitEvent(6, 1, 0, 1, Option.some(0), 3),
        propsEvent(7, 1, stepper, 1),
        publishedEvent(8, 1, stepper, "Other"),
        turnEvent(9, 1, stepper, []),
      ]),
    ).toEqual([]);

    // Discarded transition queued PropsChanged with no Commit in the step.
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        propsEvent(2, 0, stepper, 2),
        publishedEvent(3, 0, stepper, "Other"),
      ]),
    ).not.toEqual([]);

    // Mount-commit PropsChanged right on initial Incarnated attach commit.
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        commitEvent(2, 0, 0, 0, Option.none(), 0),
        incarnatedEvent(3, 0, stepper),
        publishedEvent(4, 0, stepper, "Begin"),
        propsEvent(5, 0, stepper, 3),
      ]),
    ).not.toEqual([]);

    // Passive effect Turn ran BEFORE PropsChanged in the same commit.
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        incarnatedEvent(2, 0, stepper),
        publishedEvent(3, 0, stepper, "Begin"),
        commitEvent(4, 0, 0, 1, Option.some(0), 2),
        stepEvent(5, 1, 0),
        commitEvent(6, 1, 0, 1, Option.some(0), 2),
        turnEvent(7, 1, stepper, []),
        propsEvent(8, 1, stepper, 1),
      ]),
    ).not.toEqual([]);

    // Equal PropsChanged twice in a row.
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        commitEvent(2, 0, 0, 1, Option.some(0), 0),
        propsEvent(3, 0, stepper, 5),
        publishedEvent(4, 0, stepper, "Other"),
        stepEvent(5, 1, 0),
        commitEvent(6, 1, 0, 2, Option.some(1), 0),
        propsEvent(7, 1, stepper, 5),
      ]),
    ).not.toEqual([]);
  });

  it("React O5 / I36 (selector failure cache): passes one uncached throw and cached retries per snapshot plus distinct inline selectors, and catches uncached rerun on same (selector, snapshot)", () => {
    const rule = ruleByTag("React O5");

    expect(rule).toBeDefined();

    if (rule === undefined) return;

    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        selectorThrowEvent(2, 0, pager, 1, 10, false),
        stepEvent(3, 1, 0),
        selectorThrowEvent(4, 1, pager, 1, 10, true),
        // Inline closure allocates selector ordinal 2 on unchanged snapshot 10: permitted.
        selectorThrowEvent(5, 1, pager, 2, 10, false),
        stepEvent(6, 2, 0),
        selectorThrowEvent(7, 2, pager, 1, 11, false),
      ]),
    ).toEqual([]);

    // Same stable selector ordinal re-executed uncached on the same (selector, snapshot) pair.
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        selectorThrowEvent(2, 0, pager, 1, 10, false),
        stepEvent(3, 1, 0),
        selectorThrowEvent(4, 1, pager, 1, 10, false),
      ]),
    ).not.toEqual([]);
  });

  it("React O4 / I36 (useNow virtual clock): passes commits with Option<number> frame and nowReads matching virtual clock now, and catches wall-clock or stale ticks", () => {
    const rule = ruleByTag("React O4");

    expect(rule).toBeDefined();

    if (rule === undefined) return;

    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        turnEvent(2, 0, signIn, []),
        publishedEvent(3, 0, signIn),
        commitEvent(4, 0, 0, 1, Option.some(0), 2, [0]),
        stepEvent(5, 1, 10_000),
        commitEvent(6, 1, 10_000, 1, Option.none(), 0, [10_000]),
      ]),
    ).toEqual([]);

    // Wall-clock reading recorded at virtual clock t=0.
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        commitEvent(2, 0, 0, 1, Option.none(), 0, [1_700_000_000_000]),
      ]),
    ).not.toEqual([]);

    // Stale reading after virtual clock moved to 10_000ms.
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 10_000),
        commitEvent(2, 0, 10_000, 1, Option.none(), 0, [0]),
      ]),
    ).not.toEqual([]);

    // Mid-step tick at 1000ms inside 0->1500ms step passes, while stale 0 at 500ms fails.
    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        stepEvent(2, 1, 0),
        commitEvent(3, 1, 1500, 1, Option.none(), 0, [1000]),
      ]),
    ).toEqual([]);

    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        stepEvent(2, 1, 500),
        commitEvent(3, 1, 500, 1, Option.none(), 0, [0]),
      ]),
    ).not.toEqual([]);

    // Non-default tab Commit shares world stepStartNow across Step events when unfrozen.
    const secondTabCommit = {
      ...commitEvent(3, 1, 1500, 1, Option.none(), 0, [1000]),
      tab: { name: "second", open: 1 },
    };

    expect(checkRule(rule, [stepEvent(1, 0, 0), stepEvent(2, 1, 0), secondTabCommit])).toEqual([]);

    expect(
      checkRule(rule, [
        stepEvent(1, 0, 0),
        stepEvent(2, 1, 500),
        { ...commitEvent(3, 1, 500, 1, Option.none(), 0, [0]), tab: { name: "second", open: 1 } },
      ]),
    ).not.toEqual([]);
  });
});

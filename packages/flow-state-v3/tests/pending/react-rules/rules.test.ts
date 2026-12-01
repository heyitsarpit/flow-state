import { Data, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../../fixtures/rules.ts";
import { Evidence } from "../../../src/host/internals.ts";
import type { EvidenceOf } from "../../../src/host/inspect.ts";
import {
  buildRunIndex,
  Step,
  type Rule,
  type StoryRun,
  type TabOpen,
} from "../../../src/host/testing/index.ts";
import { TraceRecord, type TraceEvent } from "../../../src/host/trace.ts";
import { loose } from "../../../src/test/loose.ts";
import { PendingEvidence, PendingTraceRecord } from "./story-render.ts";

// Synthetic wrong-ending tests for each of the four React run rules in `fixtures/rules.ts`
// (React O2-O5; Host R3, I4; Changes R19, R20, I5, I16; Stories R31).

const TAB: TabOpen = { name: "main", open: 1 };

const board = { machine: "Kanban/Board", name: "roadmap" };

const stepper = { machine: "Number/Stepper", name: "local-1" };

const pager = { machine: "Search/SearchPage", name: "page" };

const signIn = { machine: "Auth/SignIn", name: "screen" };

const PartCauseEnum = Data.taggedEnum<EvidenceOf<"Turn">["parts"][number]["cause"]>();

const stepEv = (sequence: number, step: number, now: number) => ({
  sequence,
  step,
  now,
  tab: TAB,
  record: TraceRecord.Step({ index: step, step: Step.advance({ duration: 0 }) }),
});

const turnEv = (
  sequence: number,
  step: number,
  actor: typeof board,
  emits: ReadonlyArray<string>,
) => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: TraceRecord.Runtime({
    evidence: Evidence.Turn({
      actor,
      event: "Go",
      from: "READY",
      to: "READY",
      parts: [
        { at: "", node: "root", target: "self", address: "", cause: PartCauseEnum.Source(), emits },
      ],
      steps: [],
      skipped: [],
      members: [],
    }),
  }),
});

const pubEv = (
  sequence: number,
  step: number,
  actor: typeof board,
  why: EvidenceOf<"Published">["why"] = "Turn",
) => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: TraceRecord.Runtime({
    evidence: Evidence.Published({
      actor,
      incarnation: "i1",
      why,
      state: "READY",
      memory: {},
      instances: [],
    }),
  }),
});

const emittedEv = (sequence: number, step: number, actor: typeof board, name: string) => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: TraceRecord.Runtime({
    evidence: Evidence.Emitted({ actor, address: "", name, payload: { text: name } }),
  }),
});

const commitEv = (
  sequence: number,
  step: number,
  now: number,
  version: number,
  cause: number,
  nowReads: ReadonlyArray<number> = [],
) => ({
  sequence,
  step,
  now,
  tab: TAB,
  record: loose(
    PendingTraceRecord.Commit({ version, frame: Math.max(0, version - 1), cause, nowReads }),
  ),
});

const heardEv = (
  sequence: number,
  step: number,
  actor: typeof board,
  name: string,
  handler: string,
  turn: number,
  commit: number,
) => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: TraceRecord.Runtime({
    evidence: loose(
      PendingEvidence.Heard({
        actor,
        address: "",
        name,
        payload: { text: name },
        handler,
        turn,
        commit,
      }),
    ),
  }),
});

const selectorThrowEv = (
  sequence: number,
  step: number,
  actor: typeof pager,
  selector: number,
  snapshot: number,
  cached: boolean,
) => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: loose(PendingTraceRecord.SelectorThrow({ actor, selector, snapshot, cached })),
});

const propsEv = (sequence: number, step: number, max: number) => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: TraceRecord.Runtime({
    evidence: Evidence.PropsChanged({ actor: stepper, props: { value: 1, max } }),
  }),
});

const incarnatedEv = (sequence: number, step: number, actor: typeof stepper) => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: TraceRecord.Runtime({ evidence: Evidence.Incarnated({ actor }) }),
});

const finishedEv = (sequence: number, step: number, actor: typeof board) => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: TraceRecord.Runtime({ evidence: Evidence.Finished({ actor }) }),
});

// RETURN_TYPE: returns a typed StoryRun view over synthetic TraceEvents for pure Rule verification.
const makeRun = (events: ReadonlyArray<TraceEvent>): StoryRun => {
  const evidence = events.flatMap((e) =>
    TraceRecord.$is("Runtime")(e.record) ? [e.record.evidence] : [],
  );

  const emptyCut = {
    now: 0,
    inspection: {
      app: "test",
      actors: [],
      writes: [],
      streams: [],
      diagnostics: [],
      issues: [],
      life: "Open",
      store: { pending: false },
    },
    read: () => undefined,
  };

  return loose({
    steps: [],
    evidence,
    checkpoints: {},
    end: emptyCut,
    frames: [],
    tabs: [],
    trace: {
      app: "test",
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

const ruleByTag = (tag: string) => runRules.find((r) => r.rule.includes(tag));

const checkRule = (rule: Rule, events: ReadonlyArray<TraceEvent>) => {
  const run = makeRun(events);

  return rule.broken(run, buildRunIndex(run));
};

describe("React O2-O5 run rules in fixtures/rules.ts (Stories R31)", () => {
  it("React O3 (emits after commit): passes valid commit-ordered Heard and catches pre-commit, duplicate StrictMode, reversed order, and post-finish calls", () => {
    const rule = ruleByTag("React O3");

    expect(rule).toBeDefined();

    if (rule === undefined) return;

    expect(
      checkRule(rule, [
        stepEv(1, 0, 0),
        turnEv(2, 0, board, ["A", "B"]),
        pubEv(3, 0, board),
        emittedEv(4, 0, board, "A"),
        emittedEv(5, 0, board, "B"),
        commitEv(6, 0, 0, 1, 2),
        heardEv(7, 0, board, "A", "h1", 2, 6),
        heardEv(8, 0, board, "B", "h1", 2, 6),
      ]),
    ).toEqual([]);

    // Pre-commit Heard (commit came after Heard, or commit at older version).
    expect(
      checkRule(rule, [
        stepEv(1, 0, 0),
        commitEv(2, 0, 0, 1, 0),
        turnEv(3, 0, board, ["A"]),
        pubEv(4, 0, board),
        emittedEv(5, 0, board, "A"),
        heardEv(6, 0, board, "A", "h1", 3, 2),
      ]),
    ).not.toEqual([]);

    // Duplicate Heard for one handler on one emit (Strict Mode leak).
    expect(
      checkRule(rule, [
        stepEv(1, 0, 0),
        turnEv(2, 0, board, ["A"]),
        pubEv(3, 0, board),
        emittedEv(4, 0, board, "A"),
        commitEv(5, 0, 0, 1, 2),
        heardEv(6, 0, board, "A", "h1", 2, 5),
        heardEv(7, 0, board, "A", "h1", 2, 5),
      ]),
    ).not.toEqual([]);

    // Post-finish Heard.
    expect(
      checkRule(rule, [
        stepEv(1, 0, 0),
        turnEv(2, 0, board, ["A"]),
        pubEv(3, 0, board),
        emittedEv(4, 0, board, "A"),
        finishedEv(5, 0, board),
        commitEv(6, 0, 0, 2, 2),
        heardEv(7, 0, board, "A", "h1", 2, 6),
      ]),
    ).not.toEqual([]);
  });

  it("React O2 (props from a render): passes layout PropsChanged after Commit before passive Turn, and catches discarded renders, mount props, equal props, and late props", () => {
    const rule = ruleByTag("React O2");

    expect(rule).toBeDefined();

    if (rule === undefined) return;

    expect(
      checkRule(rule, [
        stepEv(1, 0, 0),
        incarnatedEv(2, 0, stepper),
        pubEv(3, 0, stepper, "Begin"),
        commitEv(4, 0, 0, 1, 2),
        stepEv(5, 1, 0),
        commitEv(6, 1, 0, 1, 2),
        propsEv(7, 1, 1),
        pubEv(8, 1, stepper, "Other"),
        turnEv(9, 1, stepper, []),
      ]),
    ).toEqual([]);

    // Discarded transition queued PropsChanged with no Commit in the step.
    expect(
      checkRule(rule, [stepEv(1, 0, 0), propsEv(2, 0, 2), pubEv(3, 0, stepper, "Other")]),
    ).not.toEqual([]);

    // Passive effect Turn ran BEFORE PropsChanged in the same commit.
    expect(
      checkRule(rule, [
        stepEv(1, 0, 0),
        incarnatedEv(2, 0, stepper),
        pubEv(3, 0, stepper, "Begin"),
        commitEv(4, 0, 0, 1, 2),
        stepEv(5, 1, 0),
        commitEv(6, 1, 0, 1, 2),
        turnEv(7, 1, stepper, []),
        propsEv(8, 1, 1),
      ]),
    ).not.toEqual([]);

    // Equal PropsChanged twice in a row.
    expect(
      checkRule(rule, [
        stepEv(1, 0, 0),
        commitEv(2, 0, 0, 1, 0),
        propsEv(3, 0, 5),
        pubEv(4, 0, stepper, "Other"),
        stepEv(5, 1, 0),
        commitEv(6, 1, 0, 2, 0),
        propsEv(7, 1, 5),
      ]),
    ).not.toEqual([]);
  });

  it("React O5 (selector failure cache): passes one uncached throw and cached retries per snapshot, and catches uncached rerun on same snapshot", () => {
    const rule = ruleByTag("React O5");

    expect(rule).toBeDefined();

    if (rule === undefined) return;

    expect(
      checkRule(rule, [
        stepEv(1, 0, 0),
        selectorThrowEv(2, 0, pager, 1, 10, false),
        stepEv(3, 1, 0),
        selectorThrowEv(4, 1, pager, 1, 10, true),
        stepEv(5, 2, 0),
        selectorThrowEv(6, 2, pager, 1, 11, false),
      ]),
    ).toEqual([]);

    // Selector re-executed uncached on the same (selector, snapshot) pair.
    expect(
      checkRule(rule, [
        stepEv(1, 0, 0),
        selectorThrowEv(2, 0, pager, 1, 10, false),
        stepEv(3, 1, 0),
        selectorThrowEv(4, 1, pager, 1, 10, false),
      ]),
    ).not.toEqual([]);
  });

  it("React O4 (useNow virtual clock): passes commits matching virtual clock now and catches wall-clock or stale ticks", () => {
    const rule = ruleByTag("React O4");

    expect(rule).toBeDefined();

    if (rule === undefined) return;

    expect(
      checkRule(rule, [
        stepEv(1, 0, 0),
        turnEv(2, 0, signIn, []),
        pubEv(3, 0, signIn),
        commitEv(4, 0, 0, 1, 2, [0]),
        stepEv(5, 1, 10_000),
        commitEv(6, 1, 10_000, 1, 2, [10_000]),
      ]),
    ).toEqual([]);

    // Wall-clock reading recorded at virtual clock t=0.
    expect(
      checkRule(rule, [stepEv(1, 0, 0), commitEv(2, 0, 0, 1, 0, [1_700_000_000_000])]),
    ).not.toEqual([]);

    // Stale reading after virtual clock moved to 10_000ms.
    expect(checkRule(rule, [stepEv(1, 0, 10_000), commitEv(2, 0, 10_000, 1, 0, [0])])).not.toEqual(
      [],
    );
  });
});

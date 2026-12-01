import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../../fixtures/rules.ts";
import { buildRunIndex, type Rule } from "../../../src/host/testing/index.ts";
import type { TraceEvent } from "../../../src/host/trace.ts";
import {
  commitEvent,
  emittedEvent,
  finishedEvent,
  heardEvent,
  incarnatedEvent,
  makeSyntheticRun,
  propsEvent,
  publishedEvent,
  selectorThrowEvent,
  stepEvent,
  turnEvent,
} from "./story-render.ts";

// Synthetic wrong-ending unit tests for all four React run rules in `fixtures/rules.ts`
// (React O2-O5; Host R3, I4; Changes R19, R20, I5, I16; Stories R31, I35, I36).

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
        publishedEvent(2, 0, board, "Begin"),
        turnEvent(3, 0, board, ["A"]),
        publishedEvent(4, 0, board),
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
  });
});

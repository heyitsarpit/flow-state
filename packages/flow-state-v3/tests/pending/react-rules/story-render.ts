import { Data, Option, Predicate, type Schema } from "effect";
import type * as React from "react";
import type { EvidenceOf } from "../../../src/host/inspect.ts";
import { Evidence } from "../../../src/host/internals.ts";
import { Step, type StoryRun, type TabOpen } from "../../../src/host/testing/index.ts";
import { TraceRecord, type TraceEvent } from "../../../src/host/trace.ts";
import { loose } from "../../../src/test/loose.ts";

/**
 * Options for a Story `render` step (Stories R31): omit for an urgent commit, or `{ transition: true }`
 * to schedule the render inside React `startTransition`.
 */
export type RenderOptions = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a transition render: absent for an urgent render (Stories R31)
  readonly transition?: true;
};

type RenderWord<S> = {
  readonly render: {
    (element: React.ReactElement): S;
    (element: React.ReactElement, options: RenderOptions): S;
  };
};

// RETURN_TYPE: preserves the Story builder type S while exercising real Story.render once built.
const isRenderable = <S extends { readonly steps: ReadonlyArray<Step> }>(
  story: S,
): story is S & RenderWord<S> => "render" in story && Predicate.isFunction(story.render);

/**
 * Invokes `story.render(element, options)` at runtime so pending Story tests call the real step once
 * built and fail red today because `render` is absent on `Story` / `MachineStory`.
 */
// RETURN_TYPE: preserves S so checkpoint literals remain intact on chained pending calls.
export const renderStep = <S extends { readonly steps: ReadonlyArray<Step> }>(
  story: S,
  element: React.ReactElement,
  options: RenderOptions = {},
): S => {
  if (isRenderable(story)) {
    return options.transition === true ? story.render(element, options) : story.render(element);
  }

  return loose(
    (() => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- pending check: fails red today until Story.render is built
      throw new Error("Story.render is not built");
    })(),
  );
};

/**
 * Shape of `Evidence.Heard` expected once built (Stories R31).
 */
export type PendingHeardRecord = {
  readonly _tag: "Heard";
  readonly actor: { readonly machine: string; readonly name: string };
  readonly address: string;
  readonly name: string;
  readonly payload: Readonly<Record<string, Schema.Json>>;
  readonly handler: number;
  readonly turn: number;
  readonly commit: number;
};

/**
 * Shape of `TraceRecord.Commit` expected once built (Stories R31).
 */
export type PendingCommitRecord = {
  readonly _tag: "Commit";
  readonly version: number;
  readonly frame: Option.Option<number>;
  readonly cause: number;
  readonly nowReads: ReadonlyArray<number>;
};

/**
 * Shape of `TraceRecord.SelectorThrow` expected once built (Stories R31).
 */
export type PendingSelectorThrowRecord = {
  readonly _tag: "SelectorThrow";
  readonly actor: { readonly machine: string; readonly name: string };
  readonly selector: number;
  readonly snapshot: number;
  readonly cached: boolean;
};

type Who = { readonly machine: string; readonly name: string };

type PendingEvidence = Data.TaggedEnum<{
  Heard: {
    actor: Who;
    address: string;
    name: string;
    payload: Readonly<Record<string, Schema.Json>>;
    handler: number;
    turn: number;
    commit: number;
  };
}>;

const PendingEvidence = Data.taggedEnum<PendingEvidence>();

type PendingTraceRecord = Data.TaggedEnum<{
  Commit: {
    version: number;
    frame: Option.Option<number>;
    cause: number;
    nowReads: ReadonlyArray<number>;
  };
  SelectorThrow: {
    actor: Who;
    selector: number;
    snapshot: number;
    cached: boolean;
  };
}>;

const PendingTraceRecord = Data.taggedEnum<PendingTraceRecord>();

const isHeardRecord = (
  ev: Evidence | { readonly _tag: string } | PendingHeardRecord,
): ev is PendingHeardRecord => PendingEvidence.$is("Heard")(ev);

const isCommitRecord = (
  rec: TraceRecord | { readonly _tag: string } | PendingCommitRecord,
): rec is PendingCommitRecord => PendingTraceRecord.$is("Commit")(rec);

const isSelectorThrowRecord = (
  rec: TraceRecord | { readonly _tag: string } | PendingSelectorThrowRecord,
): rec is PendingSelectorThrowRecord => PendingTraceRecord.$is("SelectorThrow")(rec);

/**
 * Extracts `Heard` records from a `StoryRun`'s trace events before `Heard` is on `Evidence`.
 */
// RETURN_TYPE: preserves ReadonlyArray<PendingHeardRecord> across pending tests.
export const heardOf = (run: StoryRun): ReadonlyArray<PendingHeardRecord> =>
  run.trace.events.flatMap((event) => {
    if (!TraceRecord.$is("Runtime")(event.record)) return [];

    const ev: { readonly _tag: string } = event.record.evidence;

    return isHeardRecord(ev) ? [ev] : [];
  });

/**
 * Extracts `PropsChanged` records from a `StoryRun`'s trace events across any typed `StoryRun`.
 */
export const propsChangedOf = (run: StoryRun) =>
  run.trace.events.flatMap((event) =>
    TraceRecord.$is("Runtime")(event.record) && Evidence.$is("PropsChanged")(event.record.evidence)
      ? [event.record.evidence]
      : [],
  );

/**
 * Extracts `SelectorThrow` records from a `StoryRun`'s trace events before `SelectorThrow` lands.
 */
// RETURN_TYPE: preserves ReadonlyArray<PendingSelectorThrowRecord> across pending tests.
export const selectorThrowsOf = (run: StoryRun): ReadonlyArray<PendingSelectorThrowRecord> =>
  run.trace.events.flatMap((event) => {
    const rec: { readonly _tag: string } = event.record;

    return isSelectorThrowRecord(rec) ? [rec] : [];
  });

/**
 * Extracts `Commit` records from a `StoryRun`'s trace events before `Commit` lands on `TraceRecord`.
 */
// RETURN_TYPE: preserves ReadonlyArray<PendingCommitRecord> across pending tests.
export const commitsOf = (run: StoryRun): ReadonlyArray<PendingCommitRecord> =>
  run.trace.events.flatMap((event) => {
    const rec: { readonly _tag: string } = event.record;

    return isCommitRecord(rec) ? [rec] : [];
  });

/**
 * Checks whether a `TraceView` includes an event whose `kind` matches `target`.
 */
export const traceHasKind = (
  view: { readonly events: ReadonlyArray<{ readonly kind: string }> },
  target: "commit" | "heard" | "selectorThrow",
) => view.events.some((event) => String(event.kind) === target);

// Synthetic trace event constructors isolated here so rule tests stay typed without scattered `loose`.
const TAB: TabOpen = { name: "main", open: 1 };

const PartCauseEnum = Data.taggedEnum<EvidenceOf<"Turn">["parts"][number]["cause"]>();

/**
 * Builds a synthetic `TraceEvent` wrapping a `TraceRecord.Step` advance entry.
 */
// RETURN_TYPE: typed TraceEvent for pure rule verification.
export const stepEvent = (sequence: number, step: number, now: number): TraceEvent => ({
  sequence,
  step,
  now,
  tab: TAB,
  record: TraceRecord.Step({ index: step, step: Step.advance({ duration: 0 }) }),
});

/**
 * Builds a synthetic `TraceEvent` wrapping an `Evidence.Turn`.
 */
// RETURN_TYPE: typed TraceEvent for pure rule verification.
export const turnEvent = (
  sequence: number,
  step: number,
  actor: Who,
  emits: ReadonlyArray<string>,
  now = 0,
): TraceEvent => ({
  sequence,
  step,
  now,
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

/**
 * Builds a synthetic `TraceEvent` wrapping an `Evidence.Published`.
 */
// RETURN_TYPE: typed TraceEvent for pure rule verification.
export const publishedEvent = (
  sequence: number,
  step: number,
  actor: Who,
  why: EvidenceOf<"Published">["why"] = "Turn",
  now = 0,
): TraceEvent => ({
  sequence,
  step,
  now,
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

/**
 * Builds a synthetic `TraceEvent` wrapping an `Evidence.Emitted`.
 */
// RETURN_TYPE: typed TraceEvent for pure rule verification.
export const emittedEvent = (
  sequence: number,
  step: number,
  actor: Who,
  name: string,
): TraceEvent => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: TraceRecord.Runtime({
    evidence: Evidence.Emitted({ actor, address: "", name, payload: { text: name } }),
  }),
});

/**
 * Builds a synthetic `TraceEvent` wrapping a `TraceRecord.Commit`.
 */
// RETURN_TYPE: typed TraceEvent wrapping PendingCommitRecord before TraceRecord.Commit is built.
export const commitEvent = (
  sequence: number,
  step: number,
  now: number,
  version: number,
  frame: Option.Option<number>,
  cause: number,
  nowReads: ReadonlyArray<number> = [],
): TraceEvent => ({
  sequence,
  step,
  now,
  tab: TAB,
  record: loose(PendingTraceRecord.Commit({ version, frame, cause, nowReads })),
});

/**
 * Builds a synthetic `TraceEvent` wrapping an `Evidence.Heard` with numeric handler ordinal.
 */
// RETURN_TYPE: typed TraceEvent wrapping PendingHeardRecord before Evidence.Heard is built.
export const heardEvent = (
  sequence: number,
  step: number,
  actor: Who,
  name: string,
  handler: number,
  turn: number,
  commit: number,
): TraceEvent => ({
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

/**
 * Builds a synthetic `TraceEvent` wrapping a `TraceRecord.SelectorThrow`.
 */
// RETURN_TYPE: typed TraceEvent wrapping PendingSelectorThrowRecord before TraceRecord.SelectorThrow is built.
export const selectorThrowEvent = (
  sequence: number,
  step: number,
  actor: Who,
  selector: number,
  snapshot: number,
  cached: boolean,
): TraceEvent => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: loose(PendingTraceRecord.SelectorThrow({ actor, selector, snapshot, cached })),
});

/**
 * Builds a synthetic `TraceEvent` wrapping an `Evidence.PropsChanged`.
 */
// RETURN_TYPE: typed TraceEvent for pure rule verification.
export const propsEvent = (
  sequence: number,
  step: number,
  actor: Who,
  max: number,
): TraceEvent => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: TraceRecord.Runtime({
    evidence: Evidence.PropsChanged({ actor, props: { value: 1, max } }),
  }),
});

/**
 * Builds a synthetic `TraceEvent` wrapping an `Evidence.Incarnated`.
 */
// RETURN_TYPE: typed TraceEvent for pure rule verification.
export const incarnatedEvent = (sequence: number, step: number, actor: Who): TraceEvent => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: TraceRecord.Runtime({ evidence: Evidence.Incarnated({ actor }) }),
});

/**
 * Builds a synthetic `TraceEvent` wrapping an `Evidence.Finished`.
 */
// RETURN_TYPE: typed TraceEvent for pure rule verification.
export const finishedEvent = (sequence: number, step: number, actor: Who): TraceEvent => ({
  sequence,
  step,
  now: 0,
  tab: TAB,
  record: TraceRecord.Runtime({ evidence: Evidence.Finished({ actor }) }),
});

/**
 * Assembles a minimal synthetic `StoryRun` over the given `events` for pure run-rule checks.
 */
// RETURN_TYPE: typed StoryRun contract for Rule.broken checks.
export const makeSyntheticRun = (events: ReadonlyArray<TraceEvent>): StoryRun => {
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

/**
 * Returns a copy of a finished `StoryRun` with one appended trace event so wrong-ending Story
 * checks can test `verdictOf(corruptRun, rules)` directly over real fixture runs.
 */
// RETURN_TYPE: preserves typed StoryRun wrapper across wrong-ending checks.
export const withExtraTraceEvent = (run: StoryRun, extra: TraceEvent): StoryRun =>
  loose({
    ...run,
    evidence: TraceRecord.$is("Runtime")(extra.record)
      ? [...run.evidence, extra.record.evidence]
      : run.evidence,
    trace: { ...run.trace, events: [...run.trace.events, extra] },
  });

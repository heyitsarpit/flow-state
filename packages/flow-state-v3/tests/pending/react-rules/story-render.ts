import { Data, Predicate, type Schema } from "effect";
import type * as React from "react";
import { Evidence } from "../../../src/host/internals.ts";
import type { Step, StoryRun } from "../../../src/host/testing/index.ts";
import { TraceRecord } from "../../../src/host/trace.ts";
import { loose } from "../../../src/test/loose.ts";

/**
 * Options for a Story `render` step (Stories R31): omit for an urgent commit, or `{ transition: true }`
 * to schedule the render inside React `startTransition`.
 */
export type RenderOptions = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a transition render: absent for an urgent render (Stories R31)
  readonly transition?: true;
};

/**
 * Contract for `Story.render` and `MachineStory.render` (Stories R31): narrows to `ReactElement` and
 * optional `{ transition: true }`, returning the Story unchanged in type so checkpoints stay literal.
 */
export type RenderWord<S> = {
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
 * Contract shape of `Evidence.Heard` narrowed per machine emit (Stories R31).
 */
export type HeardContract<
  Name extends string = string,
  Payload = Readonly<Record<string, Schema.Json>>,
> = {
  readonly _tag: "Heard";
  readonly actor: { readonly machine: string; readonly name: string };
  readonly address: string;
  readonly name: Name;
  readonly payload: Payload;
  readonly handler: string;
  readonly turn: number;
  readonly commit: number;
};

/**
 * Contract shape of `TraceViewEvent` variants `"commit"` and `"heard"` (Stories R31).
 */
export type RenderTraceViewContract =
  | {
      readonly kind: "commit";
      readonly version: number;
      readonly frame: number;
      readonly cause: number;
      readonly nowReads: ReadonlyArray<number>;
    }
  | {
      readonly kind: "heard";
      readonly actor: string;
      readonly address: string;
      readonly name: string;
      readonly handler: string;
      readonly turn: number;
      readonly commit: number;
    };

type Who = { readonly machine: string; readonly name: string };

type PendingEvidence = Data.TaggedEnum<{
  Heard: {
    actor: Who;
    address: string;
    name: string;
    payload: Readonly<Record<string, Schema.Json>>;
    handler: string;
    turn: number;
    commit: number;
  };
}>;

/**
 * Constructors for pending `Evidence.Heard` records used in synthetic rule tests.
 */
export const PendingEvidence = Data.taggedEnum<PendingEvidence>();

type PendingTraceRecord = Data.TaggedEnum<{
  Commit: {
    version: number;
    frame: number;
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

/**
 * Constructors for pending `TraceRecord.Commit` and `TraceRecord.SelectorThrow` records used in
 * synthetic rule tests.
 */
export const PendingTraceRecord = Data.taggedEnum<PendingTraceRecord>();

const isHeardRecord = (
  ev: ReturnType<typeof Evidence.Turn> | { readonly _tag: string } | HeardContract,
): ev is HeardContract => PendingEvidence.$is("Heard")(ev);

/**
 * Extracts `Heard` records from a `StoryRun`'s trace events without casts before `Heard` is on
 * `Evidence`.
 */
// RETURN_TYPE: preserves ReadonlyArray<HeardContract> across pending runtime tests.
export const heardOf = (run: StoryRun): ReadonlyArray<HeardContract> =>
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

type SelectorThrowContract = {
  readonly _tag: "SelectorThrow";
  readonly actor: Who;
  readonly selector: number;
  readonly snapshot: number;
  readonly cached: boolean;
};

const isSelectorThrowRecord = (
  rec: ReturnType<typeof TraceRecord.Task> | { readonly _tag: string } | SelectorThrowContract,
): rec is SelectorThrowContract => PendingTraceRecord.$is("SelectorThrow")(rec);

/**
 * Extracts `SelectorThrow` records from a `StoryRun`'s trace events before `SelectorThrow` lands
 * on `TraceRecord`.
 */
// RETURN_TYPE: preserves ReadonlyArray<SelectorThrowContract> across pending tests.
export const selectorThrowsOf = (run: StoryRun): ReadonlyArray<SelectorThrowContract> =>
  run.trace.events.flatMap((event) => {
    const rec: { readonly _tag: string } = event.record;

    return isSelectorThrowRecord(rec) ? [rec] : [];
  });

type CommitContract = {
  readonly _tag: "Commit";
  readonly version: number;
  readonly frame: number;
  readonly cause: number;
  readonly nowReads: ReadonlyArray<number>;
};

const isCommitRecord = (
  rec: ReturnType<typeof TraceRecord.Task> | { readonly _tag: string } | CommitContract,
): rec is CommitContract => PendingTraceRecord.$is("Commit")(rec);

/**
 * Extracts `Commit` records from a `StoryRun`'s trace events before `Commit` lands on `TraceRecord`.
 */
// RETURN_TYPE: preserves ReadonlyArray<CommitContract> across pending tests.
export const commitsOf = (run: StoryRun): ReadonlyArray<CommitContract> =>
  run.trace.events.flatMap((event) => {
    const rec: { readonly _tag: string } = event.record;

    return isCommitRecord(rec) ? [rec] : [];
  });

/**
 * Checks whether a `TraceView` includes an event whose `kind` matches `target`.
 */
export const traceHasKind = (
  view: { readonly events: ReadonlyArray<{ readonly kind: string }> },
  target: "commit" | "heard",
) => view.events.some((event) => String(event.kind) === target);

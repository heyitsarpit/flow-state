import type { Option } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import type { Pay } from "../../fixtures/services/shop/machines/pay.ts";
import type { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import {
  type JsonRecord,
  type JsonValue,
  type StepRange,
  type StoryRun,
  type TraceView,
  type TraceViewCheckpoint,
  type TraceViewEvent,
  traceView,
} from "../../src/host/testing/index.ts";
import { render, type Trace, TraceRecord } from "../../src/host/trace.ts";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

declare const payRun: StoryRun<"paid" | "end", typeof Pay | typeof Transfers>;
declare const erasedRun: StoryRun;
declare const sampleTrace: Trace;

type PayStates =
  | "IDLE"
  | "CARD"
  | "PAYING"
  | "WAITING"
  | "UNSURE"
  | "PLACING"
  | "PAID"
  | "STUCK"
  | "LEFT"
  | "READY";

describe("traceView public type surface (PT1-PT8)", () => {
  it("preserves checkpoint names and published actor state unions without annotations", () => {
    const view = traceView(payRun);
    const firstCheckpoint = view.checkpoints[0];
    const published = view.events.filter((e) => e.kind === "published");
    const publishedStates = published.map((e) => e.state);
    const checkpointActor = firstCheckpoint?.actors["Checkout/Pay/checkout-1"];

    expectTypeOf(view).toEqualTypeOf<TraceView<"paid" | "end", typeof Pay | typeof Transfers>>();
    expectTypeOf(firstCheckpoint?.name).toEqualTypeOf<"paid" | "end" | undefined>();
    expectTypeOf(checkpointActor?.state).toEqualTypeOf<PayStates | undefined>();
    expectTypeOf(checkpointActor?.memory).toEqualTypeOf<JsonRecord | undefined>();
    expectTypeOf(publishedStates).toEqualTypeOf<Array<PayStates>>();

    const pinCheckpointName: Equal<
      TraceViewCheckpoint<"paid" | "end", typeof Pay | typeof Transfers>["name"],
      "paid" | "end"
    > = true;

    const pinPublishedState: Equal<
      Extract<(typeof view)["events"][number], { readonly kind: "published" }>["state"],
      PayStates
    > = true;

    expectTypeOf(pinCheckpointName).toEqualTypeOf<true>();
    expectTypeOf(pinPublishedState).toEqualTypeOf<true>();
  });

  it("narrows conditional memory and attemptId fields by full/all flags and keeps plain-JS values", () => {
    const defaultView = traceView(payRun);
    const fullView = traceView(payRun, { full: true });
    const allView = traceView(payRun, { all: true });

    const filteredView = traceView(payRun, {
      step: { from: 1, to: 4 },
      actor: "Pay",
      issues: true,
      includePrivate: true,
    });

    type DefaultPublished = Extract<
      (typeof defaultView)["events"][number],
      { readonly kind: "published" }
    >;

    type FullPublished = Extract<
      (typeof fullView)["events"][number],
      { readonly kind: "published" }
    >;

    type AllPublished = Extract<(typeof allView)["events"][number], { readonly kind: "published" }>;

    type DefaultMinted = Extract<
      (typeof defaultView)["events"][number],
      { readonly kind: "minted" }
    >;

    type AllMinted = Extract<(typeof allView)["events"][number], { readonly kind: "minted" }>;

    type DefaultEnded = Extract<(typeof defaultView)["events"][number], { readonly kind: "ended" }>;

    type DefaultWrite = Extract<(typeof defaultView)["events"][number], { readonly kind: "write" }>;

    const noMemoryByDefault: Equal<
      "memory" extends keyof DefaultPublished ? true : false,
      false
    > = true;

    const hasMemoryWhenFull: Equal<FullPublished["memory"], JsonRecord> = true;
    const hasMemoryWhenAll: Equal<AllPublished["memory"], JsonRecord> = true;

    const noAttemptIdByDefault: Equal<
      "attemptId" extends keyof DefaultMinted ? true : false,
      false
    > = true;

    const hasAttemptIdWhenAll: Equal<AllMinted["attemptId"], string> = true;
    const nullableAttemptPlainJs: Equal<DefaultEnded["attempt"], string | null> = true;
    const nullableWriteReasonPlainJs: Equal<DefaultWrite["reason"], string | null> = true;

    expectTypeOf(noMemoryByDefault).toEqualTypeOf<true>();
    expectTypeOf(hasMemoryWhenFull).toEqualTypeOf<true>();
    expectTypeOf(hasMemoryWhenAll).toEqualTypeOf<true>();
    expectTypeOf(noAttemptIdByDefault).toEqualTypeOf<true>();
    expectTypeOf(hasAttemptIdWhenAll).toEqualTypeOf<true>();
    expectTypeOf(nullableAttemptPlainJs).toEqualTypeOf<true>();
    expectTypeOf(nullableWriteReasonPlainJs).toEqualTypeOf<true>();
    expectTypeOf(filteredView).toEqualTypeOf<
      TraceView<"paid" | "end", typeof Pay | typeof Transfers>
    >();
    expectTypeOf(filteredView.events[0]?.step).toEqualTypeOf<number | undefined>();
    expectTypeOf(filteredView.events[0]?.now).toEqualTypeOf<number | undefined>();
  });

  it("widens safely on erased StoryRun and renders all supported trace formats", () => {
    const view = traceView(erasedRun, { step: 2 });
    const pinErasedName: Equal<(typeof view)["checkpoints"][number]["name"], string> = true;

    const pinErasedState: Equal<
      Extract<(typeof view)["events"][number], { readonly kind: "published" }>["state"],
      string
    > = true;

    expectTypeOf(pinErasedName).toEqualTypeOf<true>();
    expectTypeOf(pinErasedState).toEqualTypeOf<true>();
    expectTypeOf(view.summary.story).toEqualTypeOf<string>();
    expectTypeOf(
      render(sampleTrace, "text", { step: 0 satisfies StepRange }),
    ).toEqualTypeOf<string>();
    expectTypeOf(render(sampleTrace, "raw")).toEqualTypeOf<string>();
    expectTypeOf(render(sampleTrace, "json")).toEqualTypeOf<string>();

    expectTypeOf(
      traceView(payRun, { step: { from: 0, to: 2 }, includePrivate: true }),
    ).toEqualTypeOf<TraceView<"paid" | "end", typeof Pay | typeof Transfers>>();

    // @ts-expect-error invalid step range literal
    void traceView(payRun, { step: "0..2" });

    // @ts-expect-error invalid non-boolean includePrivate option
    void traceView(payRun, { includePrivate: "yes" });

    // @ts-expect-error unsupported trace render format
    void render(sampleTrace, "xml");
  });

  it("exposes plain JsonValue contract on traceView diff and request fields", () => {
    const view = traceView(erasedRun);

    const req = view.events.find(
      (e): e is Extract<TraceViewEvent, { readonly kind: "request" }> => e.kind === "request",
    );

    expectTypeOf(req?.input).toEqualTypeOf<JsonValue | undefined>();
  });

  it("exposes Commit, Heard, and SelectorThrow trace view events and TraceRecord variants (Stories R31; PT4, PT7, PT8)", () => {
    const view = traceView(payRun);
    const erasedView = traceView(erasedRun);

    type CommitView = Extract<(typeof view)["events"][number], { readonly kind: "commit" }>;

    type HeardView = Extract<(typeof view)["events"][number], { readonly kind: "heard" }>;

    type ThrowView = Extract<(typeof view)["events"][number], { readonly kind: "selectorThrow" }>;

    type ErasedCommit = Extract<(typeof erasedView)["events"][number], { readonly kind: "commit" }>;

    type ErasedHeard = Extract<(typeof erasedView)["events"][number], { readonly kind: "heard" }>;

    type ErasedThrow = Extract<
      (typeof erasedView)["events"][number],
      { readonly kind: "selectorThrow" }
    >;

    type CommitRec = Extract<TraceRecord, { readonly _tag: "Commit" }>;

    type ThrowRec = Extract<TraceRecord, { readonly _tag: "SelectorThrow" }>;

    expectTypeOf(view.summary.story).toEqualTypeOf<string>();
    expectTypeOf(
      view.events.flatMap((e) => (e.kind === "published" ? [e.state] : [])),
    ).toEqualTypeOf<Array<PayStates>>();
    expectTypeOf(TraceRecord.Step).toBeFunction();
    expectTypeOf<Parameters<typeof TraceRecord.$is>[0]>().toEqualTypeOf<TraceRecord["_tag"]>();

    // Real-route limit pins (delete when Commit, Heard, and SelectorThrow variants are built).
    // @ts-expect-error Stories R31 limit: CommitView frame in TraceViewEvent; delete this line when it types
    expectTypeOf<CommitView["frame"]>().toEqualTypeOf<number | null>();
    // @ts-expect-error Stories R31 limit: CommitView version in TraceViewEvent; delete this line when it types
    expectTypeOf<CommitView["version"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: CommitView cause in TraceViewEvent; delete this line when it types
    expectTypeOf<CommitView["cause"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: CommitView nowReads in TraceViewEvent; delete this line when it types
    expectTypeOf<CommitView["nowReads"]>().toEqualTypeOf<ReadonlyArray<number>>();
    // @ts-expect-error Stories R31 limit: HeardView actor in TraceViewEvent; delete this line when it types
    expectTypeOf<HeardView["actor"]>().toEqualTypeOf<string>();
    // @ts-expect-error Stories R31 limit: HeardView address in TraceViewEvent; delete this line when it types
    expectTypeOf<HeardView["address"]>().toEqualTypeOf<string>();
    // @ts-expect-error Stories R31 limit: HeardView name in TraceViewEvent; delete this line when it types
    expectTypeOf<HeardView["name"]>().toEqualTypeOf<string>();
    // @ts-expect-error Stories R31 limit: HeardView handler in TraceViewEvent; delete this line when it types
    expectTypeOf<HeardView["handler"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: HeardView turn in TraceViewEvent; delete this line when it types
    expectTypeOf<HeardView["turn"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: HeardView commit in TraceViewEvent; delete this line when it types
    expectTypeOf<HeardView["commit"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: SelectorThrowView actor in TraceViewEvent; delete when it types
    expectTypeOf<ThrowView["actor"]>().toEqualTypeOf<string>();
    // @ts-expect-error Stories R31 limit: SelectorThrowView selector in TraceViewEvent; delete when it types
    expectTypeOf<ThrowView["selector"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: SelectorThrowView snapshot in TraceViewEvent; delete when it types
    expectTypeOf<ThrowView["snapshot"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: SelectorThrowView cached in TraceViewEvent; delete when it types
    expectTypeOf<ThrowView["cached"]>().toEqualTypeOf<boolean>();

    const checkRows = (commitRow: CommitView, heardRow: HeardView, throwRow: ThrowView) => {
      // @ts-expect-error Stories R31 limit: CommitView row cause pin; delete when it types
      expectTypeOf(commitRow.cause).toEqualTypeOf<number>();
      // @ts-expect-error Stories R31 limit: HeardView row handler pin; delete when it types
      expectTypeOf(heardRow.handler).toEqualTypeOf<number>();
      // @ts-expect-error Stories R31 limit: SelectorThrowView row selector pin; delete when it types
      expectTypeOf(throwRow.selector).toEqualTypeOf<number>();

      /* oxlint-disable flow-state/paired-refusals -- paired with the Stories R31 limit: row positives above; remove once built */
      // @ts-expect-error Stories R31: committ is no field of CommitView
      void commitRow.committ;
      // @ts-expect-error Stories R31: heerd is no field of HeardView
      void heardRow.heerd;
      // @ts-expect-error Stories R31: cachd is no field of SelectorThrowView
      void throwRow.cachd;
      /* oxlint-enable flow-state/paired-refusals */
    };

    void checkRows;

    // Raw TraceRecord.{Commit, SelectorThrow} pins.
    // @ts-expect-error Stories R31 limit: TraceRecord.Commit constructor; delete when it types
    expectTypeOf(TraceRecord.Commit).toBeFunction();
    // @ts-expect-error Stories R31 limit: TraceRecord.SelectorThrow constructor; delete when it types
    expectTypeOf(TraceRecord.SelectorThrow).toBeFunction();
    // @ts-expect-error Stories R31 limit: TraceRecord.$is("Commit"); delete when it types
    expectTypeOf(TraceRecord.$is("Commit")).toBeFunction();
    // @ts-expect-error Stories R31 limit: TraceRecord.$is("SelectorThrow"); delete when it types
    expectTypeOf(TraceRecord.$is("SelectorThrow")).toBeFunction();
    // @ts-expect-error Stories R31 limit: CommitRec frame Option; delete when it types
    expectTypeOf<CommitRec["frame"]>().toEqualTypeOf<Option.Option<number>>();
    // @ts-expect-error Stories R31 limit: ThrowRec selector; delete when it types
    expectTypeOf<ThrowRec["selector"]>().toEqualTypeOf<number>();

    // PT4 widening on erased StoryRun.
    // @ts-expect-error Stories R31 limit: ErasedCommit cause on erased traceView; delete when it types
    expectTypeOf<ErasedCommit["cause"]>().toEqualTypeOf<number>();
    // @ts-expect-error Stories R31 limit: ErasedHeard actor on erased traceView; delete when it types
    expectTypeOf<ErasedHeard["actor"]>().toEqualTypeOf<string>();
    // @ts-expect-error Stories R31 limit: ErasedThrow actor on erased traceView; delete when it types
    expectTypeOf<ErasedThrow["actor"]>().toEqualTypeOf<string>();

    // PT7 no-annotation user snippets.
    // @ts-expect-error Stories R31 limit: PT7 commit narrowing; delete when it types
    const commitCauses = view.events.flatMap((e) => (e.kind === "commit" ? [e.cause] : []));
    // @ts-expect-error Stories R31 limit: PT7 commit causes type; delete when it types
    expectTypeOf(commitCauses).toEqualTypeOf<Array<number>>();

    // @ts-expect-error Stories R31 limit: PT7 heard narrowing; delete when it types
    const heardHandlers = view.events.flatMap((e) => (e.kind === "heard" ? [e.handler] : []));
    // @ts-expect-error Stories R31 limit: PT7 heard handlers type; delete when it types
    expectTypeOf(heardHandlers).toEqualTypeOf<Array<number>>();

    // @ts-expect-error Stories R31 limit: PT7 selectorThrow narrowing; delete when it types
    const st = view.events.flatMap((e) => (e.kind === "selectorThrow" ? [e.selector] : []));
    // @ts-expect-error Stories R31 limit: PT7 selectorThrow type; delete when it types
    expectTypeOf(st).toEqualTypeOf<Array<number>>();

    // @ts-expect-error Stories R31: Committted is no trace record tag
    void TraceRecord.$is("Committted");
  });
});

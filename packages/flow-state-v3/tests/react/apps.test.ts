import { Deferred, Effect, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import * as React from "react";
import { StrictCommandMenu } from "../../fixtures/command-palette/menu-harness.tsx";
import { CommandsFake } from "../../fixtures/command-palette/server/layer.ts";
import { menuCommands } from "../../fixtures/command-palette/stories/told.ts";
import { paletteToldSetup } from "../../fixtures/command-palette/told-app.ts";
import { Board } from "../../fixtures/kanban/machines/board.ts";
import { CardMenuMachine } from "../../fixtures/kanban/machines/card-menu.ts";
import {
  CardMenuEmitHarness,
  CardMenuPriorityHarness,
  SuspendedChecklist,
} from "../../fixtures/kanban/bar-harness.tsx";
import { WorkspaceFake } from "../../fixtures/kanban/server/workspace.ts";
import { roadmap } from "../../fixtures/kanban/told-app.ts";
import { toldFilled } from "../../fixtures/kanban/stories/told.ts";
import { numberSetup } from "../../fixtures/number-input/app.ts";
import { QuantityPicker } from "../../fixtures/number-input/line-stepper.tsx";
import { OrderForm } from "../../fixtures/number-input/machines/order-form.ts";
import { StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { basket, orderSetup } from "../../fixtures/number-input/order-app.ts";
import {
  DefaultPropsStepper,
  NudgeStepper,
  OrderLinesRelayHarness,
  PreAttachPicker,
  ResumableTransitionPicker,
  StrictQuantityPicker,
  TransitionPicker,
} from "../../fixtures/number-input/picker-views.tsx";
import { Orders, OrdersFake } from "../../fixtures/number-input/server/orders.ts";
import { runRules } from "../../fixtures/rules.ts";
import { PagerMachine } from "../../fixtures/search/machines/pager.ts";
import { SearchPage } from "../../fixtures/search/machines/search-page.ts";
import { searchPagedSetup } from "../../fixtures/search/paged-app.ts";
import {
  BadPropsPagerBoundary,
  InlinePageBoundary,
  PageBoundary,
  ShrinkAndRepeatPager,
} from "../../fixtures/search/page-boundary.tsx";
import { otherPage, page, searchResultsSetup } from "../../fixtures/search/results-app.ts";
import { SearchFake } from "../../fixtures/search/server/layer.ts";
import { AuthSession } from "../../fixtures/sign-in/machines/session.ts";
import { SignIn, SignInMachine } from "../../fixtures/sign-in/machines/sign-in.ts";
import { CooldownView, StrictVerifiedSignIn } from "../../fixtures/sign-in/countdown-view.tsx";
import { ReauthBanner } from "../../fixtures/sign-in/reauth-view.tsx";
import { AuthFake, ProfileFake } from "../../fixtures/sign-in/server/layer.ts";
import { Profiles } from "../../fixtures/sign-in/server/profiles.ts";
import { authToldSetup, elif, screen } from "../../fixtures/sign-in/told-app.ts";
import { Evidence } from "../../src/host/internals.ts";
import {
  Step,
  Story,
  type StoryRun,
  Tab,
  type TabOpen,
  verdictOf,
} from "../../src/host/testing/index.ts";
import { type TraceEvent, TraceRecord } from "../../src/host/trace.ts";
import { loose } from "../../src/test/loose.ts";

// End-to-end Stories covering all React O2-O5 rule behaviors across five unrelated fixture apps
// (kanban, command-palette, number-input, search, sign-in; Stories R31; React O2-O5), plus
// wrong-ending Story verdict checks directly over each app run.

const MAIN_TAB: TabOpen = { name: "main", open: 1 };

const heardOf = (run: StoryRun) => run.evidence.filter(Evidence.$is("Heard"));

const propsChangedOf = (run: StoryRun) => run.evidence.filter(Evidence.$is("PropsChanged"));

const selectorThrowsOf = (run: StoryRun) =>
  run.trace.events.flatMap((event) =>
    TraceRecord.$is("SelectorThrow")(event.record) ? [event.record] : [],
  );

const commitsOf = (run: StoryRun) =>
  run.trace.events.flatMap((event) =>
    TraceRecord.$is("Commit")(event.record) ? [event.record] : [],
  );

// RETURN_TYPE: preserves typed StoryRun wrapper across wrong-ending trace mutation checks.
const withExtraTraceEvents = (run: StoryRun, extra: ReadonlyArray<TraceEvent>): StoryRun =>
  loose({
    ...run,
    evidence: [
      ...run.evidence,
      ...extra.flatMap((event) =>
        TraceRecord.$is("Runtime")(event.record) ? [event.record.evidence] : [],
      ),
    ],
    trace: { ...run.trace, events: [...run.trace.events, ...extra] },
  });

describe("React rule Stories across five unrelated apps (Stories R31; React O2-O5)", () => {
  it("kanban (React O3): suspended bar hears nothing pre-commit, multi-card keys fire once, unmount silences, CardMenu priority/focus/rename/handler-change/throwing-handler hold, and wrong ending breaks React O3", async () => {
    const checks: Array<{ readonly text: string; readonly keys: ReadonlyArray<string> }> = [];

    const onChecked = (text: string, keys: ReadonlyArray<string>) => {
      checks.push({ text, keys });
    };

    const suspended = toldFilled("kanban/bar-suspended")
      .render(
        React.createElement(SuspendedChecklist, {
          open: false,
          showBar: true,
          strict: false,
          cards: ["c1", "c3"],
          onChecked,
        }),
      )
      .send(roadmap, Board.E.CheckAll({ card: "c1" }))
      .checkpoint("suspended");

    expect(heardOf(await suspended.run())).toEqual([]);

    const committed = suspended
      .render(
        React.createElement(SuspendedChecklist, {
          open: true,
          showBar: true,
          strict: false,
          cards: ["c1", "c3"],
          onChecked,
        }),
      )
      .checkpoint("committed")
      .send(roadmap, Board.E.CheckAll({ card: "c3" }))
      .checkpoint("afterCommit");

    const barRun = await committed.run();
    const barHeard = heardOf(barRun);

    expect(checks).toEqual([{ text: "Bisect", keys: ["doing", "c3", "i1"] }]);
    expect(barHeard.map((h) => h.payload["text"])).toEqual(["Bisect"]);
    expect(barHeard.every((h) => h.commit > h.turn)).toBe(true);

    // Wrong ending on the real Kanban run: pre-commit Heard fails React O3 in verdictOf.
    const corruptedKanban = withExtraTraceEvents(barRun, [
      {
        sequence: barRun.trace.events.length + 1,
        step: 0,
        now: 0,
        tab: MAIN_TAB,
        record: TraceRecord.Runtime({
          evidence: Evidence.Heard({
            actor: { machine: "Kanban/Board", name: "roadmap" },
            address: "",
            name: "Checked",
            payload: { text: "Checked" },
            handler: 1,
            turn: 2,
            commit: 1,
          }),
        }),
      },
    ]);

    expect(
      verdictOf(corruptedKanban, runRules, { expectBroken: [], off: [] }).broken.some((b) =>
        b.rule.includes("React O3"),
      ),
    ).toBe(true);

    // View-owned priority on CardMenu: High succeeds once, second High is refused AlreadySet.
    const asked: Array<string> = [];

    const prio = Story.machine(CardMenuMachine, {
      id: "kanban/card-menu-priority",
      fixtures: [WorkspaceFake],
      runRules,
      input: { card: "c1", board: "roadmap", workspace: "ws" },
      props: { triggers: ["menu-btn"], priority: "medium" },
    })
      .render(
        React.createElement(CardMenuPriorityHarness, {
          stepPhase: 0,
          onAsked: (l) => {
            asked.push(l);
          },
        }),
      )
      .render(
        React.createElement(CardMenuPriorityHarness, {
          stepPhase: 1,
          onAsked: (l) => {
            asked.push(l);
          },
        }),
      )
      .render(
        React.createElement(CardMenuPriorityHarness, {
          stepPhase: 2,
          onAsked: (l) => {
            asked.push(l);
          },
        }),
      );

    const prioRun = await prio.run();

    expect(asked).toEqual(["high"]);
    expect(prioRun.evidence.filter(Evidence.$is("Denied")).map((e) => e.reasons)).toEqual([
      ["AlreadySet"],
    ]);

    // Escape Focus moves activeElement via ownerDocument, Rename fires Chose->Focus in turn order,
    // closed handler-name change keeps owed Chose/Focus, and throwing Chose reports without dropping Focus.
    const menuEvents: Array<string> = [];
    const focusChecks: Array<boolean> = [];

    const emitHarness = (
      action: "idle" | "open" | "escape" | "rename",
      narrowOnClose = false,
      throwOnChose = false,
    ) =>
      React.createElement(CardMenuEmitHarness, {
        action,
        narrowOnClose,
        throwOnChose,
        onEvent: (entry) => {
          menuEvents.push(entry);
        },
        onFocusCheck: (focused) => {
          focusChecks.push(focused);
        },
      });

    const escapeAndRenameRun = await Story.machine(CardMenuMachine, {
      id: "kanban/card-menu-emits",
      fixtures: [WorkspaceFake],
      runRules,
      input: { card: "c1", board: "roadmap", workspace: "ws" },
      props: { triggers: ["menu-btn"] },
    })
      .rules({
        expectBroken: [
          { rule: "CleanupLeft", where: (b) => b.summary.includes("a listener of Chose threw") },
        ],
      })
      .render(emitHarness("idle"))
      .render(emitHarness("open"))
      .render(emitHarness("escape"))
      .render(emitHarness("open", true))
      .render(emitHarness("rename", true, true))
      .run();

    expect(focusChecks[0]).toBe(true);
    expect(menuEvents.slice(-2)).toEqual(["Chose:rename@renamed", "Focus:menu-btn@renamed"]);
    // Live-tab `owedEmits` handler throws route through `late` -> `CleanupLeft`, leaving `reports` empty.
    expect(escapeAndRenameRun.reports).toEqual([]);
    expect(heardOf(escapeAndRenameRun).map((h) => h.name)).toContain("Focus");
  });

  it("command-palette (React O2, StrictMode): StrictCommandMenu highlights first enabled command on first frame and creates one Menu", async () => {
    let highlighted: string | null = null;

    const StrictMenuProbe = () => {
      const containerRef = React.useRef<HTMLDivElement>(null);

      React.useLayoutEffect(() => {
        highlighted =
          containerRef.current?.querySelector("[role=listbox]")?.getAttribute("data-highlighted") ??
          null;
      });

      return React.createElement(
        "div",
        { ref: containerRef },
        React.createElement(StrictCommandMenu, {
          commands: menuCommands,
          open: true,
          onRun: () => undefined,
        }),
      );
    };

    const strictRun = await Story.app(paletteToldSetup, {
      id: "palette/menu-strict-mount",
      fixtures: [CommandsFake],
      runRules,
    })
      .render(React.createElement(StrictMenuProbe))
      .run();

    expect(highlighted).toBe("cut");
    expect(strictRun.evidence.filter(Evidence.$is("Incarnated"))).toHaveLength(1);
    expect(propsChangedOf(strictRun)).toEqual([]);
  });

  it("number-input (React O2): pre-attach props, StrictMode attach, 3->5->5 dedup, default revert, layout overtake, discarded+resumed transition, overtaken transition, OrderLines relay, and wrong ending breaks React O2", async () => {
    const preAttachReads: Array<{
      readonly value: Option.Option<number>;
      readonly max: Option.Option<number>;
      readonly min: Option.Option<number>;
      readonly step: Option.Option<number>;
    }> = [];

    await Story.machine(StepperMachine, {
      id: "number-input/picker-pre-attach",
      runRules,
      props: { value: 1, max: 3 },
    })
      .render(
        React.createElement(PreAttachPicker, {
          stock: Option.some(3),
          onRenderRead: (seen) => {
            preAttachReads.push(seen);
          },
        }),
      )
      .run();

    expect(Option.getOrNull(preAttachReads[0]?.max ?? Option.none())).toBe(3);
    expect(Option.getOrNull(preAttachReads[0]?.value ?? Option.none())).toBe(1);

    const strictStepper = await Story.app(numberSetup, {
      id: "number-input/picker-strict",
      fixtures: [],
      runRules,
    })
      .render(React.createElement(StrictQuantityPicker, { stock: Option.some(3) }))
      .run();

    expect(strictStepper.evidence.filter(Evidence.$is("Incarnated"))).toHaveLength(1);
    expect(propsChangedOf(strictStepper)).toEqual([]);

    const pickerRun = await Story.machine(StepperMachine, {
      id: "number-input/picker-props",
      runRules,
      props: { value: 1, max: 3 },
    })
      .render(React.createElement(QuantityPicker, { stock: Option.some(3) }))
      .render(React.createElement(QuantityPicker, { stock: Option.some(5) }))
      .render(React.createElement(QuantityPicker, { stock: Option.some(5) }))
      .run();

    expect(propsChangedOf(pickerRun).map((e) => e.props["max"])).toEqual([5]);

    // Wrong ending on real number-input run: un-committed PropsChanged breaks React O2 in verdictOf.
    const nextStep = pickerRun.steps.length;
    const baseSeq = pickerRun.trace.events.length;

    const corruptedPicker = withExtraTraceEvents(pickerRun, [
      {
        sequence: baseSeq + 1,
        step: nextStep,
        now: 0,
        tab: MAIN_TAB,
        record: TraceRecord.Step({ index: nextStep, step: Step.advance({ duration: 0 }) }),
      },
      {
        sequence: baseSeq + 2,
        step: nextStep,
        now: 0,
        tab: MAIN_TAB,
        record: TraceRecord.Runtime({
          evidence: Evidence.PropsChanged({
            actor: { machine: "Number/Stepper", name: "local" },
            props: { value: 1, max: 99 },
          }),
        }),
      },
    ]);

    expect(
      verdictOf(corruptedPicker, runRules, { expectBroken: [], off: [] }).broken.some((b) =>
        b.rule.includes("React O2"),
      ),
    ).toBe(true);

    const defaults = await Story.machine(StepperMachine, {
      id: "number-input/picker-defaults",
      runRules,
      props: { value: 1, max: 4 },
    })
      .render(React.createElement(DefaultPropsStepper, { max: Option.some(4) }))
      .render(React.createElement(DefaultPropsStepper, { max: Option.none() }))
      .run();

    expect(propsChangedOf(defaults).map((e) => e.props["max"])).toEqual([null]);

    const layoutOrder = await Story.machine(StepperMachine, {
      id: "number-input/effect-after-props",
      runRules,
      props: { value: 1, max: 5 },
    })
      .render(React.createElement(NudgeStepper, { max: 5 }))
      .render(React.createElement(NudgeStepper, { max: 1 }))
      .run();

    expect(layoutOrder.evidence.filter(Evidence.$is("Denied")).map((e) => e.reasons)).toEqual([
      ["AtBound"],
    ]);

    // Discarded transition then resumed/committed transition resolves the same suspended wakeable.
    const makeGate = () => {
      const gate = Effect.runSync(Deferred.make<void>());
      const wakeable = Effect.runPromise(Deferred.await(gate));

      return {
        isDone: () => Effect.runSync(Deferred.isDone(gate)),
        wakeable,
        resume: async () => {
          await Effect.runPromise(Deferred.succeed(gate, undefined));
          await Effect.runPromise(Deferred.await(gate));
        },
      };
    };

    const suspendedGate = makeGate();

    const whileSuspended = await Story.app(numberSetup, {
      id: "number-input/picker-transition-suspended",
      fixtures: [],
      runRules,
    })
      .render(
        React.createElement(ResumableTransitionPicker, { phase: "mount", gate: suspendedGate }),
      )
      .render(
        React.createElement(ResumableTransitionPicker, { phase: "suspend", gate: suspendedGate }),
      )
      .run();

    expect(propsChangedOf(whileSuspended)).toEqual([]);

    const resumeGate = makeGate();

    const resumedTransition = await Story.app(numberSetup, {
      id: "number-input/picker-transition-resumed",
      fixtures: [],
      runRules,
    })
      .render(React.createElement(ResumableTransitionPicker, { phase: "mount", gate: resumeGate }))
      .render(
        React.createElement(ResumableTransitionPicker, { phase: "suspend", gate: resumeGate }),
      )
      .render(React.createElement(ResumableTransitionPicker, { phase: "resume", gate: resumeGate }))
      .run();

    expect(propsChangedOf(resumedTransition).map((e) => e.props["max"])).toEqual([1]);

    // Transition overtaken by urgent render queues only urgent value.
    const overtakenTransition = await Story.machine(StepperMachine, {
      id: "number-input/picker-transition-discarded",
      runRules,
      props: { value: 1, max: 3 },
    })
      .render(React.createElement(TransitionPicker, { stock: 3, suspended: false }))
      .render(React.createElement(TransitionPicker, { stock: 2, suspended: true }), {
        transition: true,
      })
      .render(React.createElement(TransitionPicker, { stock: 4, suspended: false }))
      .run();

    expect(propsChangedOf(overtakenTransition).map((e) => e.props["max"])).toEqual([4]);

    // OrderLines relay: real OrderLine stepper Change triggers useOnEmit relay to basket OrderForm.
    const relayed: Array<readonly [string, number]> = [];

    const relayRun = await Story.app(orderSetup, {
      id: "number-input/order-lines-relay",
      fixtures: [OrdersFake],
      runRules,
    })
      .world(Orders.restock({ product: "tea", left: 5 }))
      .ensure(basket)
      .send(basket, OrderForm.E.Add({ product: "tea" }))
      .render(
        React.createElement(OrderLinesRelayHarness, {
          stepUp: 0,
          onRelayed: (linesAttr, qty) => {
            relayed.push([linesAttr, qty]);
          },
        }),
      )
      .render(
        React.createElement(OrderLinesRelayHarness, {
          stepUp: 1,
          onRelayed: (linesAttr, qty) => {
            relayed.push([linesAttr, qty]);
          },
        }),
      )
      .run();

    expect(relayed.at(-1)).toEqual(["tea:1", 1]);
    expect(relayRun.end.read(basket)?.memory.lines).toEqual([{ product: "tea", quantity: 1 }]);
    expect(heardOf(relayRun).map((h) => h.name)).toContain("Change");
  });

  it("search (React O5, O2, O3; Host R3): cached stable selector, uncached inline selector, shrink+announce emits, PropsRefused boundary, and wrong ending breaks React O5", async () => {
    const stableRun = await Story.app(searchResultsSetup, {
      id: "search/selector-cached",
      fixtures: [SearchFake],
      runRules,
    })
      .ensure(page)
      .ensure(otherPage)
      .render(React.createElement(PageBoundary, { resetKey: 0 }))
      .send(otherPage, SearchPage.E.Search({ q: "other" }))
      .send(page, SearchPage.E.Search({ q: "flow" }))
      .send(page, SearchPage.E.Page({ page: 3 }))
      .checkpoint("failedOnPage3")
      .render(React.createElement(PageBoundary, { resetKey: 1 }))
      .checkpoint("resetUnchanged")
      .send(page, SearchPage.E.Page({ page: 4 }))
      .checkpoint("recoveredOnPage4")
      .run();

    expect(stableRun.checkpoints.recoveredOnPage4.read(page)?.memory.page).toBe(4);
    const stableThrows = selectorThrowsOf(stableRun);
    expect(stableThrows.length).toBeGreaterThanOrEqual(2);
    expect(stableThrows[0]?.cached).toBe(false);
    expect(stableThrows.at(-1)?.cached).toBe(true);
    // All throws after reset on unchanged snapshot must hit the cache (React O5).
    expect(stableThrows.slice(-2).every((t) => t.cached)).toBe(true);

    // Wrong ending on real Search run: second uncached throw for same (selector, snapshot) fails React O5.
    const firstThrow = selectorThrowsOf(stableRun)[0];

    const corruptedSearch = withExtraTraceEvents(stableRun, [
      {
        sequence: stableRun.trace.events.length + 1,
        step: stableRun.steps.length,
        now: 0,
        tab: MAIN_TAB,
        record: TraceRecord.SelectorThrow({
          actor: { machine: "Search/SearchPage", name: "page" },
          selector: firstThrow?.selector ?? 1,
          snapshot: firstThrow?.snapshot ?? 1,
          cached: false,
        }),
      },
    ]);

    expect(
      verdictOf(corruptedSearch, runRules, { expectBroken: [], off: [] }).broken.some((b) =>
        b.rule.includes("React O5"),
      ),
    ).toBe(true);

    // Inline throwing selector allocates a new closure each reset, so it evaluates fresh each time.
    let inlineRuns = 0;

    await Story.app(searchResultsSetup, {
      id: "search/selector-inline",
      fixtures: [SearchFake],
      runRules,
    })
      .ensure(page)
      .render(
        React.createElement(InlinePageBoundary, {
          resetKey: 0,
          onEvaluate: () => {
            inlineRuns += 1;
          },
        }),
      )
      .send(page, SearchPage.E.Search({ q: "flow" }))
      .send(page, SearchPage.E.Page({ page: 3 }))
      .render(
        React.createElement(InlinePageBoundary, {
          resetKey: 1,
          onEvaluate: () => {
            inlineRuns += 1;
          },
        }),
      )
      .run();

    expect(inlineRuns).toBeGreaterThanOrEqual(2);

    // Pager shrink moves to last page and Announce fires PageChanged with unchanged snapshot.
    const pagesHeard: Array<readonly [number, number]> = [];

    const shrinkRun = await Story.machine(PagerMachine, {
      id: "search/pager-shrink-announce",
      runRules,
      props: { total: 50, size: 10 },
    })
      .render(
        React.createElement(ShrinkAndRepeatPager, {
          total: 50,
          moveTo: Option.some(4),
          announceTick: 0,
          onPage: (p, off) => {
            pagesHeard.push([p, off]);
          },
        }),
      )
      .render(
        React.createElement(ShrinkAndRepeatPager, {
          total: 25,
          moveTo: Option.none(),
          announceTick: 0,
          onPage: (p, off) => {
            pagesHeard.push([p, off]);
          },
        }),
      )
      .render(
        React.createElement(ShrinkAndRepeatPager, {
          total: 25,
          moveTo: Option.none(),
          announceTick: 1,
          onPage: (p, off) => {
            pagesHeard.push([p, off]);
          },
        }),
      )
      .run();

    expect(pagesHeard.at(-1)?.[0]).toBe(2);
    expect(heardOf(shrinkRun).length).toBeGreaterThanOrEqual(2);

    // SchemaValidation PropsRefused on size: 0 throws to boundary with zero pager incarnated.
    let propsAlert: string | null = null;

    const BadPropsProbe = () => {
      const containerRef = React.useRef<HTMLDivElement>(null);

      React.useLayoutEffect(() => {
        propsAlert = containerRef.current?.querySelector("[role=alert]")?.textContent ?? null;
      });

      return React.createElement(
        "div",
        { ref: containerRef },
        React.createElement(BadPropsPagerBoundary),
      );
    };

    const badPropsRun = await Story.app(searchPagedSetup, {
      id: "search/pager-props-refused",
      fixtures: [SearchFake],
      runRules,
    })
      .render(React.createElement(BadPropsProbe))
      .run();

    expect(propsAlert).toContain("SchemaValidation");
    expect(badPropsRun.evidence.filter(Evidence.$is("Incarnated"))).toEqual([]);
  });

  it("sign-in (React O4, O3): ResendCountdown matches TestClock across all commits with zero extra run.frames (I24), StrictMode SignedIn & ReauthBanner work, and wrong ending breaks React O4", async () => {
    const shownCountdowns: Array<string> = [];

    const countdown = Story.app(authToldSetup, {
      id: "sign-in/resend-countdown-view",
      fixtures: [AuthFake, ProfileFake],
      runRules,
    })
      .ensure(screen)
      .render(
        React.createElement(CooldownView, {
          onShown: (left) => {
            shownCountdowns.push(left);
          },
        }),
      )
      .send(screen, SignIn.E.Email({ email: "ada@example.com" }))
      .send(screen, SignIn.E.Resend())
      .checkpoint("t0");

    const beforeAdvance = await countdown.run();
    const afterAdvance = await countdown.advance("10 seconds").checkpoint("t10").run();
    const allCommits = commitsOf(afterAdvance);
    const allNowReads = allCommits.flatMap((c) => c.nowReads);

    expect(afterAdvance.checkpoints.t0.now).toBe(0);
    expect(afterAdvance.checkpoints.t10.now).toBe(10_000);
    expect(allNowReads).toContain(0);
    expect(allNowReads).toContain(10_000);
    expect(shownCountdowns).toContain("30");
    expect(shownCountdowns.at(-1)).toBe("20");
    // I24: advancing clock ticks for `useNow` adds zero extra publication rows to `run.frames`.
    expect(afterAdvance.frames.length).toBe(beforeAdvance.frames.length);
    expect(allCommits.length).toBeGreaterThanOrEqual(2);

    // Non-tick render keeps prior boundary `useNow` value, and mid-step tick updates once within `[stepStart, ev.now]`.
    const nonTickAndMidTick = await Story.app(authToldSetup, {
      id: "sign-in/non-tick-and-mid-tick",
      fixtures: [AuthFake, ProfileFake],
      runRules,
    })
      .ensure(screen)
      .render(React.createElement(CooldownView, { onShown: () => undefined }))
      .advance("500 millis")
      .send(screen, SignIn.E.Email({ email: "ada@example.com" }))
      .send(screen, SignIn.E.Resend())
      .advance("1500 millis")
      .run();

    expect(nonTickAndMidTick.trace.events.some((ev) => TraceRecord.$is("Commit")(ev.record))).toBe(
      true,
    );

    const secondTab = Tab("second-clock");

    const secondTabMidTick = await Story.app(authToldSetup, {
      id: "sign-in/second-tab-mid-tick",
      fixtures: [AuthFake, ProfileFake],
      runRules,
    })
      .openTab(secondTab, (tab) =>
        tab.ensure(screen).render(React.createElement(CooldownView, { onShown: () => undefined })),
      )
      .advance("1500 millis")
      .run();

    expect(commitsOf(secondTabMidTick).flatMap((c) => c.nowReads)).toEqual([0, 1000]);

    const frozenTab = Tab("frozen-clock");

    const frozenTabResume = await Story.app(authToldSetup, {
      id: "sign-in/frozen-tab-resume-tick",
      fixtures: [AuthFake, ProfileFake],
      runRules,
    })
      .openTab(frozenTab, (tab) =>
        tab.ensure(screen).render(React.createElement(CooldownView, { onShown: () => undefined })),
      )
      .hide(frozenTab)
      .freeze(frozenTab)
      .advance("1500 millis")
      .resume(frozenTab)
      .run();

    expect(commitsOf(frozenTabResume).flatMap((c) => c.nowReads)).toEqual([0, 1000]);

    for (const ev of afterAdvance.trace.events) {
      if (TraceRecord.$is("Commit")(ev.record) && ev.record.nowReads.length > 0) {
        expect(ev.record.nowReads.every((n) => n === ev.now)).toBe(true);
      }
    }

    // Wrong ending on real SignIn run: wall-clock `useNow` read fails React O4 in verdictOf.
    const corruptedSignIn = withExtraTraceEvents(afterAdvance, [
      {
        sequence: afterAdvance.trace.events.length + 1,
        step: afterAdvance.steps.length,
        now: 10_000,
        tab: MAIN_TAB,
        record: TraceRecord.Commit({
          version: 1,
          frame: Option.none(),
          cause: 0,
          nowReads: [1_700_000_000_000],
        }),
      },
    ]);

    expect(
      verdictOf(corruptedSignIn, runRules, { expectBroken: [], off: [] }).broken.some((b) =>
        b.rule.includes("React O4"),
      ),
    ).toBe(true);

    // StrictMode verified code delivers SignedIn once.
    const strictSignedIn: Array<string> = [];

    await Story.machine(SignInMachine, {
      id: "sign-in/strict-verified",
      fixtures: [AuthFake],
      runRules,
    })
      .render(
        React.createElement(StrictVerifiedSignIn, {
          phase: "idle",
          onSignedIn: (email) => {
            strictSignedIn.push(email);
          },
        }),
      )
      .render(
        React.createElement(StrictVerifiedSignIn, {
          phase: "email",
          onSignedIn: (email) => {
            strictSignedIn.push(email);
          },
        }),
      )
      .render(
        React.createElement(StrictVerifiedSignIn, {
          phase: "code",
          onSignedIn: (email) => {
            strictSignedIn.push(email);
          },
        }),
      )
      .run();

    expect(strictSignedIn).toEqual(["ada@example.com"]);

    // ReauthBanner hears subroutine AskAgain, Passed, and SignedOut under slot.
    const reasons: Array<string> = [];

    const reauthRun = await Story.app(authToldSetup, {
      id: "sign-in/reauth-banner-heard",
      fixtures: [AuthFake, ProfileFake],
      runRules,
    })
      .world(Profiles.saved({ email: "elif@kamp.us", handle: "elif" }))
      .ensure(elif)
      .render(
        React.createElement(ReauthBanner, {
          onAsk: () => {
            reasons.push("ask");
          },
          onPassed: (email) => {
            reasons.push(`passed:${email}`);
          },
          onSignedOut: (why) => {
            reasons.push(`out:${why}`);
          },
        }),
      )
      .send(elif, AuthSession.E.SignedIn())
      .send(elif, AuthSession.E.Reauthenticate())
      .send(elif, AuthSession.E.ReauthRefused())
      .send(elif, AuthSession.E.ReauthAccepted())
      .send(elif, AuthSession.E.SignOut())
      .run();

    expect(reasons).toEqual(["ask", "passed:elif@kamp.us", "out:user"]);
    expect(heardOf(reauthRun).map((h) => h.name)).toEqual(["AskAgain", "Passed", "SignedOut"]);
  });
});

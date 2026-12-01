import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import * as React from "react";
import { Board } from "../../../fixtures/kanban/machines/board.ts";
import { SuspendedChecklist } from "../../../fixtures/kanban/pending/bar-harness.tsx";
import { roadmap } from "../../../fixtures/kanban/told-app.ts";
import { toldFilled } from "../../../fixtures/kanban/stories/told.ts";
import { QuantityPicker } from "../../../fixtures/number-input/line-stepper.tsx";
import { StepperMachine } from "../../../fixtures/number-input/machines/stepper.ts";
import {
  DefaultPropsStepper,
  NudgeStepper,
  TransitionPicker,
} from "../../../fixtures/number-input/pending/picker-views.tsx";
import { runRules } from "../../../fixtures/rules.ts";
import { SearchPage } from "../../../fixtures/search/machines/search-page.ts";
import { PageBoundary } from "../../../fixtures/search/pending/page-boundary.tsx";
import { otherPage, page, searchResultsSetup } from "../../../fixtures/search/results-app.ts";
import { SearchFake } from "../../../fixtures/search/server/layer.ts";
import { AuthSession } from "../../../fixtures/sign-in/machines/session.ts";
import { SignIn } from "../../../fixtures/sign-in/machines/sign-in.ts";
import { CooldownView } from "../../../fixtures/sign-in/pending/countdown-view.tsx";
import { ReauthBanner } from "../../../fixtures/sign-in/reauth-view.tsx";
import { AuthFake, ProfileFake } from "../../../fixtures/sign-in/server/layer.ts";
import { authToldSetup, elif, screen } from "../../../fixtures/sign-in/told-app.ts";
import { Evidence } from "../../../src/host/internals.ts";
import { Story } from "../../../src/host/testing/index.ts";
import {
  commitsOf,
  heardOf,
  propsChangedOf,
  renderStep,
  selectorThrowsOf,
} from "./story-render.ts";

// End-to-end Stories and Stories of the wrong ending across four unrelated fixture apps
// (kanban, number-input, search, sign-in; Stories R31; React O2-O5).

describe("React rule Stories across four unrelated apps (Stories R31; React O2-O5)", () => {
  it("kanban (React O3): suspended bar hears nothing from pre-commit CheckAll; once committed, subsequent CheckAll hears once (wrong ending: pre-commit Draft heard)", async () => {
    const checks: Array<string> = [];

    const onChecked = (text: string) => {
      checks.push(text);
    };

    const suspended = renderStep(
      toldFilled("kanban/bar-suspended"),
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

    const preCommitRun = await suspended.run();

    expect(heardOf(preCommitRun)).toEqual([]);

    const committed = renderStep(
      suspended,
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

    const run = await committed.run();
    const heard = heardOf(run);

    expect(checks).toEqual(["Bisect"]);
    expect(heard.map((h) => h.payload["text"])).toEqual(["Bisect"]);
    expect(heard.every((h) => h.commit > h.turn)).toBe(true);
  });

  it("number-input (React O2): render props 3->5->5 queue once, left-out returns to default, layout overtakes passive send, discarded transition queues nothing (wrong ending: discarded or late PropsChanged)", async () => {
    const picker = renderStep(
      renderStep(
        renderStep(
          Story.machine(StepperMachine, {
            id: "number-input/picker-props",
            runRules,
            props: { value: 1, max: 3 },
          }),
          React.createElement(QuantityPicker, { stock: Option.some(3) }),
        ),
        React.createElement(QuantityPicker, { stock: Option.some(5) }),
      ),
      React.createElement(QuantityPicker, { stock: Option.some(5) }),
    );

    const pickerRun = await picker.run();

    expect(propsChangedOf(pickerRun).map((e) => e.props["max"])).toEqual([5]);

    const defaults = await renderStep(
      renderStep(
        Story.machine(StepperMachine, {
          id: "number-input/picker-defaults",
          runRules,
          props: { value: 1, max: 4 },
        }),
        React.createElement(DefaultPropsStepper, { max: Option.some(4) }),
      ),
      React.createElement(DefaultPropsStepper, { max: Option.none() }),
    ).run();

    expect(propsChangedOf(defaults).map((e) => e.props["max"])).toEqual([null]);

    const layoutOrder = await renderStep(
      renderStep(
        Story.machine(StepperMachine, {
          id: "number-input/effect-after-props",
          runRules,
          props: { value: 1, max: 5 },
        }),
        React.createElement(NudgeStepper, { max: 5 }),
      ),
      React.createElement(NudgeStepper, { max: 1 }),
    ).run();

    expect(layoutOrder.evidence.filter(Evidence.$is("Denied")).map((e) => e.reasons)).toEqual([
      ["AtBound"],
    ]);

    const transition = await renderStep(
      renderStep(
        renderStep(
          Story.machine(StepperMachine, {
            id: "number-input/picker-transition-discarded",
            runRules,
            props: { value: 1, max: 3 },
          }),
          React.createElement(TransitionPicker, { stock: 3, suspended: false }),
        ),
        React.createElement(TransitionPicker, { stock: 2, suspended: true }),
        { transition: true },
      ),
      React.createElement(TransitionPicker, { stock: 4, suspended: false }),
    ).run();

    expect(propsChangedOf(transition).map((e) => e.props["max"])).toEqual([4]);
  });

  it("search (React O5): throwing selector runs once per snapshot across boundary resets and otherPage moves", async () => {
    const story = renderStep(
      renderStep(
        Story.app(searchResultsSetup, {
          id: "search/selector-cached",
          fixtures: [SearchFake],
          runRules,
        })
          .ensure(page)
          .ensure(otherPage),
        React.createElement(PageBoundary, { resetKey: 0 }),
      )
        .send(page, SearchPage.E.Search({ q: "flow" }))
        .send(page, SearchPage.E.Page({ page: 3 }))
        .checkpoint("failedOnPage3")
        .send(otherPage, SearchPage.E.Search({ q: "other" })),
      React.createElement(PageBoundary, { resetKey: 1 }),
    )
      .checkpoint("resetUnchanged")
      .send(page, SearchPage.E.Page({ page: 4 }))
      .checkpoint("recoveredOnPage4");

    const run = await story.run();

    expect(run.checkpoints.recoveredOnPage4.read(page)?.memory.page).toBe(4);
    expect(selectorThrowsOf(run).map((t) => t.cached)).toEqual([false, true]);
  });

  it("sign-in (React O4, O3): countdown updates on TestClock advance and ReauthBanner hears subroutine emits after commit (wrong ending: wall-clock or stale useNow)", async () => {
    const countdown = renderStep(
      Story.app(authToldSetup, {
        id: "sign-in/resend-countdown-view",
        fixtures: [AuthFake, ProfileFake],
        runRules,
      }).ensure(screen),
      React.createElement(CooldownView),
    )
      .send(screen, SignIn.E.Email({ email: "ada@example.com" }))
      .send(screen, SignIn.E.Resend())
      .checkpoint("t0")
      .advance("10 seconds")
      .checkpoint("t10");

    const countdownRun = await countdown.run();
    const reads = commitsOf(countdownRun).flatMap((c) => c.nowReads);

    expect(countdownRun.checkpoints.t0.now).toBe(0);
    expect(countdownRun.checkpoints.t10.now).toBe(10_000);
    expect(reads.at(0)).toBe(0);
    expect(reads.at(-1)).toBe(10_000);

    const reasons: Array<string> = [];

    const reauth = renderStep(
      Story.app(authToldSetup, {
        id: "sign-in/reauth-banner-heard",
        fixtures: [AuthFake, ProfileFake],
        runRules,
      }).ensure(elif),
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
      .send(elif, AuthSession.E.SignOut());

    const reauthRun = await reauth.run();

    expect(reasons).toEqual(["ask", "passed:elif@kamp.us", "out:user"]);
    expect(heardOf(reauthRun).map((h) => h.name)).toEqual(["AskAgain", "Passed", "SignedOut"]);
  });
});

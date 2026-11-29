import { Deferred, Effect, Layer, Option } from "effect";
import * as React from "react";
import { act, startTransition, Suspense, useEffect } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { ChecklistBar } from "../../fixtures/kanban/board-view.tsx";
import { CardMenuButton } from "../../fixtures/kanban/card-menu-view.tsx";
import { Board } from "../../fixtures/kanban/machines/board.ts";
import { QuantityPicker } from "../../fixtures/number-input/line-stepper.tsx";
import { Stepper, StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { ResultsPager } from "../../fixtures/search/pager-view.tsx";
import { Pager, PagerMachine } from "../../fixtures/search/machines/pager.ts";
import { globex } from "../../fixtures/session/app.ts";
import { Org, OrgMachine } from "../../fixtures/session/machines/org.ts";
import { SignInScreen } from "../../fixtures/sign-in/sign-in-view.tsx";
import { SignInMachine } from "../../fixtures/sign-in/machines/sign-in.ts";
import { AuthApi } from "../../fixtures/sign-in/services.ts";
import { Evidence } from "../../src/host/internals.ts";
import { type Actor, app, type LocalActor, runtimeSetup } from "../../src/index.ts";
import { useActor, useActorByRef, useView } from "../../src/react/index.ts";
import { click, focused, markedClick, press, submit, the, withText } from "../react/events.ts";
import { Caught, onTestClock, provided, recorded } from "../react/harness.ts";
import { cardMenuRuntime, roadmapWithItems } from "../react/kanban.ts";
import { renderDom, waitFor } from "./react-dom.ts";

// The React bindings' rules in a real browser (React O2 to O5; Host R3, R15): the happy-dom
// cases of tests/react replayed where focus, events and scheduling are the browser's own.

const stepperApp = app({ id: "number-input", machines: { stepper: StepperMachine } });

const readiedStepper = async () => {
  const runtime = runtimeSetup({ app: stepperApp }).construct();
  await Effect.runPromise(runtime.ready());

  return runtime;
};

const stepperProps = (all: ReadonlyArray<Evidence>) =>
  all.filter(Evidence.$is("PropsChanged")).filter((e) => e.actor.machine === "Number/Stepper");

describe("props from a render in a real browser (React O2; Changes R20)", () => {
  it("React O2: the first frame shows the render's props, and a changed stock is one props update", async () => {
    const runtime = await readiedStepper();
    const log = recorded(runtime);

    const view = await renderDom(
      provided(runtime, React.createElement(QuantityPicker, { stock: Option.some(3) })),
    );

    try {
      const shown = () => the(view.container, "[data-qty]");

      expect([shown().getAttribute("data-max"), shown().getAttribute("data-value")]).toEqual([
        "3",
        "1",
      ]);

      await view.rerender(
        provided(runtime, React.createElement(QuantityPicker, { stock: Option.some(5) })),
      );
      await view.rerender(
        provided(runtime, React.createElement(QuantityPicker, { stock: Option.some(5) })),
      );

      expect(stepperProps(log.all).map((e) => e.props["max"])).toEqual([5]);
      expect(shown().getAttribute("data-max")).toBe("5");
    } finally {
      log.stop();
      await view.unmount();
    }
  });

  it("React O2 (Story of the wrong ending): a child's effect in the commit that lowered max is refused AtBound", async () => {
    const runtime = await readiedStepper();
    const log = recorded(runtime);

    const Nudge = ({
      stepper,
      max,
    }: {
      readonly stepper: LocalActor<typeof Stepper>;
      readonly max: number;
    }) => {
      useEffect(() => {
        if (max === 1) stepper.send(Stepper.E.Press({ direction: 1, size: "step" }));
      }, [stepper, max]);

      return null;
    };

    const Field = ({ max }: { readonly max: number }) => {
      const stepper = useActor(StepperMachine, { props: { value: 1, max } });

      return React.createElement(Nudge, { stepper, max });
    };

    const view = await renderDom(provided(runtime, React.createElement(Field, { max: 5 })));

    try {
      await view.rerender(provided(runtime, React.createElement(Field, { max: 1 })));

      expect(log.all.filter(Evidence.$is("Denied")).map((d) => d.reasons)).toEqual([["AtBound"]]);
    } finally {
      log.stop();
      await view.unmount();
    }
  });

  it("React O2 (Story of the wrong ending): a render discarded in a suspended transition queues no props update", async () => {
    const runtime = await readiedStepper();
    const log = recorded(runtime);
    const gate = Effect.runSync(Deferred.make<void>());
    const control = { set: (_next: { readonly stock: number; readonly blocked: boolean }) => {} };

    const Gate = ({ blocked }: { readonly blocked: boolean }) => {
      if (blocked && !Effect.runSync(Deferred.isDone(gate)))
        throw Effect.runPromise(Deferred.await(gate));

      return null;
    };

    const Page = () => {
      const [state, setState] = React.useState({ stock: 5, blocked: false });
      control.set = setState;

      return React.createElement(
        Suspense,
        { fallback: React.createElement("p", { "data-waiting": "yes" }) },
        React.createElement(QuantityPicker, { stock: Option.some(state.stock) }),
        React.createElement(Gate, { blocked: state.blocked }),
      );
    };

    const view = await renderDom(provided(runtime, React.createElement(Page)));

    try {
      await act(async () => {
        startTransition(() => control.set({ stock: 2, blocked: true }));
      });

      expect(stepperProps(log.all)).toEqual([]);

      await act(async () => {
        Effect.runSync(Deferred.succeed(gate, undefined));
        await Effect.runPromise(Deferred.await(gate));
      });

      expect(stepperProps(log.all).map((e) => e.props["max"])).toEqual([2]);
    } finally {
      log.stop();
      await view.unmount();
    }
  });
});

describe("emits after the commit in a real browser (React O3; Host R3, I4)", () => {
  it("Host I4; React O3: Escape's Focus runs after the commit that closed the menu, and the button really takes focus", async () => {
    const runtime = await cardMenuRuntime();
    const calls: Array<string> = [];

    const view = await renderDom(
      provided(
        runtime,
        React.createElement(CardMenuButton, {
          card: "c1",
          board: "roadmap",
          workspace: "w1",
          priority: "medium",
          readOnly: false,
          onChose: (item) => void calls.push(`chose ${item}`),
          onPriority: () => undefined,
          onFocus: (menuShown) =>
            void calls.push(`focus with the menu ${menuShown ? "shown" : "gone"}`),
        }),
      ),
    );

    try {
      const trigger = the(view.container, "#menu-c1");

      await click(trigger);
      await press(trigger, "Escape");

      expect(calls).toEqual(["focus with the menu gone"]);
      expect(focused()).toBe(trigger);
    } finally {
      await view.unmount();
    }
  });

  it("Host R3; React O3: Read the page again is heard once, after the click's commit, never inside the click", async () => {
    const runtime = runtimeSetup({
      app: app({ id: "search", machines: { pager: PagerMachine } }),
    }).construct();

    await Effect.runPromise(runtime.ready());
    const pages: Array<readonly [number, boolean]> = [];
    const marked = markedClick();

    const view = await renderDom(
      provided(
        runtime,
        React.createElement(ResultsPager, {
          total: 50,
          size: 10,
          onPage: (page) => void pages.push([page, marked.inside()]),
        }),
      ),
    );

    try {
      await marked.click(withText(view.container, "button", "Read the page again"));

      expect(pages).toEqual([[0, false]]);
    } finally {
      await view.unmount();
    }
  });

  it("React O3; Strict Mode: the doubled effects hear a check once, and a server render of the bar hears nothing", async () => {
    const { runtime, board } = await roadmapWithItems();
    const heard: Array<string> = [];

    const bar = (side: string, strict: boolean) =>
      provided(
        runtime,
        React.createElement(ChecklistBar, {
          cards: ["c1"],
          onChecked: (text) => void heard.push(`${side} ${text}`),
        }),
        strict,
      );

    expect(renderToString(bar("server", false))).toContain("Check all on");

    await act(async () => {
      board.send(Board.E.CheckAll({ card: "c1" }));
    });

    const view = await renderDom(bar("client", true));

    try {
      await act(async () => {
        board.send(Board.E.AddItem({ card: "c1", id: "i2", text: "Review", signOff: false }));
      });
      await click(the(view.container, "button"));

      expect(heard).toEqual(["client Draft", "client Review"]);
    } finally {
      await view.unmount();
    }
  });
});

const runs = { count: 0 };

const labelOf = (s: { readonly memory: { readonly page: number } }) => {
  runs.count += 1;

  if (s.memory.page === 2) throw new Error("no label for page 3");

  return `page ${String(s.memory.page + 1)}`;
};

const PageLabel = ({ pager }: { readonly pager: Actor<typeof Pager> }) =>
  React.createElement("span", { "data-label": "yes" }, useView(pager, labelOf));

describe("views in a real browser (React O4, O5)", () => {
  it("React O5: a failing selector runs once for its snapshot, and a reset rethrows the same error unrun", async () => {
    const runtime = runtimeSetup({
      app: app({ id: "search", machines: { pager: PagerMachine } }),
    }).construct();

    await Effect.runPromise(runtime.ready());
    const pager = runtime.createActor(PagerMachine, { input: {}, props: { total: 50, size: 10 } });
    const caught: Array<unknown> = [];

    const page = (reset: number) =>
      provided(
        runtime,
        React.createElement(
          Caught,
          { key: reset, onError: (e: unknown) => void caught.push(e) },
          React.createElement(PageLabel, { pager }),
        ),
      );

    const view = await renderDom(page(0));

    try {
      const before = runs.count;

      await act(async () => {
        pager.send(Pager.E.Go({ page: 2 }));
      });
      await view.rerender(page(1));

      expect(runs.count - before).toBe(1);
      expect(caught).toHaveLength(2);
      expect(caught[1]).toBe(caught[0]);
    } finally {
      await view.unmount();
    }
  });

  it("React O4: the resend countdown reads the Runtime Clock: 30 at epoch 0, 20 once it moves 10 seconds", async () => {
    const clock = onTestClock(
      app({ id: "auth", machines: { signIn: SignInMachine } }),
      Layer.succeed(AuthApi, AuthApi.of({ begin: () => Effect.void, verify: () => Effect.void })),
    );

    const view = await renderDom(
      provided(clock.runtime, React.createElement(SignInScreen, { onSignedIn: () => undefined })),
    );

    try {
      const form = () => view.container.querySelector("form");

      const left = () =>
        view.container.querySelector("[data-resend-in]")?.getAttribute("data-resend-in");

      await submit(view.container, "ada@example.com");
      await waitFor(() => form()?.getAttribute("data-state") === "CODE");
      await click(withText(view.container, "button", "Resend code"));
      await waitFor(() => left() === "30");

      expect(left()).toBe("30");

      await act(async () => {
        await clock.adjust("10 seconds");
      });
      await waitFor(() => left() === "20");

      expect(left()).toBe("20");
    } finally {
      await view.unmount();
      clock.close();
    }
  });
});

const OrgName = ({ org }: { readonly org: Actor<typeof Org> }) =>
  React.createElement("span", {
    "data-org": useView(org, (s) => s.memory.name),
    "data-lifecycle": useView(org, (s) => s.lifecycle),
  });

const OtherOrg = () => {
  const org = useActorByRef(globex);

  return org === null
    ? React.createElement("span", { "data-org": "none" })
    : React.createElement(OrgName, { org });
};

describe("reads in a real browser (Host R15; React O4)", () => {
  it("Host R15: globex, renamed then disposed, looks up to its last name, disposed", async () => {
    const runtime = runtimeSetup({
      app: app({ id: "workspace", machines: { org: OrgMachine } }),
    }).construct();

    await Effect.runPromise(runtime.ready());
    runtime.ensureActor(globex).send(Org.E.Rename({ name: "Globex Corp" }));
    runtime.disposeActor(globex);
    const view = await renderDom(provided(runtime, React.createElement(OtherOrg)));

    try {
      const shown = the(view.container, "[data-org]");

      expect([shown.getAttribute("data-org"), shown.getAttribute("data-lifecycle")]).toEqual([
        "Globex Corp",
        "disposed",
      ]);
    } finally {
      await view.unmount();
    }
  });

  it("React O4 (Story of the wrong ending): a local disposed through its useActor handle shows its last props, disposed, never its initial snapshot", async () => {
    const runtime = await readiedStepper();
    const frames: Array<readonly [string, string]> = [];
    const handles: Array<LocalActor<typeof Stepper>> = [];

    const Held = () => {
      const stepper = useActor(StepperMachine, { props: { value: 2, max: 5 } });
      const lifecycle = useView(stepper, (s) => s.lifecycle);
      const value = useView(stepper, (s) => String(s.props.value));

      handles.splice(0, handles.length, stepper);
      frames.push([lifecycle, value]);

      return null;
    };

    const view = await renderDom(provided(runtime, React.createElement(Held)));

    try {
      const before = frames.length;

      await act(async () => {
        const [stepper] = handles;

        if (stepper !== undefined) runtime.disposeActor(stepper);
      });

      const after = frames.slice(before);

      expect(after.find(([lifecycle]) => lifecycle !== "active")).toEqual(["disposed", "2"]);
      expect(after).not.toContainEqual(["active", "null"]);
    } finally {
      await view.unmount();
    }
  });
});

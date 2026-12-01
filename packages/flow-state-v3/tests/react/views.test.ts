import { Effect, Layer } from "effect";
import * as React from "react";
import { act } from "react";
import { describe, expect, it } from "vite-plus/test";
import { switchedOn } from "../switches.ts";
import { Pager, PagerMachine } from "../../fixtures/search/machines/pager.ts";
import { SignInScreen } from "../../fixtures/sign-in/sign-in-view.tsx";
import { SignInMachine } from "../../fixtures/sign-in/machines/sign-in.ts";
import { AuthApi } from "../../fixtures/sign-in/services.ts";
import { type Actor, app, runtimeSetup } from "../../src/index.ts";
import { useView } from "../../src/react/index.ts";
import { renderInDom, waitUntil } from "./dom.ts";
import { click, submit, withText } from "./events.ts";
import { Caught, onTestClock, provided } from "./harness.ts";

// Views (React O4, O5): a selector's exception is cached beside the snapshot it read and rethrown
// unchanged until that actor publishes again; time is read through the Runtime Clock.

const suite = describe.skipIf(!switchedOn("FLOW_REACT_DOM_TESTS"));

const runs = { count: 0 };

// A page label the view has no text for on page 3 (index 2): its selector throws there.
const labelOf = (s: { readonly memory: { readonly page: number } }) => {
  runs.count += 1;

  if (s.memory.page === 2) throw new Error("no label for page 3");

  return `page ${String(s.memory.page + 1)}`;
};

const PageLabel = ({ pager }: { readonly pager: Actor<typeof Pager> }) =>
  React.createElement("span", { "data-label": "yes" }, useView(pager, labelOf));

const PageNumber = ({ pager }: { readonly pager: Actor<typeof Pager> }) =>
  React.createElement(
    "span",
    { "data-number": "yes" },
    String(useView(pager, (s) => s.memory.page)),
  );

suite("a selector's exception is cached beside the snapshot it read (React O5)", () => {
  it("React O5 (Story of the wrong ending): the label's selector runs once for the page it cannot name, the boundary gets that error, a reset over the same page or after another pager's move rethrows it unrun, and the next move of this pager retries", async () => {
    const runtime = runtimeSetup({
      app: app({ id: "search", machines: { pager: PagerMachine } }),
    }).construct();

    await Effect.runPromise(runtime.ready());
    const pager = runtime.createActor(PagerMachine, { input: {}, props: { total: 50, size: 10 } });
    const other = runtime.createActor(PagerMachine, { input: {}, props: { total: 50, size: 10 } });
    const caught: Array<unknown> = [];

    const page = (reset: number) =>
      provided(
        runtime,
        React.createElement(
          React.Fragment,
          null,
          React.createElement(
            Caught,
            { key: reset, onError: (e: unknown) => void caught.push(e) },
            React.createElement(PageLabel, { pager }),
          ),
          React.createElement(PageNumber, { pager }),
        ),
      );

    const view = await renderInDom(page(0));

    try {
      const before = runs.count;

      await act(async () => {
        pager.send(Pager.E.Go({ page: 2 }));
      });

      expect(runs.count - before).toBe(1);
      expect(caught).toHaveLength(1);
      expect(view.container.querySelector("[data-number]")?.textContent).toBe("2");

      await act(async () => {
        other.send(Pager.E.Next());
      });
      await view.rerender(page(1));

      expect(runs.count - before).toBe(1);
      expect(caught).toHaveLength(2);
      expect(caught[1]).toBe(caught[0]);

      await act(async () => {
        pager.send(Pager.E.Go({ page: 3 }));
      });
      await view.rerender(page(2));

      expect(runs.count - before).toBe(2);
      expect(view.container.querySelector("[data-label]")?.textContent).toBe("page 4");
    } finally {
      await view.unmount();
    }
  });
});

suite("an inline selector is a new key each render (React O5)", () => {
  it("React O5: an inline label selector that fails is not cached across a boundary reset: the reset re-runs it, and the boundary gets a new error", async () => {
    const runtime = runtimeSetup({
      app: app({ id: "search", machines: { pager: PagerMachine } }),
    }).construct();

    await Effect.runPromise(runtime.ready());
    const pager = runtime.createActor(PagerMachine, { input: {}, props: { total: 50, size: 10 } });
    const caught: Array<unknown> = [];

    const InlineLabel = () =>
      React.createElement(
        "span",
        { "data-label": "yes" },
        useView(pager, (s) => labelOf(s)),
      );

    const page = (reset: number) =>
      provided(
        runtime,
        React.createElement(
          Caught,
          { key: reset, onError: (e: unknown) => void caught.push(e) },
          React.createElement(InlineLabel),
        ),
      );

    const view = await renderInDom(page(0));

    try {
      await act(async () => {
        pager.send(Pager.E.Go({ page: 2 }));
      });
      expect(caught).toHaveLength(1);
      const before = runs.count;

      await view.rerender(page(1));

      expect(runs.count - before).toBeGreaterThan(0);
      expect(caught).toHaveLength(2);
      expect(caught[1]).not.toBe(caught[0]);
    } finally {
      await view.unmount();
    }
  });
});

suite("time is read through the Runtime Clock (React O4)", () => {
  const signInClock = () =>
    onTestClock(
      app({ id: "auth", machines: { signIn: SignInMachine } }),
      Layer.succeed(AuthApi, AuthApi.of({ begin: () => Effect.void, verify: () => Effect.void })),
    );

  it("React O4 (Story of the wrong ending): the resend countdown starts at 30 on a clock at epoch 0 and reads 20 once that clock moves 10 seconds, never Date.now", async () => {
    const clock = signInClock();

    const view = await renderInDom(
      provided(clock.runtime, React.createElement(SignInScreen, { onSignedIn: () => undefined })),
    );

    try {
      const form = () => view.container.querySelector("form");

      await submit(view.container, "ada@example.com");
      await waitUntil(() => form()?.getAttribute("data-state") === "CODE");
      await click(withText(view.container, "button", "Resend code"));
      await waitUntil(() => form()?.getAttribute("data-state") === "COOLDOWN");

      const left = () =>
        view.container.querySelector("[data-resend-in]")?.getAttribute("data-resend-in");

      expect(left()).toBe("30");

      await act(async () => {
        await clock.adjust("10 seconds");
      });
      await waitUntil(() => left() === "20");

      expect(left()).toBe("20");
    } finally {
      await view.unmount();
      clock.close();
    }
  });

  it("React O3; Strict Mode: a verified code tells the page once who signed in", async () => {
    const clock = signInClock();
    const signedIn: Array<string> = [];

    const view = await renderInDom(
      provided(
        clock.runtime,
        React.createElement(SignInScreen, { onSignedIn: (email) => void signedIn.push(email) }),
        true,
      ),
    );

    try {
      const form = () => view.container.querySelector("form");

      await submit(view.container, "ada@example.com");
      await waitUntil(() => form()?.getAttribute("data-state") === "CODE");
      await submit(view.container, "123456");
      await waitUntil(() => form()?.getAttribute("data-state") === "DONE");

      expect(signedIn).toEqual(["ada@example.com"]);
    } finally {
      await view.unmount();
      clock.close();
    }
  });
});

import { Deferred, Effect, Layer } from "effect";
import * as React from "react";
import { act, Suspense } from "react";
import { describe, expect, it } from "vite-plus/test";
import { switchedOn } from "../switches.ts";
import { ChecklistBar } from "../../fixtures/kanban/board-view.tsx";
import { CardMenuButton } from "../../fixtures/kanban/card-menu-view.tsx";
import { Board } from "../../fixtures/kanban/machines/board.ts";
import { CardMenu, CardMenuMachine } from "../../fixtures/kanban/machines/card-menu.ts";
import { ResultsPager } from "../../fixtures/search/pager-view.tsx";
import { PagerMachine } from "../../fixtures/search/machines/pager.ts";
import { ReauthBanner } from "../../fixtures/sign-in/reauth-view.tsx";
import { AuthSession, AuthSessionMachine } from "../../fixtures/sign-in/machines/session.ts";
import { AuthApi, ProfileApi } from "../../fixtures/sign-in/services.ts";
import { elif } from "../../fixtures/sign-in/told-app.ts";
import { onReport } from "../../src/host/internals.ts";
import { app, runtimeSetup } from "../../src/index.ts";
import { useActor, useOnEmit, useView } from "../../src/react/index.ts";
import { renderInDom } from "./dom.ts";
import { click, focused, markedClick, press, the, withText } from "./events.ts";
import { provided } from "./harness.ts";
import { cardMenuRuntime, roadmapWithItems } from "./kanban.ts";

// Emits in React (React O3; Host R3, I4; Changes R19): a handler of the latest render runs after
// the commit of the first render whose snapshot is at or after the emit's turn, in turn order,
// never from a render React discards; a fragment's emits come under its instance name and a
// copy's handler hears its keys.

const suite = describe.skipIf(!switchedOn("FLOW_REACT_DOM_TESTS"));

type Heard = { readonly calls: Array<string> };

const menuFor = (heard: Heard, tag: string) =>
  React.createElement(CardMenuButton, {
    card: "c1",
    board: "roadmap",
    workspace: "w1",
    priority: "medium",
    readOnly: false,
    onChose: (item) => void heard.calls.push(`${tag} chose ${item}`),
    onPriority: () => undefined,
    onFocus: (menuShown) =>
      void heard.calls.push(`focus with the menu ${menuShown ? "shown" : "gone"}`),
  });

suite("a handler runs after the commit that shows its turn (React O3; Host R3, I4)", () => {
  it("Host I4; React O3: Escape's Focus runs once the render showing the menu closed has committed: the items are gone and the button takes focus", async () => {
    const runtime = await cardMenuRuntime();
    const heard: Heard = { calls: [] };
    const view = await renderInDom(provided(runtime, menuFor(heard, "first")));

    try {
      const trigger = the(view.container, "#menu-c1");

      await click(trigger);
      expect(view.container.querySelector("[role=menu]")).not.toBeNull();
      await press(trigger, "Escape");

      expect(heard.calls).toEqual(["focus with the menu gone"]);
      expect(focused()).toBe(trigger);
    } finally {
      await view.unmount();
    }
  });

  it("Changes R19; React O3: Rename's Chose and Focus, emitted in one turn, run in turn order, each once, by the latest render's handlers", async () => {
    const runtime = await cardMenuRuntime();
    const heard: Heard = { calls: [] };
    const view = await renderInDom(provided(runtime, menuFor(heard, "first")));

    try {
      await view.rerender(provided(runtime, menuFor(heard, "latest")));
      await click(the(view.container, "#menu-c1"));
      await click(withText(view.container, "[role=menu] button", "Rename"));

      expect(heard.calls).toEqual(["latest chose rename", "focus with the menu gone"]);
    } finally {
      await view.unmount();
    }
  });

  it("Host R3; React O3: Read the page again tells the list its page though no snapshot changed, once, after the click's commit, never inside the click", async () => {
    const runtime = runtimeSetup({
      app: app({ id: "search", machines: { pager: PagerMachine } }),
    }).construct();

    await Effect.runPromise(runtime.ready());
    const pages: Array<readonly [number, boolean]> = [];
    const marked = markedClick();

    const view = await renderInDom(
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
});

suite("handlers that name other emits keep what is owed (React O3)", () => {
  it("React O3 (Story of the wrong ending): a menu whose handlers name one more emit once it closes still hears Rename's Chose and Focus, by the render that shows it closed", async () => {
    const runtime = await cardMenuRuntime();
    const heard: Array<string> = [];

    const Menu = () => {
      const menu = useActor(CardMenuMachine, {
        input: { card: "c1", board: "roadmap", workspace: "w1" },
        props: { triggers: ["menu-c1"], readOnly: false, priority: "medium" },
      });

      const open = useView(menu, (s) => s.state.startsWith("OPEN"));
      const tag = open ? "open" : "closed";

      const chose = ({ item }: { readonly item: string }) =>
        void heard.push(`${tag} chose ${item}`);

      const focus = () => void heard.push(`${tag} focus`);

      useOnEmit(
        menu,
        open
          ? { Chose: chose, Focus: focus }
          : { Chose: chose, Focus: focus, Prioritized: () => undefined },
      );

      return React.createElement(
        "div",
        null,
        React.createElement(
          "button",
          { id: "menu-c1", onClick: () => menu.send(CardMenu.E.Open({ trigger: "menu-c1" })) },
          "⋯",
        ),
        React.createElement(
          "button",
          { id: "rename", onClick: () => menu.send(CardMenu.E.Choose({ item: "rename" })) },
          "Rename",
        ),
      );
    };

    const view = await renderInDom(provided(runtime, React.createElement(Menu)));

    try {
      await click(the(view.container, "#menu-c1"));
      await click(the(view.container, "#rename"));

      expect(heard).toEqual(["closed chose rename", "closed focus"]);
    } finally {
      await view.unmount();
    }
  });
});

suite("a copy's handler hears its keys (React O3; Changes R19)", () => {
  it("React O3: checking all on two cards tells the bar each item's text with the column, card and item keys, outermost first; after unmount nothing more is heard", async () => {
    const { runtime, board } = await roadmapWithItems();
    const heard: Array<readonly [string, ReadonlyArray<string>]> = [];

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(ChecklistBar, {
          cards: ["c1", "c3"],
          onChecked: (text, keys) => void heard.push([text, keys]),
        }),
      ),
    );

    try {
      for (const button of view.container.querySelectorAll("button")) await click(button);

      expect(heard).toEqual([
        ["Draft", ["todo", "c1", "i1"]],
        ["Bisect", ["doing", "c3", "i1"]],
      ]);
    } finally {
      await view.unmount();
    }

    await act(async () => {
      board.send(Board.E.AddItem({ card: "c1", id: "i2", text: "Review", signOff: false }));
      board.send(Board.E.CheckAll({ card: "c1" }));
    });

    expect(heard).toHaveLength(2);
  });
});

suite("a render React discards delivers nothing (React O3)", () => {
  it("React O3 (Story of the wrong ending): an emit before the hook's first commit is never heard: a check while the bar's first render is suspended; once it commits, the next check tells each item once", async () => {
    const { runtime, board } = await roadmapWithItems();
    const gate = Effect.runSync(Deferred.make<void>());
    const heard: Array<string> = [];

    const Gate = () => {
      if (!Effect.runSync(Deferred.isDone(gate))) throw Effect.runPromise(Deferred.await(gate));

      return null;
    };

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(
          Suspense,
          { fallback: React.createElement("p", { "data-waiting": "yes" }) },
          React.createElement(ChecklistBar, {
            cards: ["c1"],
            onChecked: (text) => void heard.push(text),
          }),
          React.createElement(Gate),
        ),
      ),
    );

    try {
      await act(async () => {
        board.send(Board.E.CheckAll({ card: "c1" }));
      });
      expect(heard).toEqual([]);

      await act(async () => {
        Effect.runSync(Deferred.succeed(gate, undefined));
        await Effect.runPromise(Deferred.await(gate));
      });
      await act(async () => {
        board.send(Board.E.AddItem({ card: "c1", id: "i2", text: "Review", signOff: false }));
        board.send(Board.E.CheckAll({ card: "c1" }));
      });

      expect(heard).toEqual(["Draft", "Review"]);
    } finally {
      await view.unmount();
    }
  });

  it("React O3; Strict Mode: the doubled render and effects hear each check once", async () => {
    const { runtime } = await roadmapWithItems();
    const heard: Array<string> = [];

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(ChecklistBar, {
          cards: ["c1"],
          onChecked: (text) => void heard.push(text),
        }),
        true,
      ),
    );

    try {
      await click(the(view.container, "button"));

      expect(heard).toEqual(["Draft"]);
    } finally {
      await view.unmount();
    }
  });
});

suite("handlers are guarded and fragments heard by slot (Changes R19; React O3)", () => {
  it("Changes R19: a Chose handler that throws is reported, and the turn's Focus still runs", async () => {
    const runtime = await cardMenuRuntime();
    const reports: Array<string> = [];
    const listening = onReport(runtime, () => void reports.push("reported"));
    const heard: Heard = { calls: [] };

    const menu = React.createElement(CardMenuButton, {
      card: "c1",
      board: "roadmap",
      workspace: "w1",
      priority: "medium",
      readOnly: false,
      onChose: () => {
        throw new Error("the rename dialog failed to open");
      },
      onPriority: () => undefined,
      onFocus: (menuShown) =>
        void heard.calls.push(`focus with the menu ${menuShown ? "shown" : "gone"}`),
    });

    const view = await renderInDom(provided(runtime, menu));

    try {
      await click(the(view.container, "#menu-c1"));
      await click(withText(view.container, "[role=menu] button", "Rename"));

      expect(heard.calls).toEqual(["focus with the menu gone"]);
      expect(reports).toEqual(["reported"]);
    } finally {
      listening();
      await view.unmount();
    }
  });

  it("React O3: the session's sign-in-again step, a subroutine, is heard under its slot: two asks, then passed with the email", async () => {
    const services = Layer.mergeAll(
      Layer.succeed(
        ProfileApi,
        ProfileApi.of({
          setUsername: ({ handle }) => Effect.succeed({ handle }),
          me: () => Effect.succeed({ handle: "elif", refreshToken: "r-1" }),
        }),
      ),
      Layer.mock(AuthApi)({}),
    );

    const runtime = runtimeSetup({
      app: app({ id: "auth", machines: { session: AuthSessionMachine } }),
      services,
    }).construct();

    await Effect.runPromise(runtime.ready());
    const session = runtime.ensureActor(elif);
    session.send(AuthSession.E.SignedIn());
    const heard: Array<string> = [];

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(ReauthBanner, {
          onAsk: () => void heard.push("ask"),
          onPassed: (email) => void heard.push(`passed ${email}`),
          onSignedOut: (why) => void heard.push(`signed out ${why}`),
        }),
      ),
    );

    try {
      await act(async () => {
        session.send(AuthSession.E.Reauthenticate());
        session.send(AuthSession.E.ReauthRefused());
        session.send(AuthSession.E.ReauthRefused());
        session.send(AuthSession.E.ReauthAccepted());
      });

      expect(heard).toEqual(["ask", "ask", "passed elif@kamp.us"]);
    } finally {
      await view.unmount();
    }
  });
});

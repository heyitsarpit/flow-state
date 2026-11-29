// @vitest-environment happy-dom -- Base UI reads the DOM globals when it loads
/* oxlint-disable flow-state/no-host-apis, flow-state/no-event-name-filter, lint-bomb/no-hand-tagged-literal, lint-bomb/no-nullish-function-contracts, lint-bomb/no-tag-literal-comparison -- happy-dom gestures; inspector records read as data; Fired records are the Plan's plain data, not evidence; a ref takes React's null */
import { Effect, Option } from "effect";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { describe, expect, it } from "vite-plus/test";
import { mailSearch, rowMenu } from "../../fixtures/session/mail-app.ts";
import { MailSearch, MailSearchMachine } from "../../fixtures/session/machines/mail-search.ts";
import { RowMenu, RowMenuMachine } from "../../fixtures/session/machines/row-menu.ts";
import { mailArchive } from "../../fixtures/session/stories/mail.ts";
import { InboxMachine } from "../../fixtures/session/machines/inbox.ts";
import { mainInbox } from "../../fixtures/session/app.ts";
import { Inbox } from "../../fixtures/session/machines/inbox.ts";
import { app, runtimeSetup } from "../../src/index.ts";
import { attachInspector } from "../../src/host/inspect.ts";
import { loose } from "../../src/test/loose.ts";
import { pauseMs, renderInDom } from "../react/dom.ts";
import { frameWhere, mailTree, playMail, tracked } from "./harness.tsx";
import { UnlistedButton } from "../../fixtures/session/mail-view.tsx";
import { menuTour } from "../../fixtures/session/presentations/mail.ts";
import { handle } from "../../src/react/index.ts";
import { type Origin, surfaceOf } from "../../src/index.ts";
import { type Fired, frameSurface, observe } from "../../src/host/testing/index.ts";

// Sends through the bridge on a live Runtime: one per change, the user's handler first, origin
// recorded (Presentation R1-R5; V7, V8, V9's untrusted half, V15).

const liveMail = async () => {
  const runtime = runtimeSetup({
    app: app({
      id: "workspace",
      machines: { inbox: InboxMachine, mailSearch: MailSearchMachine, rowMenu: RowMenuMachine },
    }),
  }).construct();

  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test readies its Runtime at its own boundary
  await Effect.runPromise(runtime.ready());
  const inbox = runtime.ensureActor(mainInbox);
  inbox.send(Inbox.E.Arrive({ id: "m-7", from: "ada", at: 1, replyTo: "" }));
  inbox.send(Inbox.E.Arrive({ id: "m-8", from: "bob", at: 2, replyTo: "" }));
  const surface = surfaceOf(runtime);
  const fired: Array<Fired> = [];
  observe(surface).subscribe((r) => {
    if ("origin" in r) fired.push(r);
  });
  const confirms = { answer: true };
  const seen = tracked();

  const view = await renderInDom(mailTree(surface, { seen, confirm: () => confirms.answer }));

  const menu = () => Option.getOrThrow(runtime.ensureActor(rowMenu).getSnapshot());

  return {
    view,
    seen,
    fired,
    confirms,
    menu,
    runtime,
    search: () => Option.getOrThrow(runtime.ensureActor(mailSearch).getSnapshot()),
    menuActor: () => surface.ensure(rowMenu).actor,
    searchActor: () => surface.ensure(mailSearch).actor,
    press: async (el: Element | null) => {
      if (el === null) throw new Error("no element to press");
      await act(async () => {
        // A mouse press as a browser fires it: Base UI opens a menu on mousedown.
        el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
        el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, detail: 1 }));
        el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "mouse" }));
        el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
        el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
        // The Runtime publishes the send's turn on its own task; the screen renders it then.
        await pauseMs(20);
      });
    },
    // A pointer press with no mouse events: Base UI dismisses on the pointerdown alone.
    pointer: async (el: Element) => {
      await act(async () => {
        el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
        el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "mouse" }));
        el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
        await pauseMs(20);
      });
    },
    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test disposes its Runtime at its own boundary
    dispose: async () => {
      await view.unmount();
      await Effect.runPromise(runtime.dispose());
    },
  };
};

const sentTags = (fired: ReadonlyArray<Fired>) =>
  fired.flatMap((f) => (f.event === null ? [] : [f.event._tag]));

describe("Presentation sends", () => {
  it("V7, Presentation R3: trigger press, item press, Escape and an outside press each send once; item-press maps to nothing; reasons reach origin (wrong ending: two sends for one press, or a Close after Archive)", async () => {
    const live = await liveMail();

    try {
      await live.press(live.view.container.querySelector('[aria-label="Actions for ada"]'));
      expect(live.menu().state).toBe("OPEN");
      await live.press(document.querySelector("[role=menuitem]"));
      expect(live.menu().memory.archived).toEqual(["m-7"]);
      expect(live.menu().state).toBe("CLOSED");
      expect(sentTags(live.fired)).toEqual(["Open", "Archive"]);

      await live.press(live.view.container.querySelector('[aria-label="Actions for bob"]'));
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      await live.press(live.view.container.querySelector('[aria-label="Actions for bob"]'));
      await live.pointer(document.body);

      const closes = live.fired.filter((f) => f.event?._tag === "Close");
      expect(sentTags(live.fired)).toEqual(["Open", "Archive", "Open", "Close", "Open", "Close"]);
      expect(closes.map((f) => f.origin.reason)).toEqual(["escape-key", "outside-press"]);
      expect(closes.map((f) => f.origin.name)).toEqual(["onOpenChange", "onOpenChange"]);
    } finally {
      await live.dispose();
    }
  });

  it("V8, Presentation R1: handle.skip in the user's handler sends nothing; a submit that prevents default still sends; the user's ref and Flow's both get the element (wrong ending: a send after skip, a lost submit, or a lost ref)", async () => {
    const live = await liveMail();

    try {
      await live.press(live.view.container.querySelector('[aria-label="Actions for ada"]'));
      live.confirms.answer = false;
      await live.press(document.querySelector("[role=menuitem]"));
      expect(live.menu().memory.archived).toEqual([]);
      expect(sentTags(live.fired)).not.toContain("Archive");
      live.confirms.answer = true;
      await live.press(document.querySelector("[role=menuitem]"));
      expect(live.menu().memory.archived).toEqual(["m-7"]);

      const form = live.view.container.querySelector("form");
      const submit = new Event("submit", { bubbles: true, cancelable: true });
      await act(async () => {
        form?.dispatchEvent(submit);
      });
      expect(submit.defaultPrevented).toBe(true);
      expect(sentTags(live.fired)).toContain("Submitted");
      expect(live.seen.searches).toHaveLength(1);
    } finally {
      await live.dispose();
    }

    const run = await mailArchive.run();
    const surface = frameSurface(frameWhere(run, (f) => f.read(rowMenu)?.state === "OPEN"));
    const observed = observe(surface);
    const mine: Array<Element | null> = [];

    const spread = handle(
      surface.ensure(rowMenu).actor,
      { onClick: RowMenu.E.Archive() },
      { ref: (el: HTMLElement | null) => void mine.push(el) },
    );

    const el = new Window().document.createElement("button");
    spread.ref(loose(el));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toBe(el);
    expect(observed.connections()).toHaveLength(1);
    expect(observed.connections()[0]?.target).toBe(el);
  });

  it("V9 (untrusted half), Presentation R5: a dispatched click records origin prop, react, onClick, programmatic and untrusted, with no DOM node in it (wrong ending: a DOM node in the origin, or trusted: true)", async () => {
    const live = await liveMail();

    try {
      await live.press(live.view.container.querySelector('[aria-label="Actions for ada"]'));
      await live.press(document.querySelector("[role=menuitem]"));
      const archive = live.fired.find((f) => f.event?._tag === "Archive");

      const expected: Origin = {
        via: "prop",
        source: "react",
        name: "onClick",
        input: "programmatic",
        trusted: false,
      };

      expect(archive?.origin).toEqual(expected);
    } finally {
      await live.dispose();
    }
  });

  it("Presentation R5, Plan O1: a live Runtime's trace notes each send's origin through handle ahead of its evidence (wrong ending: a live trace that cannot say where an event came from)", async () => {
    const live = await liveMail();

    try {
      const buffer = attachInspector(live.runtime, { capacity: 500 });
      await live.press(live.view.container.querySelector('[aria-label="Actions for ada"]'));
      await live.press(document.querySelector("[role=menuitem]"));
      await buffer.drain();
      const records = buffer.snapshot().records;
      const origins = records.flatMap((r) => (r._tag === "Origin" ? [r] : []));
      expect(origins.map((o) => [o.event, o.origin.name, o.origin.via])).toEqual([
        ["Open", "onOpenChange", "callback"],
        ["Archive", "onClick", "prop"],
      ]);
      const archive = origins[1];

      const received = records.findIndex(
        (r) => r._tag === "Evidence" && r.sequence > (archive?.after ?? 0),
      );

      expect(received).toBeGreaterThan(records.indexOf(archive ?? records[0]!));
      await buffer.dispose();
    } finally {
      await live.dispose();
    }
  });

  it("V15, Presentation R2, R3: a `.from` returning null sends nothing; a callback event outside its `sends` is not sent and is reported (wrong ending: a send of null, or a silent unlisted event)", async () => {
    const live = await liveMail();

    try {
      const menu = live.menuActor();
      const search = live.searchActor();
      handle.callback(menu, () => RowMenu.E.Open({ itemId: "m-7" }), { sends: [RowMenu.E.Open] })();

      const unlisted = handle.callback(
        menu,
        () => RowMenu.E.Archive(),
        loose({ sends: [RowMenu.E.Close] }),
      );

      const blank = handle(search, { onClick: MailSearch.E.Submitted.from(loose(() => null)) });

      unlisted();
      blank.onClick?.(loose({ currentTarget: null, nativeEvent: new MouseEvent("click") }));

      expect(live.menu().state).toBe("OPEN");
      expect(live.menu().memory.archived).toEqual([]);
      expect(live.search().memory.submitted).toBe("");
      expect(live.fired.map((r) => r.event)).toEqual([
        RowMenu.E.Open({ itemId: "m-7" }),
        RowMenu.E.Archive(),
        null,
      ]);
      expect(live.fired[1]?.connection?.sends).toEqual({ _tag: "Callback", tags: ["Close"] });
    } finally {
      await live.dispose();
    }

    const played = await playMail(menuTour, "react", { view: createElement(UnlistedButton) });

    try {
      await played.playing.seek({ scene: "menuOpen" });
      const button = played.root.querySelector("button");
      await act(async () => {
        button?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      });
      expect(played.playing.reports().at(-1)?.codes).toContain("UnlistedCallbackEvent");
    } finally {
      played.stop();
    }
  });
});

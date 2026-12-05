/* oxlint-disable flow-state/no-host-apis, lint-bomb/no-tag-literal-comparison -- a real-browser test, as tests/browser are; inspector records read as data */
import { commands } from "vite-plus/test/browser";
import { Effect } from "effect";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";
import { mainInbox } from "../../fixtures/session/app.ts";
import { Inbox, InboxMachine } from "../../fixtures/session/machines/inbox.ts";
import { MailSearchMachine } from "../../fixtures/session/machines/mail-search.ts";
import { RowMenuMachine } from "../../fixtures/session/machines/row-menu.ts";
import { app, runtimeSetup } from "../../src/index.ts";
import { attachInspector } from "../../src/host/inspect.ts";
import { loose } from "../../src/test/loose.ts";
import { MailView, shipped } from "../../fixtures/session/mail-view.tsx";
import { FlowProvider } from "../../src/react/index.ts";
import { surfaceOf } from "../../src/index.ts";
import { type Fired, observe } from "../../src/host/testing/index.ts";

// Origin from real gestures in Chrome (Presentation R5; V9's trusted half). Run alone with
// FLOW_BROWSER_INCLUDE naming this file; `press` is the provider's trusted page command.

const pageCommands: { readonly press: (selector: string) => Promise<void> } = loose(commands);
const { press } = pageCommands;

describe("Presentation origin in a real browser", () => {
  it("V9, Presentation R5: a trusted mouse press on Archive records mouse and trusted, on its Fired record and in the live trace; a scripted click records programmatic and untrusted (wrong ending: an untrusted origin for a real press, or a DOM node in it)", async () => {
    const runtime = runtimeSetup({
      app: app({
        id: "workspace",
        machines: { inbox: InboxMachine, mailSearch: MailSearchMachine, rowMenu: RowMenuMachine },
      }),
    }).construct();

    await Effect.runPromise(runtime.ready());
    runtime
      .ensureActor(mainInbox)
      .send(Inbox.E.Arrive({ id: "m-7", from: "ada", at: 1, replyTo: "" }));
    const surface = surfaceOf(runtime);
    const fired: Array<Fired> = [];
    observe(surface).subscribe((r) => {
      if ("origin" in r) fired.push(r);
    });
    const buffer = attachInspector(runtime, { capacity: 500 });
    const el = document.createElement("div");
    document.body.append(el);
    const root = createRoot(el);
    act(() =>
      root.render(
        createElement(
          FlowProvider,
          { surface },
          createElement(MailView, {
            tracked: { searches: [], confirms: [], builds: [] },
            confirm: () => true,
            planted: shipped,
          }),
        ),
      ),
    );

    try {
      await press('[aria-label="Actions for ada"]');
      await press("[role=menuitem]");
      const trusted = fired.find((f) => f.event?._tag === "Archive");
      expect(trusted?.origin).toEqual({
        via: "prop",
        source: "react",
        name: "onClick",
        input: "mouse",
        trusted: true,
      });
      await buffer.drain();

      const traced = buffer
        .snapshot()
        .records.flatMap((r) =>
          r._tag === "Origin" && r.origin.name === "onClick" ? [r.origin] : [],
        );

      expect(traced).toEqual([trusted?.origin]);

      // A script's button.click() submits through the browser's own activation, a trusted submit,
      // so the scripted gesture here is a dispatched submit event.
      document
        .querySelector("form")
        ?.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
      const scripted = fired.find((f) => f.event?._tag === "Submitted");
      expect(scripted?.origin.input).toBe("programmatic");
      expect(scripted?.origin.trusted).toBe(false);
    } finally {
      act(() => root.unmount());
      await Effect.runPromise(runtime.dispose());
    }
  });
});

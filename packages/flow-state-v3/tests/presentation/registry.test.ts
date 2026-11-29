// @vitest-environment happy-dom -- Base UI reads the DOM globals when it loads
/* oxlint-disable flow-state/no-host-apis, lint-bomb/no-tag-literal-comparison, lint-bomb/no-hand-tagged-literal -- happy-dom renders the screen; Connection records are the Plan's plain tagged data */
import { Effect } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { rowMenu } from "../../fixtures/session/mail-app.ts";
import { mailArchive } from "../../fixtures/session/stories/mail.ts";
import { app, runtimeSetup } from "../../src/index.ts";
import { InboxMachine } from "../../fixtures/session/machines/inbox.ts";
import { MailSearchMachine } from "../../fixtures/session/machines/mail-search.ts";
import { RowMenu, RowMenuMachine } from "../../fixtures/session/machines/row-menu.ts";
import { renderInDom } from "../react/dom.ts";
import { mailTree, playMail, strictMailTree, surfaceWhere, tracked } from "./harness.tsx";
import { handle } from "../../src/react/index.ts";
import { surfaceOf } from "../../src/index.ts";
import { definePresentation, observe } from "../../src/host/testing/index.ts";

// The Connection registry (Presentation R6, S1; V1, V2, V10).

describe("Presentation registry", () => {
  for (const renderer of ["react", "dom"] as const) {
    it(`V1, Presentation R6 (${renderer}): each declaration registers once at mount, an archived row's leaves on the next frame, and all leave at stop (wrong ending: a Connection still listed after its row is archived)`, async () => {
      const played = await playMail(
        definePresentation(mailArchive, { scenes: [{ at: "menuOpen" }, { at: "archived" }] }),
        renderer,
      );

      try {
        await played.playing.seek({ scene: "menuOpen" });
        const declared = () => played.connections().filter((c) => c.name === "declare");
        expect(declared().map((c) => c.sends)).toEqual([
          { _tag: "Fixed", event: RowMenu.E.Open({ itemId: "m-7" }) },
          { _tag: "Fixed", event: RowMenu.E.Open({ itemId: "m-8" }) },
        ]);
        expect(played.connections().filter((c) => c.target === null)).toHaveLength(1);
        await played.playing.seek({ scene: "archived" });
        expect(declared().map((c) => c.sends)).toEqual([
          { _tag: "Fixed", event: RowMenu.E.Open({ itemId: "m-8" }) },
        ]);
        played.playing.stop();
        expect(played.connections()).toEqual([]);
      } finally {
        played.stop();
      }
    });
  }

  it("V2, Presentation S1: StrictMode's double mount and 100 re-renders leave one entry per element and prop and one per callback, with no release while reattached (wrong ending: duplicates, or a release-and-register pair per render)", async () => {
    const run = await mailArchive.run();

    const surface = surfaceWhere(
      run,
      (f) => f.read(rowMenu)?.state === "CLOSED" && f.read(rowMenu)?.memory.archived.length === 0,
    );

    const observed = observe(surface);
    const records: Array<string> = [];
    const stop = observed.subscribe((r) => records.push("origin" in r ? "fired" : r.name));
    const seen = tracked();

    const tree = (n: number) => strictMailTree(surface, n, seen);

    const view = await renderInDom(tree(0));
    const settled = observed.connections().length;
    const targeted = () => observed.connections().filter((c) => c.target !== null);

    const distinct = () =>
      targeted().filter(
        (c, i, all) => all.findIndex((d) => d.target === c.target && d.name === c.name) === i,
      ).length;

    const heard = records.length;

    try {
      for (let n = 1; n <= 100; n++) await view.rerender(tree(n));
      expect(settled).toBe(5);
      expect(observed.connections()).toHaveLength(settled);
      expect(records).toHaveLength(heard);
      expect(distinct()).toBe(targeted().length);
    } finally {
      stop();
      await view.unmount();
    }
  });

  it("V10, Presentation R6: a live Runtime with no observer attached registers nothing, and an observer attached first sees each control (wrong ending: a registry that grows without an observer)", async () => {
    const runtime = runtimeSetup({
      app: app({
        id: "workspace",
        machines: { inbox: InboxMachine, mailSearch: MailSearchMachine, rowMenu: RowMenuMachine },
      }),
    }).construct();

    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test readies its Runtime at its own boundary
    await Effect.runPromise(runtime.ready());
    const live = surfaceOf(runtime);

    const unobserved = await renderInDom(mailTree(live));
    const late = observe(live);

    try {
      await unobserved.rerender(mailTree(live));
      expect(late.connections()).toEqual([]);
    } finally {
      await unobserved.unmount();
    }

    const observed = observe(live);

    const watched = await renderInDom(mailTree(live));

    try {
      expect(observed.connections().map((c) => c.name)).toEqual(
        expect.arrayContaining(["onSubmit", "onChange"]),
      );
    } finally {
      await watched.unmount();
      // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test disposes its Runtime at its own boundary
      await Effect.runPromise(runtime.dispose());
    }
  });

  it("Presentation R7: handle(null, ...) returns the user's props unchanged (wrong ending: the user's handler or ref dropped or wrapped)", () => {
    const user = { onClick: () => undefined };

    expect(handle(null, { onClick: RowMenu.E.Archive() }, user)).toEqual(user);
  });
});

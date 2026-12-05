// @vitest-environment happy-dom -- the player renders into a happy-dom document
/* oxlint-disable lint-bomb/no-tag-literal-comparison, lint-bomb/no-hand-tagged-literal -- reports and Connections are the Plan's plain tagged data */
import { createElement, StrictMode } from "react";
import { describe, expect, it } from "vite-plus/test";
import { MemoRows, PropRows } from "../../fixtures/session/mail-view.tsx";
import { escapeAfterSearchTour } from "../../fixtures/session/presentations/mail.ts";
import { rowMenu } from "../../fixtures/session/mail-app.ts";
import { RowMenu } from "../../fixtures/session/machines/row-menu.ts";
import { mailArchive } from "../../fixtures/session/stories/mail.ts";
import { frameSurface, observe } from "../../src/host/testing/index.ts";
import { handle, useActorByRef } from "../../src/react/index.ts";
import { renderInDom } from "../react/dom.ts";
import { frameWhere, playMail, underSurface } from "./harness.tsx";

// A component holding one callback whose listed events the test changes.
function Held({ also }: { readonly also: boolean }) {
  const menu = useActorByRef(rowMenu, {});
  const sends = also ? [RowMenu.E.Close, RowMenu.E.Open] : [RowMenu.E.Close];
  handle.useCallback(menu, () => null, { sends, name: "onOpenChange" });

  return null;
}

// A callback's Connection lives as long as the component instance that made it (Presentation S1).

describe("Presentation callback lifetime", () => {
  it("Presentation R11, S1: a memo'd row that does not render on a frame change keeps its callback: Close is SentByCallback, not a gap (wrong ending: a false gap)", async () => {
    const played = await playMail(escapeAfterSearchTour, "react", {
      view: createElement(MemoRows),
    });

    try {
      await played.playing.seek({ scene: "searched" });
      const report = played.playing.reports().findLast((r) => r.expected._tag === "Close");
      expect(report?.codes).toContain("SentByCallback");
      expect(report?.codes).not.toContain("Gap");
    } finally {
      played.stop();
    }
  });

  it("Presentation R3, S1: a memo'd row given its actor by prop that reads no Flow hook holds its callback with handle.useCallback: Close is SentByCallback (wrong ending: a false gap)", async () => {
    const played = await playMail(escapeAfterSearchTour, "react", {
      view: createElement(PropRows),
    });

    try {
      await played.playing.seek({ scene: "searched" });
      const report = played.playing.reports().findLast((r) => r.expected._tag === "Close");
      expect(report?.codes).toContain("SentByCallback");
      expect(report?.codes).not.toContain("Gap");
    } finally {
      played.stop();
    }
  });

  it("Presentation R3, S1: under Strict Mode, and after its listed events change, a held callback has exactly one entry (wrong ending: a second entry, or a stale one)", async () => {
    const run = await mailArchive.run();
    const surface = frameSurface(frameWhere(run, (f) => f.read(rowMenu) !== undefined));
    const observed = observe(surface);
    const callbacks = () => observed.connections().filter((c) => c.target === null);

    const tree = (also: boolean) =>
      createElement(StrictMode, null, underSurface(surface, createElement(Held, { also })));

    const view = await renderInDom(tree(false));

    try {
      expect(callbacks().map((c) => c.sends)).toEqual([{ _tag: "Callback", tags: ["Close"] }]);
      await view.rerender(tree(true));
      expect(callbacks().map((c) => c.sends)).toEqual([
        { _tag: "Callback", tags: ["Close", "Open"] },
      ]);
    } finally {
      await view.unmount();
    }

    expect(callbacks()).toEqual([]);
  });
});

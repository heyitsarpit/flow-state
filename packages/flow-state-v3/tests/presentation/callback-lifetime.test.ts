// @vitest-environment happy-dom -- the player renders into a happy-dom document
/* oxlint-disable lint-bomb/no-tag-literal-comparison -- reports are the Plan's plain tagged data */
import { createElement } from "react";
import { describe, expect, it } from "vite-plus/test";
import { MemoRows, PropRows } from "../../fixtures/session/mail-view.tsx";
import { escapeAfterSearchTour } from "../../fixtures/session/presentations/mail.ts";
import { playMail } from "./harness.tsx";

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
});

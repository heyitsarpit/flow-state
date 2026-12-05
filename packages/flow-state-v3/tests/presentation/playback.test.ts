// @vitest-environment happy-dom -- Base UI reads the DOM globals when it loads
/* oxlint-disable flow-state/no-host-apis, flow-state/no-timers, flow-state/no-clock, lint-bomb/no-nullish-function-contracts, lint-bomb/no-tag-literal-comparison -- happy-dom gestures and the player's real pacing, timed by the wall clock; reports are the Plan's plain tagged data */
import { act, createElement } from "react";
import { describe, expect, it } from "vite-plus/test";
import { RowMenu } from "../../fixtures/session/machines/row-menu.ts";
import { mailArchive } from "../../fixtures/session/stories/mail.ts";
import {
  closedArchiveQuickTour,
  inboxQuickTour,
  inboxTour,
} from "../../fixtures/session/presentations/mail.ts";
import { headerTour } from "../../fixtures/session/presentations/header.ts";
import { OrgRename } from "../../fixtures/session/header-view.tsx";
import { refusal } from "../refusals.ts";
import { loose } from "../../src/test/loose.ts";
import { pauseMs, renderInDom, waitUntil } from "../react/dom.ts";
import { controlsOf, playerTree, playMail, tracked, typeInto } from "./harness.tsx";
import { definePresentation, type PlaybackReport } from "../../src/host/testing/index.ts";

// Playback over recorded frames (Presentation R9, R10, R13, R14; Testing O9, V9; V11, V12).

describe("Presentation playback", () => {
  it("Testing V9: playing, stepping and scrubbing record the Story once and add no evidence (wrong ending: a second run, or evidence growing during playback)", async () => {
    const runs = { count: 0 };

    const counted = loose({
      ...mailArchive,
      run: () => {
        runs.count++;

        return mailArchive.run();
      },
    });

    const played = await playMail({ ...inboxTour, story: counted }, "react");

    try {
      for (const at of ["archived", "inbox", "menuOpen", "results", "archived"]) {
        await played.playing.seek({ scene: at });
        expect(played.playing.position().scene).toBe(at);
      }

      await played.playing.previous();
      await played.playing.next();
      expect(runs.count).toBe(1);
      expect(played.playing.position().scene).toBe("archived");
    } finally {
      played.stop();
    }
  });

  it("Testing V9: a recorded run plays with no execution at all: its evidence and trace stay as recorded (wrong ending: playback starting Flow work)", async () => {
    const run = await mailArchive.run();
    const evidence = run.evidence.length;
    const trace = run.trace.events.length;
    const played = await playMail(loose({ run, scenes: inboxTour.scenes, pacing: {} }), "dom");

    try {
      await played.playing.seek({ frame: run.frames.length - 1 });
      await played.playing.seek({ frame: 0 });
      expect(run.evidence.length).toBe(evidence);
      expect(run.trace.events.length).toBe(trace);
    } finally {
      played.stop();
    }
  });

  it("Testing V9, Presentation R9: an untyped scene naming an unknown checkpoint is refused before playing (wrong ending: a scene that never shows)", () => {
    expect(
      refusal(() => definePresentation(mailArchive, loose({ scenes: [{ at: "resultz" }] }))),
    ).toEqual([["InvalidConfiguration", "scenes.0.at"]]);
  });

  it("Presentation R14: a speed that is not a positive number is refused (wrong ending: a player that waits forever)", () => {
    expect(
      refusal(() =>
        definePresentation(mailArchive, { scenes: [{ at: "inbox" }], pacing: { speed: 0 } }),
      ),
    ).toEqual([["InvalidConfiguration", "pacing.speed"]]);
  });

  it("Presentation R10: a Story whose run fails shows the failure on the overlay and leaves no unhandled rejection (wrong ending: a blank player)", async () => {
    const failing = loose({
      ...mailArchive,
      run: () => Promise.reject(new Error("store unreachable")),
    });

    const played = await playMail({ ...inboxTour, story: failing }, "dom");

    try {
      const overlay = played.root.querySelector("[data-flow-player]");
      expect(overlay?.getAttribute("role")).toBe("alert");
      expect(overlay?.textContent).toContain("store unreachable");
    } finally {
      played.stop();
    }
  });

  it("V11, Presentation R13: autoplay runs no builder; interactive pressing Bob's trigger at results builds Open{m-8}, sends nothing and reports PressedOther (wrong ending: a send during playback, or advancing on the wrong row)", async () => {
    const auto = await playMail(inboxTour, "react", {
      mode: "autoplay",
    });

    try {
      await waitUntil(() => auto.playing.position().scene === "archived", 5000);
      expect(auto.playing.position().scene).toBe("archived");

      for (const tag of ["QueryChanged", "Submitted", "Open", "Archive"]) {
        expect(auto.playing.reports().findLast((r) => r.expected._tag === tag)?.codes).toContain(
          "ControlFound",
        );
      }

      expect(auto.seen.builds).toEqual([]);
      expect(auto.fired).toEqual([]);
    } finally {
      auto.stop();
    }

    const viewer = await playMail(inboxTour, "react");

    try {
      await viewer.playing.seek({ scene: "results" });
      const bob = viewer.root.querySelector('[aria-label="Actions for bob"]');
      await act(async () => {
        bob?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      });
      expect(viewer.seen.builds).toContain("onOpenChange");
      expect(viewer.fired.map((f) => f.event)).toEqual([RowMenu.E.Open({ itemId: "m-8" })]);
      expect(viewer.playing.position().scene).toBe("results");
      const last = viewer.playing.reports().at(-1);
      expect(last?.codes).toContain("PressedOther");
      expect(last?.actual).toEqual(RowMenu.E.Open({ itemId: "m-8" }));
    } finally {
      viewer.stop();
    }
  });

  it("V12, Presentation R13: typing into the search box from the first frame matches by tag, advances to the Story's frame and shows the Story's text (wrong ending: the viewer's text in the frame)", async () => {
    const played = await playMail(inboxTour, "react");

    try {
      await played.playing.seek({ scene: "inbox" });
      const input = played.root.querySelector<HTMLInputElement>('[aria-label="search mail"]');
      await typeInto(input, "x");
      expect(played.playing.position().step).toBeGreaterThan(0);
      expect(input?.value).toBe("invoice");
      expect(played.fired.map((f) => f.event?._tag)).toEqual(["QueryChanged"]);
    } finally {
      played.stop();
    }
  });

  it("Presentation R13: a backward move remounts the screen, clearing state outside frames; a forward move keeps it (wrong ending: a draft surviving a move back)", async () => {
    const played = await playMail(headerTour, "react", { view: createElement(OrgRename) });

    try {
      await played.playing.seek({ scene: "header" });
      const draft = () => played.root.querySelector<HTMLInputElement>('[aria-label="org name"]');
      await typeInto(draft(), "Ac");
      await played.playing.seek({ scene: "named" });
      expect(draft()?.value).toBe("Ac");
      await played.playing.seek({ scene: "header" });
      expect(draft()?.value).toBe("");
    } finally {
      played.stop();
    }
  });

  it("Presentation R14: autoplay holds each frame at least minDwell, and waits maxWait for a control before reporting a gap (wrong ending: frames flashing by, or a gap reported at once)", async () => {
    const auto = await playMail(inboxQuickTour, "dom", {
      mode: "autoplay",
    });

    const changes: Array<number> = [];

    try {
      let frame = auto.playing.position().frame;
      const started = performance.now();

      while (auto.playing.position().scene !== "archived" && performance.now() - started < 5000) {
        await pauseMs(5);
        const now = auto.playing.position().frame;

        if (now !== frame) changes.push(performance.now());
        frame = now;
      }

      expect(auto.playing.position().scene).toBe("archived");
      const gaps = changes.slice(1).map((t, i) => t - (changes[i] ?? t));
      expect(changes.length).toBeGreaterThan(2);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(140);
    } finally {
      auto.stop();
    }

    const gap = await playMail(closedArchiveQuickTour, "dom", { mode: "autoplay" });

    try {
      await pauseMs(100);
      expect(gap.playing.reports().flatMap((r) => r.codes)).not.toContain("Gap");
      await pauseMs(350);
      expect(gap.playing.reports().flatMap((r) => r.codes)).toContain("Gap");
    } finally {
      gap.stop();
    }
  });

  it("Presentation R13: Pause during a settling frame keeps a viewer's press heard, and a wrong press during autoplay stops it where it is (wrong ending: a press dropped after Pause, or the frame moving after a wrong press)", async () => {
    const paused = await playMail(inboxTour, "react", { mode: "autoplay" });

    try {
      const first = paused.playing.position().frame;
      await paused.playing.pause();
      await typeInto(
        paused.root.querySelector<HTMLInputElement>('[aria-label="search mail"]'),
        "x",
      );
      expect(paused.fired.map((f) => f.event?._tag)).toEqual(["QueryChanged"]);
      expect(paused.playing.position().frame).toBe(first + 1);
    } finally {
      paused.stop();
    }

    const auto = await playMail(inboxTour, "react", { mode: "autoplay" });

    try {
      await waitUntil(() => auto.playing.reports().length > 0);
      const at = auto.playing.position().frame;
      const bob = auto.root.querySelector('[aria-label="Actions for bob"]');
      await act(async () => {
        bob?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      });
      await pauseMs(400);
      expect(auto.playing.reports().at(-1)?.codes).toContain("PressedOther");
      expect(auto.playing.position()).toMatchObject({ frame: at, mode: "interactive" });
    } finally {
      auto.stop();
    }
  });

  it("Presentation R10: play's stop removes the overlay and releases the frame Surface (wrong ending: an overlay left on the page)", async () => {
    const played = await playMail(inboxTour, "dom");
    await played.playing.seek({ scene: "results" });
    expect(document.querySelector("[data-flow-player]")).not.toBeNull();
    played.playing.stop();
    expect(document.querySelector("[data-flow-player]")).toBeNull();
    expect(played.root.children).toHaveLength(0);
    played.stop();
  });

  it("Presentation R10, Testing O9: StoryPlayer renders the user's own screen from the frames, and its handlers see presenting (wrong ending: a live Runtime behind the player, or analytics fired in a demo)", async () => {
    const seen = tracked();
    const reports: Array<PlaybackReport> = [];

    const view = await renderInDom(playerTree(inboxTour, seen, reports));

    try {
      const controls = await controlsOf(view.container, reports, () => undefined);
      await controls.seek({ scene: "results" });
      expect(view.container.querySelectorAll("[data-row]")).toHaveLength(2);
      expect(reports.findLast((r) => r.expected._tag === "Open")?.codes).toContain("ControlFound");
      const form = view.container.querySelector("form");
      await act(async () => {
        form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(seen.searches).toEqual([]);
      expect(seen.builds).toContain("Submitted");
    } finally {
      await view.unmount();
    }
  });
});

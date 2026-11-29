// @vitest-environment happy-dom -- Base UI reads the DOM globals when it loads
/* oxlint-disable flow-state/no-host-apis -- the player renders into a happy-dom document */
import { describe, expect, it } from "vite-plus/test";
import {
  closedArchiveTour,
  emptySearchTour,
  escapeFromInboxTour,
  escapeTour,
  inboxTour,
} from "../../fixtures/session/presentations/mail.ts";
import { pauseMs } from "../react/dom.ts";
import { createElement, Fragment } from "react";
import { playMail, tracked } from "./harness.tsx";
import { IdleToolbar, MailView, OpenEcho, shipped } from "../../fixtures/session/mail-view.tsx";
import type { Connection, PlaybackReport, Presentation } from "../../src/host/testing/index.ts";

// Finding the next step's control and judging it (Presentation R11, R12; V3-V6, V13, V16).

const reportOf = (reports: ReadonlyArray<PlaybackReport>, tag: string) => {
  const found = reports.findLast((r) => r.expected._tag === tag);

  if (found === undefined) throw new Error(`no report for ${tag}`);

  return found;
};

describe("Presentation lookup", () => {
  for (const renderer of ["react", "dom"] as const) {
    it(`V3, Presentation R11 (${renderer}): at results, Open{m-7} finds Ada's trigger only (wrong ending: Bob's trigger highlighted)`, async () => {
      const played = await playMail(inboxTour, renderer);

      try {
        await played.playing.seek({ scene: "results" });
        const report = reportOf(played.playing.reports(), "Open");
        expect(report.codes).toContain("ControlFound");
        expect(report.codes).not.toContain("ControlAmbiguous");
        expect(report.checkpoint).toBe("results");
        expect(report.control?.label).toBe("Actions for ada");
        const spotlight = played.root.querySelector<HTMLElement>("[data-flow-spotlight]");
        expect(spotlight?.hidden).toBe(false);
        expect(spotlight?.children).toHaveLength(1);
      } finally {
        played.stop();
      }
    });

    it(`V4, Presentation R11 (${renderer}): Archive with every menu closed is a gap naming the event and checkpoint (wrong ending: the hidden Archive button highlighted)`, async () => {
      const played = await playMail(closedArchiveTour, renderer);

      try {
        await played.playing.seek({ scene: "inbox" });
        const report = reportOf(played.playing.reports(), "Archive");
        expect(report.codes).toContain("Gap");
        expect(report.codes).not.toContain("ControlFound");
        expect(report.checkpoint).toBe("inbox");
        expect(report.cause).toBe(renderer === "react" ? "NotRendered" : "Hidden");
      } finally {
        played.stop();
      }
    });
  }

  it("V5, Presentation R12: a disabled or aria-disabled submit the machine allows, and an enabled one it denies, are all mismatches, the second with EmptyQuery (wrong ending: a silent pass)", async () => {
    const disabled = await playMail(inboxTour, "react", {
      planted: { ...shipped, disableSubmit: true },
    });

    try {
      await disabled.playing.seek({ scene: "inbox" });
      await disabled.playing.next();
      const report = reportOf(disabled.playing.reports(), "Submitted");
      expect(report.codes).toEqual(expect.arrayContaining(["ControlFound", "Allowed", "Mismatch"]));
      expect(report.codes).not.toContain("Denied");
    } finally {
      disabled.stop();
    }

    const ariaDisabled = await playMail(inboxTour, "react", {
      planted: { ...shipped, ariaDisabledSubmit: true },
    });

    try {
      await ariaDisabled.playing.seek({ scene: "inbox" });
      await ariaDisabled.playing.next();
      const report = reportOf(ariaDisabled.playing.reports(), "Submitted");
      expect(report.codes).toEqual(expect.arrayContaining(["Allowed", "Mismatch"]));
    } finally {
      ariaDisabled.stop();
    }

    const enabled = await playMail(emptySearchTour, "react");

    try {
      await enabled.playing.seek({ scene: "inbox" });
      const report = reportOf(enabled.playing.reports(), "Submitted");
      expect(report.codes).toEqual(expect.arrayContaining(["Denied", "Mismatch"]));
      expect(report.codes).not.toContain("Allowed");
      expect(report.reasons).toEqual(["EmptyQuery"]);
    } finally {
      enabled.stop();
    }
  });

  it("V6, Presentation R11: a trigger declared for the wrong row matches by tag only: PayloadDiffers and ControlAmbiguous, and autoplay pauses (wrong ending: advancing silently)", async () => {
    const played = await playMail(inboxTour, "react", {
      planted: { ...shipped, declareFor: (id) => (id === "m-7" ? "m-8" : id) },
      mode: "autoplay",
    });

    try {
      await played.playing.seek({ scene: "results" });
      await played.playing.resume();
      await pauseMs(400);
      const report = reportOf(played.playing.reports(), "Open");
      expect(report.codes).toEqual(expect.arrayContaining(["PayloadDiffers", "ControlAmbiguous"]));
      expect(report.codes).not.toContain("ControlFound");
      expect(played.playing.position().mode).toBe("paused");
      expect(played.playing.position().scene).toBe("results");
    } finally {
      played.stop();
    }
  });

  it("V13, Presentation R11: React and raw DOM give the same codes and expected events, and the same live (actor, sends) Connections, at every checkpoint, a gap included; causes and control names differ by design (wrong ending: the two renderers disagreeing)", async () => {
    const judged = (r: PlaybackReport) => ({
      step: r.step,
      checkpoint: r.checkpoint,
      codes: r.codes,
      expected: r.expected,
    });

    const tours: ReadonlyArray<{
      readonly tour: () => Presentation<string>;
      readonly at: ReadonlyArray<string>;
    }> = [
      { tour: () => inboxTour, at: ["inbox", "results", "menuOpen", "archived"] },
      {
        tour: () => closedArchiveTour,
        at: ["inbox"],
      },
    ];

    const live = (c: Connection) =>
      c.target instanceof Element &&
      c.target.isConnected &&
      c.target.closest("[hidden],[inert]") === null;

    for (const { tour, at } of tours) {
      const reports = [];
      const sets: Array<Array<Array<Pick<Connection, "actor" | "sends">>>> = [];

      for (const renderer of ["react", "dom"] as const) {
        const played = await playMail(tour(), renderer);

        try {
          const seen: Array<Array<Pick<Connection, "actor" | "sends">>> = [];

          for (const scene of at) {
            await played.playing.seek({ scene });
            seen.push(
              played
                .connections()
                .filter(live)
                .map((c) => ({ actor: c.actor, sends: c.sends })),
            );
          }

          reports.push(played.playing.reports().map(judged));
          sets.push(seen);
        } finally {
          played.stop();
        }
      }

      // Each checkpoint but the last has a next step to look up.
      expect(reports[0]?.length).toBeGreaterThanOrEqual(at.length - 1);
      expect(reports[1]).toEqual(reports[0]);

      for (const [i] of at.entries()) {
        const [react, dom] = [sets[0]?.[i] ?? [], sets[1]?.[i] ?? []];
        expect(react.length).toBeGreaterThan(0);
        expect(dom).toHaveLength(react.length);
        expect(dom).toEqual(expect.arrayContaining(react));
      }
    }
  });

  it("Presentation R11: a step only a library callback sends shows as SentByCallback, not a gap (wrong ending: a gap for Escape)", async () => {
    const played = await playMail(escapeTour, "react");

    try {
      await played.playing.seek({ scene: "open" });
      const report = reportOf(played.playing.reports(), "Close");
      expect(report.codes).toContain("SentByCallback");
      expect(report.codes).not.toContain("Gap");
    } finally {
      played.stop();
    }
  });

  it("Presentation R11, S1: a callback whose component left at the frame change is no control: Close is a gap, not SentByCallback (wrong ending: a stale callback hiding the gap)", async () => {
    const played = await playMail(escapeFromInboxTour, "react", {
      view: createElement(IdleToolbar),
    });

    try {
      await played.playing.seek({ scene: "open" });
      const report = reportOf(played.playing.reports(), "Close");
      expect(report.codes).toContain("Gap");
      expect(report.codes).not.toContain("SentByCallback");
    } finally {
      played.stop();
    }
  });

  it("V16, Presentation R13: applying the archived frame closes the open menu, and a library's callback during the frame change is ignored (wrong ending: a Fired, PressedOther or Mismatch during the frame change)", async () => {
    const seen = tracked();

    // Base UI calls nothing when a controlled `open` closes it, so a library that reports the
    // change from an effect stands in for its focus-out callback.
    const played = await playMail(inboxTour, "react", {
      view: createElement(
        Fragment,
        null,
        createElement(MailView, { tracked: seen, confirm: () => true, planted: shipped }),
        createElement(OpenEcho, { tracked: seen }),
      ),
    });

    try {
      await played.playing.seek({ scene: "menuOpen" });
      document.body.querySelector<HTMLElement>("[role=menuitem]")?.focus();
      expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
      const before = played.playing.reports().length;
      const builds = seen.builds.length;
      expect(document.body.querySelector("[role=menu]")).not.toBeNull();
      await played.playing.seek({ scene: "archived" });
      expect(document.body.querySelector("[role=menu]")).toBeNull();
      expect(seen.builds.slice(builds)).toContain("echo");
      const during = played.playing.reports().slice(before);
      expect(during.flatMap((r) => r.codes)).not.toContain("PressedOther");
      expect(during.flatMap((r) => r.codes)).not.toContain("Mismatch");
      expect(played.fired).toEqual([]);
    } finally {
      played.stop();
    }
  });
});

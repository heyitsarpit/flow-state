import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { EveryEndingCard } from "../src/components/every-ending-card.tsx";
import { LostReplyCard } from "../src/components/lost-reply-card.tsx";
import { SchedulesCard } from "../src/components/schedules-card.tsx";
import { WritesLanesCard } from "../src/components/writes-lanes-card.tsx";
import {
  frameTimes,
  frameView,
  HOP_MS,
  MARK_GLYPH,
  type Recording,
  recordingOf,
} from "../src/components/card-recording.ts";
import { cardFiles, recordings } from "./record-cards.ts";
import { docsRoot } from "./pages.ts";

const byCard = async () => {
  const all = await recordings();

  return new Map(all.map((recording) => [recording.card, recording]));
};

const marksOf = (recording: Recording, row: string) =>
  recording.spans
    .filter((span) => span.row === row)
    .map((span) => (span.mark === null ? "" : MARK_GLYPH[span.mark]));

describe("the recordings", () => {
  it("tell the same story as the Stories' traces", async () => {
    const cards = await byCard();
    const ending = cards.get("every-ending");
    const lanes = cards.get("writes-lanes");
    const lost = cards.get("lost-reply");
    const schedules = cards.get("schedules");

    expect(marksOf(ending!, "ok")).toEqual(["✓"]);
    expect(marksOf(ending!, "declined")).toEqual(["✗"]);
    expect(marksOf(ending!, "twice")).toEqual(["✓", "⊘"]);
    expect(ending!.spans.find((span) => span.mark === "denied")?.record).toContain("InFlight");
    expect(marksOf(ending!, "lost")).toEqual(["?", "✓"]);

    expect(marksOf(lanes!, "reject")).toEqual(["✓", "⊘", "⊘"]);
    expect(marksOf(lanes!, "latest")).toEqual(["✓", "↺", "✓"]);
    expect(marksOf(lanes!, "serialize")).toEqual(["✓", "✓", "✓"]);
    expect(marksOf(lanes!, "cancel")).toEqual(["✂", "✂", "✓"]);

    const landings = (row: string) =>
      lanes!.facts.filter((fact) => fact.row === row && fact.kind === "landed").length;

    expect(["reject", "latest", "serialize", "cancel"].map(landings)).toEqual([1, 2, 3, 1]);

    expect(marksOf(lost!, "react")).toEqual(["?"]);
    expect(marksOf(lost!, "flow")).toEqual(["?", "✓"]);
    expect(lost!.facts.filter((fact) => fact.row === "bank").map((fact) => fact.value)).toEqual([
      "$100.00",
      "$105.00",
    ]);

    expect(marksOf(schedules!, "flow")).toEqual(["⊘"]);
    expect(marksOf(schedules!, "react")).toEqual(["✗"]);
    expect(schedules!.ticks.map((tick) => tick.label)).toEqual(["user left"]);
  });

  it("are the generated files", async () => {
    for (const [name, text] of await cardFiles())
      expect(readFileSync(join(docsRoot, "generated", "cards", name), "utf8")).toBe(text);
  });

  it("play in at most 8 s at 600 to 900 ms a frame", async () => {
    for (const [card, recording] of await byCard()) {
      const hop = HOP_MS[card as keyof typeof HOP_MS];

      expect(hop).toBeGreaterThanOrEqual(600);
      expect(hop <= 900).toBe(true);
      expect(frameTimes(recording).length * hop <= 8000).toBe(true);
    }
  });

  it("give a frame that is a pure function of the recording and its index", async () => {
    for (const recording of (await byCard()).values()) {
      const last = frameTimes(recording).length - 1;
      const decoded = recordingOf(JSON.parse(JSON.stringify(recording)));

      for (let index = 0; index <= last; index += 1)
        expect(frameView(recording, index)).toEqual(frameView(decoded, index));

      const end = frameView(recording, last);

      expect(end.note).toBeDefined();
      expect(end.spans.every((item) => item.span.mark === null || item.marked)).toBe(true);
    }
  });
});

describe("the cards", () => {
  const cards = [
    ["every ending", EveryEndingCard],
    ["lost reply", LostReplyCard],
    ["writes lanes", WritesLanesCard],
    ["schedules", SchedulesCard],
  ] as const;

  for (const [name, Card] of cards)
    it(`${name} renders its idle frame on the server: a button, an idle line, an empty tape`, () => {
      const html = renderToString(createElement(Card));

      expect(html).toContain("<button");
      expect(html).not.toContain("fs-tape-mark");
      expect(html).not.toContain("fs-tape-bar");
      expect(html).not.toContain("Restart");
      expect(html).not.toContain("Replay");
    });
});

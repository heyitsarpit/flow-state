import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../../fixtures/index.ts";
import { generate } from "../../../src/host/testing/index.ts";

// The one host-event alphabet (Testing O6): every environmental event is a word of
// the Story, as data, with the resource it acts on, whether the page hears it, and whether the
// store stays honest under it. Generated runs draw every honest word by default; the dishonest
// ones (`wipe`, `lostAcked`) wait for the image and restore rules that judge them (decided with the requirements). "Heard" means the Runtime receives the word as an
// Input through its host: the host listens to no freeze or resume event, since the hide row has
// already run on the way to a freeze and a frozen page runs no task.

// Imported inside each row, so the module's absence fails each row on its own.
const alphabet = () => import("../../../src/host/testing/alphabet.ts");

type Entry = {
  readonly resource: "store" | "page" | "lock" | "server" | "clock";
  readonly heard: boolean;
  readonly honest: boolean;
};

const EXPECTED: Record<string, Entry> = {
  land: { resource: "store", heard: true, honest: true },
  refuse: { resource: "store", heard: true, honest: true },
  hold: { resource: "store", heard: false, honest: true },
  release: { resource: "store", heard: true, honest: true },
  close: { resource: "store", heard: true, honest: true },
  refuseLoad: { resource: "store", heard: true, honest: true },
  fateAbort: { resource: "store", heard: false, honest: true },
  fateLand: { resource: "store", heard: false, honest: true },
  lostAcked: { resource: "store", heard: false, honest: false },
  wipe: { resource: "store", heard: false, honest: false },
  hide: { resource: "page", heard: true, honest: true },
  show: { resource: "page", heard: true, honest: true },
  pagehide: { resource: "page", heard: true, honest: true },
  crash: { resource: "page", heard: false, honest: true },
  freeze: { resource: "page", heard: false, honest: true },
  resume: { resource: "page", heard: false, honest: true },
  advance: { resource: "clock", heard: true, honest: true },
  lockRefused: { resource: "lock", heard: true, honest: true },
  lockLost: { resource: "lock", heard: false, honest: true },
  locksAbsent: { resource: "lock", heard: true, honest: true },
  serverHold: { resource: "server", heard: false, honest: true },
  serverRelease: { resource: "server", heard: true, honest: true },
  serverDrop: { resource: "server", heard: true, honest: true },
  serverLose: { resource: "server", heard: true, honest: true },
  serverLate: { resource: "server", heard: true, honest: true },
  serverNever: { resource: "server", heard: false, honest: true },
  serverDuplicate: { resource: "server", heard: true, honest: true },
  serverRefuse: { resource: "server", heard: true, honest: true },
  serverClose: { resource: "server", heard: true, honest: true },
  offline: { resource: "server", heard: true, honest: true },
  online: { resource: "server", heard: true, honest: true },
};

describe("the host-event alphabet (Persistence O1)", () => {
  it("Testing O6: the alphabet holds exactly these words", async () => {
    const { HOST_EVENTS } = await alphabet();

    expect(HOST_EVENTS.map((e) => e.word).toSorted()).toEqual(Object.keys(EXPECTED).toSorted());
  });

  for (const [word, entry] of Object.entries(EXPECTED))
    it(`Persistence O1: ${word} acts on the ${entry.resource}, ${entry.heard ? "heard" : "unheard"} by the page, ${entry.honest ? "honest" : "dishonest"}`, async () => {
      const { HOST_EVENTS } = await alphabet();
      const found = HOST_EVENTS.find((e) => e.word === word);

      expect(
        found && { resource: found.resource, heard: found.heard, honest: found.honest },
      ).toEqual(entry);
    });
});

// One tab only: generated runs stay single-tab (Host Q7), so no lock word is drawn.
const DRAWN = [
  "land",
  "refuse",
  "hold",
  "release",
  "close",
  "refuseLoad",
  "fateAbort",
  "fateLand",
  "hide",
  "show",
  "pagehide",
  "crash",
  "freeze",
  "resume",
  "advance",
] as const;

describe("generated runs draw the honest alphabet by default (Testing O6)", () => {
  const sampled = manifests.find((m) => m.name === "transfers")?.samples[0];

  let cached: Promise<ReadonlySet<string>> | undefined;

  // Every word the stress runs drew, by the alphabet's own reading of a step.
  const drawn = () =>
    (cached ??= alphabet().then(
      ({ wordsOf }) =>
        new Set(
          sampled === undefined
            ? []
            : Array.from({ length: 20 }, (_, n) =>
                generate(sampled, { drawing: "stress", seed: n + 1 }),
              ).flatMap((g) => g.steps.flatMap((step) => wordsOf(step))),
        ),
    ));

  it("Testing O6: the transfers fixture has samples to draw from", () => {
    expect(sampled).toBeDefined();
  });

  for (const word of DRAWN)
    it(`Testing O6: stress runs over seeds 1 to 20 draw ${word}`, async () => {
      expect((await drawn()).has(word)).toBe(true);
    });

  it("Testing O6: no generated run draws a dishonest word (lostAcked, wipe) until the image rules judge them", async () => {
    expect([...(await drawn())].filter((w) => w === "lostAcked" || w === "wipe")).toEqual([]);
  });
});

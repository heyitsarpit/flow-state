import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../fixtures/index.ts";
import { generate, Step } from "../../src/host/testing/index.ts";
import { WorldWord } from "../../src/host/internals.ts";

// The one host-event alphabet (Testing O6): every environmental event is a word of
// the Story, as data, with the resource it acts on, whether the page hears it, and whether the
// store stays honest under it. Generated runs draw every honest word by default; the dishonest
// ones (`wipe`, `lostAcked`) wait for the image and restore rules that judge them. "Heard" means the Runtime receives the word as an
// Input through its host: the host listens to no freeze or resume event, since the hide row has
// already run on the way to a freeze and a frozen page runs no task.

// Imported inside each row, so the module's absence fails each row on its own.
const alphabet = () => import("../../src/host/testing/index.ts");

type Entry = {
  readonly resource: "store" | "page" | "lock" | "server" | "clock";
  readonly heard: boolean;
  readonly honest: boolean;
};

const EXPECTED = {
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
} satisfies { readonly [word: string]: Entry };

describe("the host-event alphabet (Testing O6)", () => {
  it("Testing O6: the alphabet holds exactly these words, each with its resource, whether the Runtime hears it, and whether the store stays honest", async () => {
    const { HOST_EVENTS } = await alphabet();

    expect(
      Object.fromEntries(
        HOST_EVENTS.map((e) => [
          e.word,
          { resource: e.resource, heard: e.heard, honest: e.honest },
        ]),
      ),
    ).toEqual(EXPECTED);
  });
});

// One tab only: generated runs stay single-tab (Host Q7), so no lock word is drawn.
const DRAWN = [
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

// The page and clock steps that are host words of their own name.
const PAGE = new Set(["hide", "show", "freeze", "resume", "advance"]);

describe("generated runs draw the honest alphabet by default (Testing O6)", () => {
  const sampled = manifests.find((m) => m.name === "transfers")?.samples[0];

  // A death's words: its pagehide or crash, its fate, and lost acknowledgements when it names any.
  const deathWords = (death: Extract<Step, { readonly _tag: "closeTab" | "reload" }>) =>
    [
      death.hide ? "pagehide" : "crash",
      death.inflight === "land" ? "fateLand" : "fateAbort",
      death.lostAcked === undefined ? "" : "lostAcked",
    ].filter((w) => w !== "");

  // Every host word the stress runs drew, read from the generated Story's own steps.
  const wordsIn = (step: Step) => {
    if (Step.$is("closeTab")(step) || Step.$is("reload")(step)) return deathWords(step);

    if (Step.$is("world")(step))
      return step.words.flatMap((w) => (WorldWord.$is("storage")(w) ? [w.word] : []));

    return PAGE.has(step._tag) ? [step._tag] : [];
  };

  const drawn = new Set(
    sampled === undefined
      ? []
      : Array.from({ length: 20 }, (_, n) =>
          generate(sampled, { drawing: "stress", seed: n + 1 }),
        ).flatMap((g) => g.steps.flatMap(wordsIn)),
  );

  it("Testing O6: the transfers fixture has samples to draw from", () => {
    expect(sampled).toBeDefined();
  });

  for (const word of DRAWN)
    it(`Testing O6: stress runs over seeds 1 to 20 draw ${word}`, async () => {
      expect(drawn.has(word)).toBe(true);
    });

  it("Testing O6: no generated run draws a dishonest word (lostAcked, wipe) until the image rules judge them", async () => {
    expect([...drawn].filter((w) => w === "lostAcked" || w === "wipe")).toEqual([]);
  });
});

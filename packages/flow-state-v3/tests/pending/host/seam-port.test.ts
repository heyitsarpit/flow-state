import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { faults } from "../../faults.ts";

// Flow's own host tests run on Story and Fake only (Host R8: no Story route skips the verdict; a
// test that wants rules is a Story), and the test seam that drove a Runtime beside them, with its
// own store, host and seed, is gone. Red until the port lands: the seam and its importers exist.

const PACKAGE = new URL("../../../", import.meta.url);

const text = (file: string) => readFileSync(new URL(file, PACKAGE), "utf8");

const filesUnder = (dir: string): ReadonlyArray<string> =>
  readdirSync(new URL(dir, PACKAGE), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".ts"))
    .map((e) => `${e.parentPath.slice(new URL(".", PACKAGE).pathname.length)}/${e.name}`);

const SEAM = /from "[./]*(?:testing\/)?seam\.ts"/u;

// The host test files written over the seam, each with the rules it cites today.
const PORTED = {
  "src/host/lanes.test.ts": [
    "Actors R15",
    "Actors R22",
    "Actors R23",
    "Actors R4",
    "Records R16",
    "WriteLanes I3",
    "WriteLanes R10",
    "WriteLanes R14",
    "WriteLanes R8",
    "WriteLanes R9",
  ],
  "src/host/ledger.test.ts": [
    "Actors I24",
    "Actors I40",
    "Actors I41",
    "Actors R13",
    "Actors R15",
    "Actors R22",
    "Records R16",
    "Records R4",
    "Restore I1",
    "Restore R1",
    "Restore R3",
    "WriteAhead I24",
    "WriteAhead R10",
    "WriteAhead R13",
    "WriteAhead R5",
    "WriteLanes I26",
    "WriteLanes I27",
    "WriteLanes I29",
    "WriteLanes I31",
    "WriteLanes I32",
    "WriteLanes I33",
    "WriteLanes I34",
    "WriteLanes I35",
    "WriteLanes I36",
    "WriteLanes R10",
    "WriteLanes R2",
    "WriteLanes R5",
    "WriteLanes R6",
    "WriteLanes R9",
  ],
  "src/host/life.test.ts": ["Actors I42", "Actors R2", "Actors R22", "Actors R4"],
  "src/host/identity.test.ts": ["Actors R6"],
} as const;

// The other files that reach the seam today: each leaves it, as a Story or over the public route.
const REACHING = [
  "src/host/runtime.test.ts",
  "src/host/close.test.ts",
  "src/host/restore.test.ts",
  "src/host/cleanups.test.ts",
  "src/host/testing/run.ts",
  "tests/host/hide-drain.test.ts",
] as const;

describe("the test seam is gone (Host R8)", () => {
  it("Host R8: src/host/testing/seam.ts and its one other copy, src/host/test/cleanups.ts, are deleted", () => {
    expect(
      ["src/host/testing/seam.ts", "src/host/test/cleanups.ts"].filter((f) =>
        existsSync(new URL(f, PACKAGE)),
      ),
    ).toEqual([]);
  });

  it("Host R8: no file of the package imports the seam, and internals.ts re-exports none of it", () => {
    const importers = [
      ...filesUnder("src"),
      ...filesUnder("tests"),
      ...filesUnder("fixtures"),
      ...filesUnder("bench"),
    ]
      .filter((f) => !f.includes("/pending/"))
      .filter((f) => SEAM.test(text(f)));

    expect(importers).toEqual([]);
    expect(text("src/host/internals.ts")).not.toMatch(/platformOver|\btesting\b/u);
  });

  for (const file of REACHING)
    it(`Host R8: ${file} no longer reaches the seam`, () => {
      const reaches = (t: string) =>
        SEAM.test(t) ||
        /\b(platformOver|bootWith|bellOf|testing\.(build|attach|detach|send|forget))\b/u.test(t);

      expect(existsSync(new URL(file, PACKAGE)) && reaches(text(file))).toBe(false);
    });
});

describe("each ported host test is a Story test citing the same rules (Host R8, I23)", () => {
  for (const [file, cited] of Object.entries(PORTED))
    it(`Host R8: ${file} is gone, its faults are caught by Story tests under tests/, and each rule it cited is cited there`, () => {
      const stories = filesUnder("tests").filter(
        (f) => f.endsWith(".test.ts") && !f.includes("/pending/"),
      );
      const storyText = stories
        .filter((f) => /\.run\(|Story\./u.test(text(f)))
        .map(text)
        .join("\n");
      const aimed = faults.filter((f) => f.tests.includes(file));

      expect(existsSync(new URL(file, PACKAGE))).toBe(false);
      expect(aimed.map((f) => f.name)).toEqual([]);
      expect(cited.filter((rule) => !storyText.includes(rule))).toEqual([]);
    });

  it("Host I23 (one way to run): the admit hook's throwing trap and runPromise's cases are Story tests: their faults target only files under tests/", () => {
    const named = [
      "driver-throw-stays-open",
      "run-promise-after-dispose-runs",
      "run-promise-ignores-signal",
    ];
    const outside = faults
      .filter((f) => named.includes(f.name))
      .flatMap((f) => f.tests.filter((t) => !t.startsWith("tests/")).map((t) => `${f.name}: ${t}`));

    expect(outside).toEqual([]);
  });
});

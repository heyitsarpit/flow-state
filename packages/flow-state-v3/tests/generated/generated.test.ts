import { readdirSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../fixtures/index.ts";
import { generate, propertyTest, PropertyTestFailed } from "../../src/host/testing/index.ts";
import { rules } from "../rules/rules.ts";
import { samples } from "./fixtures.ts";
import { firstSeed, seededRuns } from "./seeded.ts";

// Every fixture folder but the shared services.
const fixtureDirs = readdirSync(new URL("../../fixtures", import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "services")
  .map((entry) => entry.name)
  .toSorted();

describe("generated Stories", () => {
  it("every fixture has samples for generated runs", () => {
    expect(
      manifests
        .filter((m) => m.samples.length > 0)
        .map((m) => m.name)
        .toSorted(),
    ).toEqual(fixtureDirs);

    for (const sampled of manifests.flatMap((m) => m.samples))
      expect(generate(sampled, { drawing: "usual", seed: 1 }).run.evidence.length).toBeGreaterThan(
        0,
      );
  });

  // Every fixed seed runs in generated.usual.stress.test.ts.
  seededRuns("usual", firstSeed);
});

// Once a known breach: the room's context update after its turn published in the turn's window,
// and the rule counted it as the turn's; a publication's why tells them apart (Changes C6, I5).
describe("a home room's turn publishes once (Turn I9)", () => {
  it("Turn I9: the lounge's turn while offline, beside a held write and a vacation, publishes once (usual seed 15)", async () => {
    const sampled = samples.find((s) => s.id === "home-rooms");

    const found =
      sampled === undefined
        ? ["no home-rooms samples"]
        : await propertyTest(sampled, { profile: "usual", properties: rules, seeds: [15] }).then(
            (r) => r.failures.map((f) => f.rule),
            (e: unknown) => {
              if (e instanceof PropertyTestFailed) return e.result.failures.map((f) => f.rule);
              throw e;
            },
          );

    expect(found).toEqual([]);
  });
});

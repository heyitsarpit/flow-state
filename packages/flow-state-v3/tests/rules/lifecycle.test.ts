import { describe, expect, it } from "vite-plus/test";
import { print } from "../../src/host/testing/index.ts";
import { brokenOf } from "./rules.ts";
import { copyHearings, imaged, lifecyclesOf, persistedSamples, unended } from "./lifecycle.ts";

// The bug classes the stress sweeps found, as a few fixed Stories per fixture with saved records: a
// store refusal with forget and ensure again (Records I20, I4), a dispose while a call is in flight with a
// store refusal (Actors I41, I43), and a copy removed and added again around a reload (WriteLanes
// R16, I15; Changes R3, R17). Each breach prints its Story, to paste into the fixture.
describe("lifecycle Stories over every fixture with saved records (Records I20, I4; Actors I41, I43; WriteLanes I15)", () => {
  for (const fixture of new Set(persistedSamples.map((p) => p.fixture)))
    it(`Records I20, Actors I41, WriteLanes I15: ${fixture}'s lifecycle Stories keep every run rule`, async () => {
      const failed: Array<string> = [];
      let count = 0;
      let saved = false;

      for (const { samples } of persistedSamples.filter((p) => p.fixture === fixture)) {
        // oxlint-disable-next-line no-await-in-loop -- one samples set at a time: each run is its own world
        const { saves, lifecycles } = await lifecyclesOf(samples);
        count += lifecycles.length;
        saved ||= saves;

        for (const lifecycle of lifecycles) {
          const run = imaged(lifecycle);

          const breaches = [
            ...brokenOf(run).map((b) => b.summary),
            ...(lifecycle.name === "dispose in flight" ? unended(run) : []),
            ...(lifecycle.name === "copy around a reload" ? copyHearings(run) : []),
          ];

          if (breaches.length > 0)
            failed.push(
              `${lifecycle.name}:\n${breaches.join("\n")}\n${print(samples, `${samples.id}/lifecycle`, lifecycle.steps)}`,
            );
        }
      }

      // A fixture whose samples save no record crosses no lifecycle pair; every other crosses one.
      expect(count > 0 || !saved).toBe(true);
      expect(failed).toEqual([]);
    });
});

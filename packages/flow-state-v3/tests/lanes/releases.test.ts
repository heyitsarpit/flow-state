import { describe, expect, it } from "vite-plus/test";
import { serializeClient } from "../../fixtures/lanes/app.ts";
import {
  branchClient,
  branchesOver,
  repoOver,
  syncOut,
} from "../../fixtures/lanes/stories/releases.ts";
import { heard, reports } from "../restore/opens.ts";
import { checked } from "../rules/rules.ts";

// A release that changes the `serialize` sync's key from the repository to the repository and
// branch. Expected results: a lane whose saved key text no longer reads by the key Schema is
// carried byte for byte, delivered to no actor and reported at each boot; a build whose key
// Schema reads it again restores it, and its one unknown is heard (Records reference table,
// `lanes` key text row; Carried; I4, I16; Identity "no re-keying"). What a commit of the new key
// for the same repository does while the old lane is carried, Records Identity and Operations O3's
// old-version hold answer differently, so no test here asserts it.

const WORK = "work/Lanes/serialize/serialize-1";

describe("a sync out when the release keyed by branch replaces the first (Records reference table, Carried; I4, I16)", () => {
  const upgraded = async () => {
    const first = checked(await syncOut.run());
    const stored = first.checkpoints.out.records.stored;

    const run = checked(
      await branchesOver("lanes/release-by-branch", stored)
        .ensure(branchClient)
        .checkpoint("booted")
        .reload()
        .checkpoint("again")
        .run(),
    );

    return { stored, run };
  };

  it("Records Carried, I16: the lane saved under the repository key is carried unheard and reported at each boot of the second release", async () => {
    const { run } = await upgraded();

    expect(reports(run, 2)).toContain(`ObligationCarried ${WORK}`);
    expect(reports(run, 3)).toContain(`ObligationCarried ${WORK}`);
    expect([...heard(run, 2, "sync"), ...heard(run, 3, "sync")]).toEqual([]);
  });

  it("Records I4: the carried lane's record keeps its bytes across both boots", async () => {
    const { stored, run } = await upgraded();

    expect(stored.get(WORK)).toEqual(expect.any(String));
    expect(run.checkpoints.again.records.stored.get(WORK)).toBe(stored.get(WORK));
  });

  it("Records Carried (a build that declares the name again reads it): the first release, back, restores the lane and hears its one unknown", async () => {
    const { run } = await upgraded();

    const back = checked(
      await repoOver("lanes/rolled-back-by-repo", run.checkpoints.again.records.stored)
        .ensure(serializeClient)
        .checkpoint("restored")
        .run(),
    );

    expect(heard(back, 2, "sync")).toEqual(["Unsure"]);
  });
});

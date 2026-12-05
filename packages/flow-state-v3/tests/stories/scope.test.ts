import { describe, expect, it } from "vite-plus/test";
import { acme, workspaceQuietSetup } from "../../fixtures/session/app.ts";
import { Org } from "../../fixtures/session/machines/org.ts";
import { IdentityFake } from "../../fixtures/session/server/layer.ts";
import { runRules } from "../../fixtures/rules.ts";
import { Story, Tab } from "../../src/host/testing/index.ts";
import { played } from "../rules/played.ts";

// A checkpoint inside a tab scope captures after the scope's earlier words settled (Stories R5).

describe("a scope's checkpoint reads a settled tab (Stories R5)", () => {
  it("Stories R5: a checkpoint inside openTab reads the rename the scope sent before it (wrong ending: the name before the rename)", async () => {
    const run = await played(
      Story.app(workspaceQuietSetup, {
        id: "session/scope-settled",
        fixtures: [IdentityFake],
        runRules,
      })
        .ensure(acme)
        .openTab(Tab("second"), (t) =>
          t
            .ensure(acme)
            .send(acme, Org.E.Rename({ name: "From the second tab" }))
            .checkpoint("inside"),
        ),
    );

    expect(run.checkpoints.inside.read(acme)?.memory.name).toBe("From the second tab");
  });
});

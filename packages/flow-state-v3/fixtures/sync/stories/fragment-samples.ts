import { samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Git } from "../../services/git/server/git.ts";
import { GitFake } from "../../services/git/server/layer.ts";
import { client } from "../app.ts";
import { Sync } from "../machines/sync.ts";
import { gitLimitedSetup, limitedRepo } from "../grown-app.ts";
import { Repo } from "../machines/repo.ts";

/**
 * What a repository and its client do under rate limits, for generated runs: syncs, commits and
 * pushes, with the host limiting for 0 and 9 seconds.
 */
export const limitSamples = samplesOf({
  id: "sync-limits",
  story: Story.app(gitLimitedSetup, { id: "sync-limits/samples", fixtures: [GitFake], runRules }),
  names: { setup: "gitLimitedSetup", fixtures: ["GitFake"] },
  actors: { client, limitedRepo },
  servers: { Git },
  failures: [],
  landedFailures: [],
  values: {},
  controls: [Git.rateLimit({ retryAfterMs: 0 }), Git.rateLimit({ retryAfterMs: 9000 })],
  steps: (story) =>
    story
      .send(client, Sync.E.SyncRepo({ repo: "docs" }))
      .send(limitedRepo, Repo.E.Commit())
      .send(limitedRepo, Repo.E.PushSeen()),
});

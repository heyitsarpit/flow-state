import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Git } from "../../services/git/server/git.ts";
import { GitFake } from "../../services/git/server/layer.ts";
import { client } from "../app.ts";
import { Sync } from "../machines/sync.ts";
import { gitLimitedSetup, limitedRepo } from "../grown-app.ts";

/**
 * The docs repository's client is rate limited for 9 seconds: the repository asks it to sync again
 * after one second, then two, then four, and stops once the limit clears.
 */
export const limitBackoff = Story.app(gitLimitedSetup, {
  id: "sync/limit-backoff",
  fixtures: [GitFake],
  runRules,
})
  .ensure(client)
  .ensure(limitedRepo)
  .world(Git.rateLimit({ retryAfterMs: 9000 }))
  .send(client, Sync.E.SyncRepo({ repo: "docs" }))
  .checkpoint("limited")
  .advance("999 millis")
  .checkpoint("just before 1 s")
  .advance("1 millis")
  .checkpoint("at 1 s")
  .advance("2 seconds")
  .checkpoint("at 3 s")
  .advance("4 seconds")
  .checkpoint("at 7 s")
  .advance("10 seconds")
  .checkpoint("cleared");

/**
 * Every rate-limit Story, by name.
 */
export const limitStories = { limitBackoff };

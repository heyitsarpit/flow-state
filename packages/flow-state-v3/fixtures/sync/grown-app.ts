import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { GitLive } from "../services/git/adapters/git.ts";
import { client } from "./app.ts";
import { SyncMachine } from "./machines/sync.ts";
import { RepoMachine } from "./machines/repo.ts";

/**
 * The docs repository, with its rate limit.
 */
export const limitedRepo = actorRef(RepoMachine, { repo: "docs" });

/**
 * The Git app grown with rate limits, under its app id.
 */
export const gitLimited = app({
  id: "git",
  machines: {
    sync: SyncMachine,
    repo: { machine: RepoMachine, context: { head: client, cooling: client } },
  },
});

/**
 * The grown app's real setup: the Git host over HTTP, with no persistence.
 */
export const gitLimitedSetup = runtimeSetup({
  app: gitLimited,
  services: GitLive("https://git.example"),
});

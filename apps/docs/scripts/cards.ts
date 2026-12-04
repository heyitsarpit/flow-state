// The docs cards' recordings, read from `record-cards.ts` as a subprocess: it runs the Stories
// through `flow-state/testing`, which only bun resolves from the workspace sources.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { docsRoot } from "./pages.ts";

let cached: ReadonlyMap<string, string> | undefined;

/** Each recording's file name under `generated/cards/` and its text. Runs the recorder once. */
export const recordedCards = (): ReadonlyMap<string, string> => {
  if (cached !== undefined) return cached;

  const dir = mkdtempSync(join(tmpdir(), "flow-cards-"));

  try {
    execFileSync("bun", [join(docsRoot, "scripts", "record-cards.ts"), dir], {
      timeout: 120_000,
      stdio: ["ignore", "ignore", "inherit"],
    });

    cached = new Map(readdirSync(dir).map((name) => [name, readFileSync(join(dir, name), "utf8")]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  return cached;
};

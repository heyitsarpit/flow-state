import { describe, expect, it } from "vite-plus/test";
import type { Cut } from "../../../src/host/testing/index.ts";
import { played } from "../../rules/played.ts";
import { sweptClean } from "../fragments.ts";

// Signing in again, the `Reauth` subroutine in the persisted `AuthSession`. Expected results:
// Machines O1, O2, the Changes End table (Left runs `whenAbandoned`; an exit does not) and I14.

const stories = () => import("../../../fixtures/sign-in/pending/stories.ts");

const sessionAt = async (cut: Cut) =>
  cut.read((await import("../../../fixtures/sign-in/pending/app.ts")).reauthSession);

describe("signing in again (Machines O2; Changes R16, I14)", () => {
  it.fails("Machines O2: a refused answer moves to the retry screen, an accepted one exits back signed in, nothing noted", async () => {
    const run = await played((await stories()).reauthConfirmed);

    expect((await sessionAt(run.checkpoints.prompt))?.state).toMatch(/^REAUTH/u);
    expect((await sessionAt(run.checkpoints.confirmed))?.state).toBe("SIGNED_IN");
    expect((await sessionAt(run.checkpoints.confirmed))?.memory.notice).toBe("");
  });

  it.fails("Changes R16: signing out mid-prompt abandons it, told once in that turn", async () => {
    const run = await played((await stories()).reauthSignedOut);
    const out = await sessionAt(run.checkpoints["signed out"]);

    expect(out?.state).toBe("SIGNED_OUT");
    expect(out?.memory.notice).toBe("sign-in again for elif@kamp.us interrupted");
  });

  it.fails("Changes I14: a reload at the retry screen keeps it with nothing noted, and its own timer exits two minutes on", async () => {
    const run = await played((await stories()).reauthReloaded);
    const retry = await sessionAt(run.checkpoints.retry);
    const reloaded = await sessionAt(run.checkpoints.reloaded);

    expect(reloaded?.state).toBe(retry?.state);
    expect(reloaded?.memory.notice).toBe("");
    expect((await sessionAt(run.checkpoints["timed out"]))?.state).toBe("SIGNED_OUT");
  });

  it.fails("Changes I14: a reload at every step of the sign-in-again Stories breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).reauthStories));
  });
});

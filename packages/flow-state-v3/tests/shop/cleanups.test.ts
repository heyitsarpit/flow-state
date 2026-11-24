import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  CHECKING,
  manyChecksCleanupsFail,
  statusCheckCleanupDies,
} from "../../fixtures/shop/stories/cleanups.ts";
import type { Evidence } from "../../src/host/inspect.ts";

// The checkout's intent check whose abort hook throws (Actors R23; Operations R9, I17; Diagnostics
// O2, O3): each failed cleanup is its own CleanupFailed, naming the actor and the operation whose
// cleanup failed, in phase order, the services' last. A read is released when its actor ends, so
// its failed cleanup quarantines no ref (Operations R8; the host test "a released read's failed
// cleanup is no ensure's to report"): the checkout opens again, and the failure is reported once.

const cleanupsFailed = (records: ReadonlyArray<Evidence>) =>
  records.flatMap((e) => (e._tag === "Issue" && e.code === "CleanupFailed" ? [e] : []));

// Who each CleanupFailed names: the actor and operation of a work cleanup, or none.
const named = (records: ReadonlyArray<Evidence>) =>
  cleanupsFailed(records).map((e) =>
    Option.match(e.ending, {
      onNone: () => "services",
      onSome: ({ actor, operation }) => `${actor.name} ${operation}`,
    }),
  );

describe("a checkout's status check whose abort hook throws (Actors R23; Diagnostics O2)", () => {
  it("Actors R23: the checkout leaving with its check out opens again, and the signing out reports the failed cleanup once", async () => {
    const run = await statusCheckCleanupDies.run();

    expect(run.checkpoints.checking.inspection.actors.map((a) => a.snapshot.state)).toEqual([
      "UNSURE",
    ]);
    expect(run.checkpoints.back.inspection.actors).toHaveLength(1);
    expect(cleanupsFailed(run.evidence)).toHaveLength(1);
  });

  it("Diagnostics O2: the reported cleanup names the checkout and its intent read", async () => {
    const run = await statusCheckCleanupDies.run();

    expect(named(run.evidence)).toEqual(["checkout-1 intent"]);
  });
});

describe("many checks whose abort hooks throw, and a session that fails to close (L1; Operations I17)", () => {
  it("Operations I17: one CleanupFailed per failed cleanup, each naming its own checkout, the work's before the services'", async () => {
    const run = await manyChecksCleanupsFail.run();
    const names = named(run.evidence);

    expect(names).toHaveLength(CHECKING + 1);
    expect(new Set(names.slice(0, CHECKING)).size).toBe(CHECKING);
    expect(names.slice(0, CHECKING).every((n) => n.endsWith(" intent"))).toBe(true);
    expect(names.at(-1)).toBe("services");
  });
});

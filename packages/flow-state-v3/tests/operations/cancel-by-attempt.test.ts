import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { pushesClient } from "../../fixtures/lanes/app.ts";
import { Pushes } from "../../fixtures/lanes/machines/pushes.ts";
import {
  carriedHolds,
  carriedKept,
  dismissStates,
  giveUpHeld,
  giveUpRestored,
  noNotice,
  tagReplaced,
  nothingLeft,
  otherRepository,
  staleAfterReload,
  staleGiveUp,
  stopOnWire,
} from "../../fixtures/lanes/stories/pushes.ts";
import { check } from "../../src/index.ts";
import { endings, laneFacts } from "../checkout.ts";
import { played } from "../rules/played.ts";

// Expected results come from Operations R16 (cancel by Attempt; the definite answer beats the
// cancel; an interrupt ends nothing) and Changes R27 (a state-token denial names its state).

const flow = { repo: "flow" };

const docs = { repo: "docs" };

const missed = (run: { readonly evidence: Parameters<typeof laneFacts>[0] }) =>
  laneFacts(run.evidence, "CancelMissed");

describe("a cancel aimed at one Attempt hits only that Attempt (Operations R16, I26)", () => {
  it("Operations R16, I26: a give-up from a notice whose push already landed misses, and the push promoted behind it lands (wrong ending: it is cancelled)", async () => {
    const run = await played(staleGiveUp);
    const before = run.checkpoints["second on the wire"].read(pushesClient);
    const unsure = before?.memory.unsure ?? null;

    const head = Option.flatMap(Option.fromUndefinedOr(before), (s) =>
      Pushes.O.push.get(s.operations, flow),
    );

    expect(Option.map(head, (row) => row.pending)).toEqual(Option.some(true));
    expect(Option.map(head, (row) => row.attempt?.id === unsure?.id)).toEqual(Option.some(false));
    expect(endings(run.evidence, "push").map((e) => `${e.channel} ${e.reason}`)).toEqual([
      "unknown NoResponse",
      "success success",
      "success success",
    ]);
    expect(run.end.read(pushesClient)?.memory.pushed).toBe(2);
    expect(missed(run)).toBe(1);
  });

  it("Operations R16, I26 (must-not): a handle naming the held head releases it as a key cancel would, and the push behind it lands", async () => {
    const run = await played(giveUpHeld);

    expect(missed(run)).toBe(0);
    expect(laneFacts(run.evidence, "Released")).toBe(1);
    expect(run.end.read(pushesClient)?.memory.pushed).toBe(1);
  });

  it("Operations R16, I26: a handle kept in saved memory still names only its own Attempt after a reload: the new push lands (wrong ending: it is cancelled)", async () => {
    const run = await played(staleAfterReload);
    const saved = run.checkpoints.unsure.read(pushesClient)?.memory.unsure?.id;

    expect(run.checkpoints.restored.read(pushesClient)?.memory.unsure?.id).toBe(saved);
    expect(run.end.read(pushesClient)?.memory.pushed).toBe(2);
    expect(missed(run)).toBe(1);
  });

  it("Operations R16, I26: a handle used with another repository's key misses, and that repository's held push stays held", async () => {
    const run = await played(otherRepository);
    const snapshot = run.checkpoints["given up"].read(pushesClient);

    const docsRow = Option.flatMap(Option.fromUndefinedOr(snapshot), (s) =>
      Pushes.O.push.get(s.operations, docs),
    );

    expect(laneFacts(run.evidence, "Released")).toBe(0);
    expect(Option.map(docsRow, (row) => row.uncertain)).toEqual(Option.some(true));
    expect(missed(run)).toBe(1);
  });

  it("Operations R16, I26: a handle with nothing left to cancel misses and lets no kept ending go (wrong ending: the kept ending is let go)", async () => {
    const run = await played(nothingLeft);
    const kept = run.checkpoints.kept.read(pushesClient);
    const givenUp = run.checkpoints["given up"].read(pushesClient);

    expect(kept?.issues.length).toBeGreaterThan(0);
    expect(givenUp?.issues).toEqual(kept?.issues);
    expect(givenUp?.memory).toEqual(kept?.memory);
    expect(missed(run)).toBe(1);
  });

  it("Operations R16, I26 (must-not): with no cancel, the carried lane turns a new push of its key away", async () => {
    const run = await played(carriedHolds);

    expect(endings(run.evidence, "push").map((e) => `${e.channel} ${e.reason}`)).toEqual([
      "notSent Rejected",
    ]);
  });

  it("Operations R16, I26: a missed cancel keeps a carried lane on its key: a new push of that key is turned away (wrong ending: the carried lane is let go and the push is sent)", async () => {
    const run = await played(carriedKept);

    expect(
      run.evidence.some((e) => Evidence.$is("Reported")(e) && e.code === "ObligationCarried"),
    ).toBe(true);
    expect(endings(run.evidence, "push").map((e) => `${e.channel} ${e.reason}`)).toEqual([
      "notSent Rejected",
    ]);
    expect(missed(run)).toBe(1);
  });

  it("Operations R16, I26 (must-not): a handle saved before a reload releases the head restored after it, and the next push lands", async () => {
    const run = await played(giveUpRestored);

    expect(laneFacts(run.evidence, "Released")).toBe(1);
    expect(missed(run)).toBe(0);
    expect(run.end.read(pushesClient)?.memory.pushed).toBe(1);
  });

  it("Operations R16, I26: a handle select giving null names no Attempt: it misses and the push on the wire lands (wrong ending: it is cancelled)", async () => {
    const run = await played(noNotice);

    expect(endings(run.evidence, "push").map((e) => `${e.channel} ${e.reason}`)).toEqual([
      "success success",
    ]);
    expect(run.end.read(pushesClient)?.memory.unsure).toBeNull();
    expect(missed(run)).toBe(1);
  });
});

describe("a displacement ends nothing (Operations R16, I28)", () => {
  it("Operations R16, I28: a tag replaced while its call still runs keeps its mark under the newer tag's (wrong ending: its mark drops at the replacement)", async () => {
    const run = await played(tagReplaced);
    const replaced = run.checkpoints.replaced.read(pushesClient);

    const shown = Option.flatMap(Option.fromUndefinedOr(replaced), (s) =>
      Pushes.O.head.get(s.operations, flow),
    );

    expect(Option.map(shown, (row) => row.data)).toEqual(Option.some({ head: "a1b2c3++" }));
  });
});

describe("an interrupt ends nothing (Operations R16, I28)", () => {
  it("Operations R16, I28: a push stopped on the wire ends unsure and the head it laid stays shown, predicted (wrong ending: the head drops back at the stop)", async () => {
    const run = await played(stopOnWire);
    const stopped = run.checkpoints.stopped.read(pushesClient);

    const shown = Option.flatMap(Option.fromUndefinedOr(stopped), (s) =>
      Pushes.O.head.get(s.operations, flow),
    );

    expect(endings(run.evidence, "push").map((e) => `${e.channel} ${e.reason}`)).toEqual([
      "unknown Cancelled",
    ]);
    expect(Option.map(shown, (row) => [row.data, row.predicted])).toEqual(
      Option.some([{ head: "pushing" }, true]),
    );
  });
});

describe("a state-token denial names its state (Changes R27, I18)", () => {
  it("Changes R27: check of a dismiss while not unsure is Denied with NotInState and the token's path", async () => {
    const run = await dismissStates.run();
    const idle = run.checkpoints.idle.read(pushesClient);
    const unsure = run.checkpoints.unsure.read(pushesClient);

    const denied = idle === undefined ? undefined : check(idle, Pushes.E.Dismiss());

    expect(denied?._tag).toBe("Denied");
    expect(denied?._tag === "Denied" ? denied.reasons : []).toEqual([
      { code: "NotInState", context: { state: "OPEN.UNSURE" } },
    ]);
    expect(unsure === undefined ? undefined : check(unsure, Pushes.E.Dismiss())._tag).toBe(
      "Allowed",
    );
  });
});

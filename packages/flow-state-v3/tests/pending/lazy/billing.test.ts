import { describe, expect, it } from "vite-plus/test";
import {
  billingBesideRestored,
  billingBootingTab,
  billingClosedStaysAdopted,
  billingDormant,
  billingRenamedWhileDormant,
  billingUnreadable,
} from "../../../fixtures/session/pending/billing.ts";
import { acmeBilling } from "../../../fixtures/session/machines/billing.ts";
import { globex } from "../../../fixtures/session/app.ts";
import type { StoryRun } from "../../../src/host/testing/index.ts";
import { entriesOf, storedOf } from "./entries.ts";

// The session workspace's billing, a lazy entry (the catalog's step 15; Host R20, R21; Records R6,
// R9, R13, R17, I3, I4, I11, I14, I16; Changes R26, I14; LazyFeatures O2, O3). The run rules
// (Records I3, I11, I19 among them) judge every step of each Story.

const notAdopted = (run: StoryRun) =>
  run.evidence.flatMap((e) =>
    e._tag === "SendTargetAbsent" && e.reason === "NotAdopted" ? [e.event] : [],
  );

describe("a dormant feature's records (Records T10; Host R20, I35, I37; LazyFeatures O3)", () => {
  it("Records R6, R13, I4: billing's held plan change keeps its bytes from the boot through captures of another org, until billing is opened", async () => {
    const run = await billingDormant.run();
    const booted = storedOf(run.checkpoints.booted.records.stored, "Workspace/Billing");

    expect(booted.size).toBeGreaterThan(0);
    expect(storedOf(run.checkpoints.captured.records.stored, "Workspace/Billing")).toEqual(booted);
    expect(storedOf(run.checkpoints.dropped.records.stored, "Workspace/Billing")).toEqual(booted);
    expect(run.checkpoints.captured.records.stored.has("actor/Workspace/Org/globex")).toBe(true);
  });

  it("Host R20, I37: the boot adopts nothing: billing reads Inactive and has no actor until it is opened", async () => {
    const run = await billingDormant.run();

    expect(entriesOf(run.checkpoints.booted.inspection)["Workspace/Billing"]).toBe("Inactive");
    expect(run.checkpoints.booted.read(acmeBilling)).toBeUndefined();
    expect(entriesOf(run.checkpoints.adopted.inspection)["Workspace/Billing"]).toBe("Adopted");
  });

  it("Host R20; Actors R16; LazyFeatures O2: a send to unopened billing drops with SendTargetAbsent NotAdopted, though its record is there, and opens nothing", async () => {
    const run = await billingDormant.run();

    expect(notAdopted(run)).toEqual(["ChangePlan"]);
    expect(entriesOf(run.checkpoints.dropped.inspection)["Workspace/Billing"]).toBe("Inactive");
  });

  it("Records R9, R16, I14; Changes R26, I14: opening billing restores its plan and tells its unsure change once, then never again after a reload", async () => {
    const run = await billingDormant.run();
    const adopted = run.checkpoints.adopted.read(acmeBilling);
    const reopened = run.checkpoints.reopened.read(acmeBilling);

    expect(adopted?.memory).toMatchObject({ plan: "free", notice: "check your plan", unsure: 1 });
    expect(reopened?.memory).toMatchObject({ unsure: 1 });
  });

  it("Records I14; Changes R26: opening billing with its org unchanged hears no context change", async () => {
    const run = await billingDormant.run();

    expect(run.checkpoints.adopted.read(acmeBilling)?.memory.orgsSeen).toBe(0);
  });
});

describe("adoption adds to the World (Records `install`, Adopt; Host R20; Records T10, Host T12)", () => {
  it("Records R9, I4: opening billing leaves another restored, not yet started org as saved: opened next, it has its saved name", async () => {
    const run = await billingBesideRestored.run();

    // [decided: agent builder 2026-11-28] A checkpoint's read shows a restored record not yet
    // started, so the org is not undefined after adoption; not started means no actor in the cut.
    // Why: snapshotIn reads World.records. Reverse: read only live actors.
    expect(run.checkpoints.adopted.inspection.actors.map((a) => a.actor)).not.toContain(
      "Workspace/Org/globex",
    );
    expect(run.checkpoints.adopted.read(globex)?.memory.name).toBe("Globex");
    expect(run.checkpoints.globex.read(globex)?.memory.name).toBe("Globex");
  });
});

describe("a restored consumer reads its providers as they are (Host R20; Changes R26; Runtime O5; LazyFeatures O3)", () => {
  it("Changes R26; Actors R18, R19: billing opened after its org was renamed while it was unopened hears that change once", async () => {
    const run = await billingRenamedWhileDormant.run();

    expect(run.checkpoints.adopted.read(acmeBilling)?.memory.orgsSeen).toBe(1);
  });
});

describe("an adopted feature stays adopted (Host R20; LazyFeatures O2)", () => {
  it("Host R20: after billing's only actor is disposed, a plan change sent to it is judged as an eager machine's: no record, so dropped NoRecord, never NotAdopted", async () => {
    const run = await billingClosedStaysAdopted.run();

    // [decided: agent builder 2026-11-28] Disposal removes the actor's record for any machine
    // (incarnations `dispose` drops `records`), so the send drops NoRecord; what shows billing
    // stays adopted is that the drop is not NotAdopted. Why: an eager machine's send after its
    // disposal drops the same way. Reverse: keep the record at disposal, for every machine.
    expect(notAdopted(run)).toEqual([]);
    expect(run.evidence.flatMap((e) => (e._tag === "SendTargetAbsent" ? [e.reason] : []))).toEqual([
      "NoRecord",
    ]);
    expect(entriesOf(run.checkpoints.sent.inspection)["Workspace/Billing"]).toBe("Adopted");
    expect(run.checkpoints.sent.inspection.actors).toEqual([
      expect.objectContaining({ actor: "Workspace/Org/acme" }),
    ]);
  });
});

describe("words made before ready, on a lazy entry (Host R18, R20)", () => {
  it("Host R18, R20: in a booting tab, billing's own plan change made before its open is delivered once the load answers, since its open goes first", async () => {
    const run = await billingBootingTab.run();

    expect(notAdopted(run)).toEqual([]);
    expect(run.checkpoints.queued.read(acmeBilling)).toBeUndefined();
    expect(run.checkpoints.booted.read(acmeBilling)?.memory.plan).toBe("team");
  });
});

describe("a dormant record that no longer reads (Records R5, R7, I11; LazyFeatures O3)", () => {
  it("Records R5, I4: the boot keeps billing's unreadable record as it is, since billing is unopened", async () => {
    const run = await billingUnreadable.run();
    const booted = run.checkpoints.booted;

    expect(entriesOf(booted.inspection)["Workspace/Billing"]).toBe("Inactive");
    expect(booted.records.foreign.size).toBeGreaterThan(0);
    expect([...booted.records.foreign].every((key) => booted.records.stored.has(key))).toBe(true);
  });

  it("Records R7, I11; LazyFeatures O3: opening billing over its unreadable record opens it fresh, and billing stays openable", async () => {
    const run = await billingUnreadable.run();

    expect(run.checkpoints.fresh.read(acmeBilling)?.memory).toMatchObject({
      plan: "free",
      unsure: 0,
    });
    expect(entriesOf(run.checkpoints.fresh.inspection)["Workspace/Billing"]).toBe("Adopted");
  });
});

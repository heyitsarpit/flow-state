import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { cellsCheckout } from "../../fixtures/cells/app.ts";
import { Shop } from "../../fixtures/services/shop/server/shop.ts";
import { emptyIds, longKey } from "../../fixtures/cells/stories/edges.ts";
import {
  disposedOnWire,
  neverSentDisposed,
  neverSentDisposedLanded,
  reloadedOnWire,
} from "../../fixtures/cells/stories/structure.ts";
import { Cells } from "../../fixtures/cells/machines/cells.ts";
import { evidenceOf, type StoryRun } from "../../src/host/testing/index.ts";
import { played } from "../rules/played.ts";

const endings = (run: StoryRun) =>
  run.evidence.flatMap((e) => (Evidence.$is("Ended")(e) ? [`${e.channel} ${e.reason}`] : []));

describe("the cell disposed or reloaded mid-pay (fixtures.md S6 under L3)", () => {
  it("Actors R22: a charge on the wire past the disposal's bound ends unknown, and the next incarnation is unsure", async () => {
    const run = await played(disposedOnWire);

    expect(endings(run)[0]).toBe("unknown Disposed");
    expect(run.checkpoints.reloaded.read(cellsCheckout)?.state).toBe("UNSURE");
  });

  // Actors R23: past the disposal's bound the disposal ends and its own changes are not written,
  // so the parked unknown Disposed never reaches the store and the reload derives the head's
  // unknown Restored, heard once (Records R16).
  it("Actors R23, WriteAhead R14: the parked unknown Disposed is not written past the bound, so the restore hears the head's unknown Restored, once", async () => {
    const run = await played(disposedOnWire);

    expect(endings(run)).toEqual(["unknown Disposed", "unknown Restored"]);
    expect(evidenceOf(run, Cells.E.PayUnsure).filter(Evidence.$is("Delivered"))).toHaveLength(1);
  });

  it("Actors R22: a charge never sent, waiting for its acknowledgement, ends NotSent Disposed", async () => {
    const run = await played(neverSentDisposed);

    expect(endings(run)[0]).toBe("notSent Disposed");
  });

  // The user's rule is NotSent when the store knows the Attempt never left. Here the store is held
  // until the tab dies, so the disposal's write never lands and only the acknowledgement does: the
  // next boot cannot tell, and hears the head's unknown Restored once (Actors R23).
  it("Actors R23, Records I12: a charge never sent whose disposal's write never lands is heard unknown Restored once after the reload, since the store never learned it was not sent", async () => {
    const run = await played(neverSentDisposed);

    expect(endings(run)).toEqual(["notSent Disposed", "unknown Restored"]);
    expect(evidenceOf(run, Cells.E.PayUnsure).filter(Evidence.$is("Delivered"))).toHaveLength(1);
    expect(evidenceOf(run, Cells.E.PayNotSent).filter(Evidence.$is("Delivered"))).toEqual([]);
  });

  it("Actors R22, Records I12: a charge never sent whose disposal's write lands is heard NotSent Disposed after the reload, its one ending, never unknown Restored", async () => {
    const run = await played(neverSentDisposedLanded);

    expect(endings(run)).toEqual(["notSent Disposed"]);
    expect(evidenceOf(run, Cells.E.PayNotSent).filter(Evidence.$is("Delivered"))).toHaveLength(1);
  });

  it("WriteAhead R14: a charge on the wire at a reload is heard unknown Restored", async () => {
    const run = await played(reloadedOnWire);

    expect(endings(run)).toEqual(["unknown Restored"]);
    expect(run.checkpoints.reloaded.read(cellsCheckout)?.state).toBe("UNSURE");
  });
});

describe("the cell's ids at their edges (fixtures.md E1, E3)", () => {
  it("E1: an empty cart and intent id pay like any other", async () => {
    const run = await played(emptyIds);

    expect(run.checkpoints.paid.read(cellsCheckout)?.state).toBe("PAID");
  });

  it("E3, Operations O1: an intent id of 100,000 characters is the key of one payment, which is sent once and pays", async () => {
    const run = await played(longKey);

    expect(run.checkpoints.paid.read(cellsCheckout)?.state).toBe("PAID");
    expect(run.end.read(Shop.confirm)).toHaveLength(1);
  });
});

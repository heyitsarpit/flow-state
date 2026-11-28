import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { checkoutOwed, unreadOwed } from "../../fixtures/shop/stories/usual.ts";
import type { StoryRun } from "../../src/host/testing/index.ts";
import { TraceRecord } from "../../src/host/trace.ts";

const reports = (run: StoryRun, open: number) =>
  run.trace.events.flatMap((e) =>
    e.tab.open === open &&
    TraceRecord.$is("Runtime")(e.record) &&
    Evidence.$is("Reported")(e.record.evidence)
      ? [`${e.record.evidence.code} ${Option.getOrElse(e.record.evidence.record, () => "-")}`]
      : [],
  );

describe("an owed record the boot cannot read (Records Stage 1 row 4)", () => {
  it("Records Stage 1 row 4: a newer owed record keeps its whole identity unread, reported at each boot, and its bytes stay", async () => {
    const run = await unreadOwed.run();
    const named = (open: number) => reports(run, open).map((r) => r.split(" ")[1] ?? "");
    const kept = ["actor/Checkout/Pay/checkout-1", checkoutOwed];

    expect(named(2)).toEqual(kept);
    expect(named(3)).toEqual(kept);
    expect(run.checkpoints["second boot"].records.stored.get(checkoutOwed)).toContain(
      '"format":10',
    );
  });

  it("Records Fates Kept(Newer): each record of the newer group is reported RecordKept at each boot, not RecordUndecodable", async () => {
    const run = await unreadOwed.run();
    const kept = ["RecordKept actor/Checkout/Pay/checkout-1", `RecordKept ${checkoutOwed}`];

    expect(reports(run, 2)).toEqual(kept);
    expect(reports(run, 3)).toEqual(kept);
  });
});

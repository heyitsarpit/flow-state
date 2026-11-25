import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { checkout } from "../../../fixtures/shop/app.ts";
import { shopStory } from "../../../fixtures/shop/stories/usual.ts";
import { Evidence } from "../../../src/host/internals.ts";
import type { StoryRun } from "../../../src/host/testing/index.ts";
import { TraceRecord } from "../../../src/host/trace.ts";
import { rules } from "../../rules/rules.ts";

// The committed-prefix run rules (image, restore and forget join the run
// rules; WriteAhead I15's `acknowledgedBeforeSent` is the write-ahead clause and is reused, not
// added). Red until the rules exist: `rules` has none titled Records I4 or Records I20.

const KEY = "actor/Shop/Checkout/checkout-1";

const ruleOf = (title: string) => rules.find((r) => r.rule === title);

type Placed = {
  readonly open: number;
  readonly batch: {
    readonly keys: ReadonlyArray<string>;
    readonly removes: ReadonlyArray<string>;
    readonly purpose: "capture" | "flush" | "acknowledge";
  };
};

// A kept or dormant key is known by its boot report's reason ("kept (why)" or "dormant"), whatever
// its code: Kept(Newer), Kept(Orphan) and Dormant report RecordKept, Kept(Structure) and Kept(Name)
// RecordUndecodable or RecordShapeChanged, Kept(NotPersisted) RecordNotPersisted (admit.ts codeOf).
// A run over a real run's end cut whose evidence reports KEY kept at the boot of open 1, then the
// given batches, each landed, in order: the rule reads evidence, trace opens and batches only.
const keptThen = async (
  batches: ReadonlyArray<Placed>,
  report: { readonly code: "RecordKept" | "RecordUndecodable"; readonly reason: string } = {
    code: "RecordKept",
    reason: "kept (Newer): a format above this build's",
  },
) => {
  const real = await shopStory("rules/kept").ensure(checkout).run();
  const kept = Evidence.Reported({
    code: report.code,
    record: Option.some(KEY),
    reason: report.reason,
  });

  return {
    ...real,
    steps: [],
    checkpoints: {},
    evidence: [kept],
    trace: {
      storyId: "rules/kept",
      events: [
        {
          sequence: 1,
          tab: { name: "main", open: 1 },
          record: TraceRecord.Runtime({ evidence: kept }),
        },
      ],
    },
    end: {
      ...real.end,
      records: {
        ...real.end.records,
        batches: batches.map((b, n) => ({
          tab: { name: "main", open: b.open },
          purpose: b.batch.purpose,
          keys: b.batch.keys,
          removes: b.batch.removes,
          acknowledges: [],
          status: "landed" as const,
          step: n + 1,
          answered: Option.some(n + 1),
        })),
      },
    },
  } satisfies StoryRun;
};

const capture = { keys: [KEY], removes: [], purpose: "capture" as const };

describe("a kept record's bytes never change (Records I4), on every run", () => {
  it("Records I4: a batch of the open whose boot kept a key, writing that key, is a breach", async () => {
    const run = await keptThen([{ open: 1, batch: capture }]);

    expect(ruleOf("Records I4")?.breaches(run) ?? []).toHaveLength(1);
  });

  it("Records I4: a kept key no batch writes is no breach", async () => {
    const run = await keptThen([
      { open: 1, batch: { keys: ["actor/Shop/Cart/cart-1"], removes: [], purpose: "capture" } },
    ]);

    expect(ruleOf("Records I4")?.breaches(run) ?? ["not built"]).toEqual([]);
  });

  it("Records I4: a batch that removes a kept key is a breach: a kept key leaves only by a forget, the store's clear, never a batch", async () => {
    const run = await keptThen([
      { open: 1, batch: { keys: [], removes: [KEY], purpose: "capture" } },
    ]);

    expect(ruleOf("Records I4")?.breaches(run) ?? []).toHaveLength(1);
  });

  it("Records I4: a key kept for its structure, reported RecordUndecodable, is kept all the same: a batch writing it is a breach", async () => {
    const run = await keptThen([{ open: 1, batch: capture }], {
      code: "RecordUndecodable",
      reason: "kept (Structure): the work side fails stage 1",
    });

    expect(ruleOf("Records I4")?.breaches(run) ?? []).toHaveLength(1);
  });

  it("Records I4: a key reset at the boot is not kept: its first save is no breach", async () => {
    const run = await keptThen([{ open: 1, batch: capture }], {
      code: "RecordUndecodable",
      reason: "reset (Structure): a state the build lacks",
    });

    expect(ruleOf("Records I4")?.breaches(run) ?? ["not built"]).toEqual([]);
  });

  it("Records I4: a later open whose boot did not keep the key may write it", async () => {
    const run = await keptThen([{ open: 2, batch: capture }]);

    expect(ruleOf("Records I4")?.breaches(run) ?? ["not built"]).toEqual([]);
  });
});

describe("the saved scope is the image of one committed prefix (Records I20)", () => {
  it("Records I20 (image): a run rule judges every run's store against the images of its quiescent cuts", () => {
    expect(ruleOf("Records I20")).toBeDefined();
  });

  it("Records I20 (forget): a run rule judges that after a forget answered done the scope stays empty through the closing", () => {
    expect(rules.filter((r) => r.rule.startsWith("Records I20")).length).toBeGreaterThanOrEqual(2);
  });

  it("Records I20 (image): the image rule passes on a real honest run, the kept-bytes and image rules alike", async () => {
    const run = await shopStory("rules/honest").ensure(checkout).run();
    const prefix = rules.filter((r) => r.rule === "Records I4" || r.rule.startsWith("Records I20"));

    expect(prefix.length).toBeGreaterThanOrEqual(3);
    expect(prefix.flatMap((r) => r.breaches(run))).toEqual([]);
  });
});

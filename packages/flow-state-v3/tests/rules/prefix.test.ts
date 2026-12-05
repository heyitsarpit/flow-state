import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { checkout } from "../../fixtures/shop/app.ts";
import { shopStory } from "../../fixtures/shop/stories/usual.ts";
import { digestOf, Evidence } from "../../src/host/internals.ts";
import {
  buildRunIndex,
  type Clear,
  type Image,
  Step,
  type StoryRun,
} from "../../src/host/testing/index.ts";
import { TraceRecord } from "../../src/host/trace.ts";
import { rules } from "./rules.ts";

// The committed-prefix run rules, named once: "Records I4", "Records I20 (image)", "Records I20
// (forget)" and "Records I20 (progress)". Restore is the sequence sweep's lookup, not a run rule;
// WriteAhead I15's `acknowledgedBeforeSent` is the write-ahead clause, reused.

// The checkout's actor record key (`record-key.ts#keyText`): machine Checkout/Pay, name checkout-1.
const KEY = "actor/Checkout/Pay/checkout-1";

const ruleOf = (title: string) => rules.find((r) => r.rule === title);
const brokenFor = (title: string, run: StoryRun) => ruleOf(title)?.broken(run, buildRunIndex(run));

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
      ...real.trace,
      storyId: "rules/kept",
      events: [
        {
          sequence: 1,
          step: 0,
          now: 0,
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
          landing: n,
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

    expect(brokenFor("Records I4", run) ?? []).toHaveLength(1);
  });

  it("Records I4: a kept key no batch writes is no breach", async () => {
    const run = await keptThen([
      { open: 1, batch: { keys: ["actor/Shop/Cart/cart-1"], removes: [], purpose: "capture" } },
    ]);

    expect(brokenFor("Records I4", run) ?? ["not built"]).toEqual([]);
  });

  it("Records I4: a batch that removes a kept key is a breach: a kept key leaves only by a forget, the store's clear, never a batch", async () => {
    const run = await keptThen([
      { open: 1, batch: { keys: [], removes: [KEY], purpose: "capture" } },
    ]);

    expect(ruleOf("Records I4")?.broken(run, buildRunIndex(run)) ?? []).toHaveLength(1);
  });

  it("Records I4: a key kept for its structure, reported RecordUndecodable, is kept all the same: a batch writing it is a breach", async () => {
    const run = await keptThen([{ open: 1, batch: capture }], {
      code: "RecordUndecodable",
      reason: "kept (Structure): the work side fails stage 1",
    });

    expect(ruleOf("Records I4")?.broken(run, buildRunIndex(run)) ?? []).toHaveLength(1);
  });

  it("Records I4: a key reset at the boot is not kept: its first save is no breach", async () => {
    const run = await keptThen([{ open: 1, batch: capture }], {
      code: "RecordUndecodable",
      reason: "reset (Structure): a state the build lacks",
    });

    expect(ruleOf("Records I4")?.broken(run, buildRunIndex(run)) ?? ["not built"]).toEqual([]);
  });

  it("Records I4: a dormant key (reported RecordKept, reason dormant) is kept: a batch writing it is a breach", async () => {
    const run = await keptThen([{ open: 1, batch: capture }], {
      code: "RecordKept",
      reason: "dormant: leaves wait for adoption",
    });

    expect(ruleOf("Records I4")?.broken(run, buildRunIndex(run)) ?? []).toHaveLength(1);
  });

  it("Records I4: a later open whose boot did not keep the key may write it", async () => {
    const run = await keptThen([{ open: 2, batch: capture }]);

    expect(ruleOf("Records I4")?.broken(run, buildRunIndex(run)) ?? ["not built"]).toEqual([]);
  });
});

// The run's record of the committed prefix: after each quiescent step, the image of the World
// (kept keys riding along) beside the store's records then; and each store clear (a forget), with
// the step its answer was heard. One tab, main, open 1.
const MAIN = { name: "main", open: 1 };

const map = (entries: Readonly<Record<string, string>>) =>
  digestOf(new Map(Object.entries(entries)));

type Shown = Omit<Image, "tab">;

// A run whose steps are the given ones and whose prefix record is the given images, clears and
// landed batches.
const prefixRun = async (
  images: ReadonlyArray<Shown>,
  told: {
    readonly steps: StoryRun["steps"];
    readonly clears: ReadonlyArray<Omit<Clear, "tab">>;
    readonly landedAt: ReadonlyArray<number>;
  },
) => {
  const real = await shopStory("rules/prefix").ensure(checkout).run();

  return {
    ...real,
    steps: told.steps,
    checkpoints: {},
    evidence: [],
    end: {
      ...real.end,
      records: {
        ...real.end.records,
        images: images.map((i) => ({ ...i, tab: MAIN })),
        clears: told.clears.map((c) => ({ ...c, tab: MAIN })),
        batches: told.landedAt.map((step) => ({
          tab: MAIN,
          purpose: "capture" as const,
          keys: [KEY],
          removes: [],
          acknowledges: [],
          status: "landed" as const,
          landing: step,
          step,
          answered: Option.some(step),
        })),
      },
    },
  } satisfies StoryRun;
};

const NONE = { steps: [], clears: [], landedAt: [] };

const C0 = map({});
const C1 = map({ [KEY]: "v1" });
const C2 = map({ [KEY]: "v2", "actor/Checkout/Pay/checkout-2": "w1" });

describe("the saved scope is the image of one committed prefix (Records I20)", () => {
  it("Records I20 (image): a store equal to no cut's image (two cuts mixed) is a breach", async () => {
    const torn = map({ [KEY]: "v2" });

    const run = await prefixRun(
      [
        { step: 1, image: C1, stored: C1 },
        { step: 2, image: C2, stored: torn },
      ],
      NONE,
    );

    expect(brokenFor("Records I20 (image)", run) ?? []).toHaveLength(1);
  });

  it("Records I20 (image): a store one cut behind the World, every key of one cut, is no breach", async () => {
    const run = await prefixRun(
      [
        { step: 1, image: C1, stored: C0 },
        { step: 2, image: C2, stored: C1 },
        { step: 3, image: C2, stored: C2 },
      ],
      NONE,
    );

    expect(brokenFor("Records I20 (image)", run) ?? ["not built"]).toEqual([]);
  });

  it("Records I20 (forget): a batch landing after a forget answered done is a breach", async () => {
    const run = await prefixRun(
      [
        { step: 1, image: C1, stored: C1 },
        { step: 3, image: C1, stored: C1 },
      ],
      { ...NONE, clears: [{ step: 2, answered: Option.some(2) }], landedAt: [3] },
    );

    expect(brokenFor("Records I20 (forget)", run) ?? []).toHaveLength(1);
  });

  it("Records I20 (forget): a forget answered done, the scope empty to the end, is no breach", async () => {
    const run = await prefixRun(
      [
        { step: 1, image: C1, stored: C1 },
        { step: 3, image: C0, stored: C0 },
      ],
      { ...NONE, clears: [{ step: 2, answered: Option.some(2) }], landedAt: [1] },
    );

    expect(brokenFor("Records I20 (forget)", run) ?? ["not built"]).toEqual([]);
  });

  it("Records I20 (progress): under honest words the store moving back to an earlier cut is a breach", async () => {
    const run = await prefixRun(
      [
        { step: 1, image: C1, stored: C1 },
        { step: 2, image: C2, stored: C2 },
        { step: 3, image: C2, stored: C1 },
      ],
      NONE,
    );

    expect(brokenFor("Records I20 (progress)", run) ?? []).toHaveLength(1);
  });

  it("Records I20 (progress): after a death that lost acknowledged batches, an earlier cut is no breach", async () => {
    const run = await prefixRun(
      [
        { step: 1, image: C1, stored: C1 },
        { step: 2, image: C2, stored: C2 },
        { step: 4, image: C1, stored: C1 },
      ],
      {
        ...NONE,
        steps: [
          Step.advance({ duration: "1 second" }),
          Step.advance({ duration: "1 second" }),
          Step.reload({ inflight: "land", lostAcked: 1 }),
          Step.advance({ duration: "1 second" }),
        ],
      },
    );

    expect(brokenFor("Records I20 (progress)", run) ?? ["not built"]).toEqual([]);
  });
});

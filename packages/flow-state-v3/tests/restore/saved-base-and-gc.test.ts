import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { library } from "../../fixtures/draft/app.ts";
import { Library } from "../../fixtures/draft/machines/library.ts";
import { draftStory } from "../../fixtures/draft/stories/usual.ts";
import type { Cut } from "../../src/host/testing/index.ts";
import { claimsIn } from "../entities/views.ts";

// Two Persistence claims with one test each before (@plan.Persistence.O3, O4): a domain write's
// lane record saves its `basedOn` per record when a version was known at mint, and the restored
// doubt's re-send keeps it (Records R16, R18; EntityStore R2); a write minted with no version
// known saves none. Restored unobserved entries start `gcTime` at `ready`, not at their saved
// `at` (Operations Entry store; Records Occasions that do not compare).

const Envelope = Schema.fromJsonString(
  Schema.Struct({ format: Schema.Number, body: Schema.Unknown }),
);

const decode = Schema.decodeUnknownSync(Envelope);

const savedClaims = (cut: Cut) =>
  [...cut.records.stored].flatMap(([key, text]) =>
    key.startsWith("work/") ? claimsIn(decode(text).body) : [],
  );

describe("a domain write's saved base (Persistence O3, O4; Records R16, R18)", () => {
  it("Records R16, R18: an adjust sent on version 1 keeps basedOn 1 in its saved head across a reload, and the restored doubt's re-send asks the server if-match 1", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("../entities/ledger.ts");

    const run = await ledgerStory("ledger/based-on-reload")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold({ at: "response" }))
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .checkpoint("sent")
      .reload()
      .ensure(teller("t1"))
      .checkpoint("reloaded")
      .send(teller("t1"), Teller.E.RetryAdjust({ account: "a" }))
      .checkpoint("resent")
      .run();

    expect(savedClaims(run.checkpoints.reloaded).map((c) => c["basedOn"])).toEqual([1]);
    expect(run.checkpoints.resent.read(LedgerServer.adjust).map((c) => c.input.ifMatch)).toEqual([
      1, 1,
    ]);
  });

  it("Records R18 (must not): an adjust of an account never read has no version at mint, and its saved head holds no basedOn", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("../entities/ledger.ts");

    const run = await ledgerStory("ledger/based-on-none")
      .ensure(teller("t1"))
      .world(LedgerServer.adjust.hold({ at: "response" }))
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .checkpoint("sent")
      .run();

    const claims = savedClaims(run.checkpoints.sent);

    expect(claims).toHaveLength(1);
    expect(claims.map((c) => Object.hasOwn(c, "basedOn"))).toEqual([false]);
  });
});

const DOCUMENT = "entry/Draft/document|";

const saved = (cut: Cut) => [...cut.records.stored.keys()].filter((k) => k.startsWith(DOCUMENT));

const showPlan = Library.E.Show({ id: "doc-1" });

// The plan's read is saved at 0 and kept a day; the page reloads at 12 hours and nothing shows it.
const unobserved = draftStory("draft/saved-entry-unobserved")
  .send(library, showPlan)
  .checkpoint("loaded")
  .advance("12 hours")
  .reload({ reattach: false })
  .checkpoint("ready")
  .advance("23 hours")
  .checkpoint("a day after the save")
  .advance("2 hours")
  .checkpoint("a day after ready");

describe("restored unobserved entries (Persistence O4; Operations Entry store)", () => {
  it("Persistence O4: a restored entry nothing observes starts its gcTime at ready: kept 35 hours after its save, 23 after ready, and gone a day after ready", async () => {
    const run = await unobserved.run();

    expect(saved(run.checkpoints.ready)).toHaveLength(1);
    expect(saved(run.checkpoints["a day after the save"])).toHaveLength(1);
    expect(saved(run.checkpoints["a day after ready"])).toEqual([]);
  });
});

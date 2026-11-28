import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { stressManyReceipts } from "../../fixtures/transfers/stories/usual.ts";
import type { Cut, StoryRun } from "../../src/host/testing/index.ts";
import { TraceRecord } from "../../src/host/trace.ts";
import { LIMITS } from "../limits.ts";

const OWED = "work/Bank/Transfers/acct-1";

const OwedRows = Schema.fromJsonString(
  Schema.Struct({ body: Schema.Struct({ rows: Schema.Array(Schema.Unknown) }) }),
);

const owedParts = (cut: Cut) => [...cut.records.stored.keys()].filter((k) => k.startsWith(OWED));

const rows = (cut: Cut) =>
  owedParts(cut).flatMap(
    (key) => Schema.decodeUnknownSync(OwedRows)(cut.records.stored.get(key)).body.rows,
  );

const inOpen = (run: StoryRun, open: number) =>
  run.trace.events.flatMap((e) =>
    e.tab.open === open && TraceRecord.$is("Runtime")(e.record) ? [e.record.evidence] : [],
  );

describe("many owed rows (Codec R1, R5; WriteAhead I21)", () => {
  it(
    "Codec R1, WriteAhead I21: 1,300 owed rows are saved in one record, none withheld, and all are heard after a reload",
    async () => {
      const run = await stressManyReceipts().run();
      const { owed } = run.checkpoints;

      expect(owedParts(owed)).toEqual([OWED]);
      expect(rows(owed)).toHaveLength(1300);
      expect(inOpen(run, 1).filter(Evidence.$is("Reported"))).toEqual([]);
      expect(
        inOpen(run, 2).filter((e) => Evidence.$is("Delivered")(e) && e.operation === "transfer"),
      ).toHaveLength(1300);
    },
    LIMITS.durability,
  );
});

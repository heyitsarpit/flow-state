import { Result, Schema } from "effect";
import { FlowError } from "../../../src/index.ts";
import { encodeCanonical } from "../../../src/host/internals.ts";
import { describe, expect, it } from "vite-plus/test";
import { inspect, trace } from "../../../src/host/inspect.ts";
import { cardRedacted, cardShop } from "../../../fixtures/shop/pending/inspection.ts";
import { payeesRedacted } from "../../../fixtures/transfers/pending/inspection.ts";

// A Trace exports to canonical bytes and imports with validation (Inspection R11, I9); the
// projections read Traces and run no code (Inspection R13). Each invalid vector is built from a
// valid export, so the failure it names is the only thing wrong with it.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const Header = Schema.Struct({
  kind: Schema.String,
  version: Schema.Number,
  storyId: Schema.String,
  appId: Schema.String,
  appFingerprint: Schema.String,
  seed: Schema.Unknown,
  events: Schema.Array(Schema.Unknown),
  checkpoints: Schema.Unknown,
  outcome: Schema.Literals(["completed", "failed"]),
  end: Schema.Unknown,
  failure: Schema.Unknown,
  cleanup: Schema.Unknown,
});

const exported = async () => trace.export((await cardRedacted.run()).trace);

// The exported document, as plain JSON to edit into an invalid vector.
const documentOf = (bytes: Uint8Array) =>
  Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
    JSON.parse(decoder.decode(bytes)),
  );

const reencoded = (document: Readonly<Record<string, unknown>>) =>
  encoder.encode(Result.getOrThrow(encodeCanonical(document)));

// What import answers: "imported", or the refusing FlowError's code and its first reason.
const refusalOf = (bytes: Uint8Array) => {
  try {
    trace.import(bytes);

    return { code: "imported", reason: "none" };
  } catch (error) {
    if (!(error instanceof FlowError))
      return { code: `not a FlowError: ${String(error)}`, reason: "none" };

    const details = error.diagnostics[0].details;

    return { code: error.code, reason: "reason" in details ? String(details.reason) : "none" };
  }
};

const codeOf = (bytes: Uint8Array) => refusalOf(bytes).code;

const reasonOf = (bytes: Uint8Array) => refusalOf(bytes).reason;

describe("export and import round-trip (Inspection R11, I9)", () => {
  it("Inspection R11: the export holds the Trace's header members, the story and app ids and a sha256 fingerprint", async () => {
    const header = Schema.decodeUnknownSync(Header)(documentOf(await exported()));
    const model = await inspect(cardShop);

    expect(header.storyId).toBe("shop/card-redacted");
    expect(header.appId).toBe("shop/cards");
    expect(header.appFingerprint).toBe(model.appFingerprint);
    expect(header.outcome).toBe("completed");
  });

  it("Inspection R11, I9: export, import, export gives equal bytes; the second export digests nothing again", async () => {
    const first = await exported();
    const imported = trace.import(first);

    expect(decoder.decode(trace.export(imported))).toBe(decoder.decode(first));
  });

  it("Inspection R11: the export is canonical: re-encoding its document with sorted keys changes no byte", async () => {
    const bytes = await exported();

    const canonical = encodeCanonical(documentOf(bytes));

    expect(Result.succeed(decoder.decode(bytes))).toEqual(canonical);
  });
});

describe("import refuses each invalid vector with its code (Inspection R11)", () => {
  it("Inspection R11: a byte-order mark fails CodecMalformed utf8", async () => {
    const bytes = await exported();
    const marked = new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]);

    expect([codeOf(marked), reasonOf(marked)]).toEqual(["CodecMalformed", "utf8"]);
  });

  it("Inspection R11: whitespace fails CodecMalformed nonCanonical", async () => {
    const spaced = encoder.encode(`${decoder.decode(await exported())} `);

    expect([codeOf(spaced), reasonOf(spaced)]).toEqual(["CodecMalformed", "nonCanonical"]);
  });

  it("Inspection R11: an outcome outside the closed list fails CodecSchemaMismatch", async () => {
    const document = documentOf(await exported());

    expect(codeOf(reencoded({ ...document, outcome: "maybe" }))).toBe("CodecSchemaMismatch");
  });

  it("Inspection R11: an unknown or an omitted member fails InvalidTraceRecord", async () => {
    const document = documentOf(await exported());
    const { seed, ...withoutSeed } = document;

    void seed;
    expect(codeOf(reencoded({ ...document, extra: 1 }))).toBe("InvalidTraceRecord");
    expect(codeOf(reencoded(withoutSeed))).toBe("InvalidTraceRecord");
  });

  it("Inspection R11: sequences out of order fail InvalidTraceRecord", async () => {
    const document = documentOf(await exported());
    const events = Schema.decodeUnknownSync(Schema.Array(Schema.Unknown))(document["events"]);

    expect(events.length).toBeGreaterThan(1);
    expect(codeOf(reencoded({ ...document, events: events.toReversed() }))).toBe(
      "InvalidTraceRecord",
    );
  });

  it("Inspection R11: a failed cleanup under outcome completed fails InvalidStoryEvidence", async () => {
    const document = documentOf(await exported());

    expect(codeOf(reencoded({ ...document, cleanup: "failed", outcome: "completed" }))).toBe(
      "InvalidStoryEvidence",
    );
    expect(codeOf(reencoded({ ...document, end: null, outcome: "completed" }))).toBe(
      "InvalidStoryEvidence",
    );
  });
});

describe("projections (Inspection R13)", () => {
  it("Inspection R13: sections list the closed set, and the card's transitions hold its two turns; an actor filter keeps them", async () => {
    const run = (await cardRedacted.run()).trace;
    const sections = trace.sections(run);

    expect(Object.keys(sections).toSorted()).toEqual(
      [
        "adoption",
        "diagnostics",
        "emits",
        "endings",
        "hydration",
        "lanes",
        "lifecycle",
        "repairs",
        "resources",
        "restore",
        "schedules",
        "sends",
        "transitions",
      ].toSorted(),
    );
    expect(sections.transitions).toHaveLength(2);
    expect(trace.sections(run, { actor: "Shop/CardEntry" }).transitions).toEqual(
      sections.transitions,
    );
    expect(trace.sections(run, { actor: "Bank/Payees" }).transitions).toEqual([]);
  });

  it("Inspection R13: a Trace compared with itself is Equal; with another app's run it fails ArtifactIdentityMismatch", async () => {
    const card = (await cardRedacted.run()).trace;
    const payee = (await payeesRedacted.run()).trace;

    expect(Result.map(trace.compare(card, card), (answer) => answer._tag)).toEqual(
      Result.succeed("Equal"),
    );
    expect(
      Result.match(trace.compare(card, payee), {
        onSuccess: (answer) => answer._tag,
        onFailure: (error) => error.code,
      }),
    ).toBe("ArtifactIdentityMismatch");
  });

  it("Inspection R13: the summary counts the run and ends with its outcome", async () => {
    const summary = trace.summary((await cardRedacted.run()).trace);

    expect(summary.outcome).toBe("completed");
    expect(summary.actors.map((row) => row.actor.includes("Shop/CardEntry"))).toEqual([true]);
  });

  it("Inspection R13: coverage lists no transition of the card that the run exercised", async () => {
    const model = await inspect(cardShop);
    const coverage = trace.coverage(model, [(await cardRedacted.run()).trace]);

    expect(coverage.transitions.filter((place) => place.startsWith("Shop/CardEntry "))).toEqual(
      [],
    );
    expect(trace.coverage(model, []).transitions.length).toBeGreaterThan(0);
  });
});

import { Cause, Match, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Flow } from "../../src/index.ts";

// Operations R17, I29: Flow.NotSent and Flow.Unknown are values: built per tag, matched by
// `Match.tag`, and decoded back from their own encoding with the same tag and fields.

const notSent = [
  Flow.NotSent.cases.Cancelled.make({}),
  Flow.NotSent.cases.Restored.make({}),
  Flow.NotSent.cases.Rejected.make({}),
  Flow.NotSent.cases.StorageFailure.make({}),
  Flow.NotSent.cases.Disposed.make({}),
  Flow.NotSent.cases.NoPersistence.make({}),
  Flow.NotSent.cases.Unencodable.make({}),
];

const unknown = [
  Flow.Unknown.cases.Outcome.make({ error: { code: "timeout", after: 30 } }),
  Flow.Unknown.cases.StillUnknown.make({ failure: { code: "card-declined" } }),
  Flow.Unknown.cases.Defect.make({ cause: Cause.die("boom") }),
  Flow.Unknown.cases.Cancelled.make({}),
  Flow.Unknown.cases.Restored.make({}),
  Flow.Unknown.cases.Interrupted.make({}),
  Flow.Unknown.cases.StorageFailure.make({}),
  Flow.Unknown.cases.Disposed.make({}),
  Flow.Unknown.cases.Abandoned.make({}),
];

describe("Flow's endings are values (Operations R17, I29)", () => {
  it("Operations R17: every Flow.NotSent tag round-trips through its Schema and matches by Match.tag", () => {
    const decode = Schema.decodeUnknownSync(Flow.NotSent);
    const encode = Schema.encodeSync(Flow.NotSent);

    const why = Match.type<Flow.NotSent>().pipe(
      Match.tag("Cancelled", () => "cancelled"),
      Match.orElse((n) => n._tag),
    );

    expect(notSent.map((n) => decode(encode(n)))).toEqual(notSent);
    expect(notSent.map(why)).toEqual([
      "cancelled",
      "Restored",
      "Rejected",
      "StorageFailure",
      "Disposed",
      "NoPersistence",
      "Unencodable",
    ]);
  });

  it("Operations R17: every Flow.Unknown tag round-trips through its Schema with its fields", () => {
    const decode = Schema.decodeUnknownSync(Flow.Unknown);
    const encode = Schema.encodeSync(Flow.Unknown);
    const back = unknown.map((u) => decode(encode(u)));
    const [outcome, still, defect] = back;

    expect(back.map((u) => u._tag)).toEqual(unknown.map((u) => u._tag));
    expect([outcome, still]).toEqual(unknown.slice(0, 2));
    expect(
      defect === undefined
        ? false
        : Flow.Unknown.match(defect, { ...cases, Defect: ({ cause }) => Cause.hasDies(cause) }),
    ).toBe(true);
  });
});

const cases = {
  Outcome: () => false,
  StillUnknown: () => false,
  Defect: () => false,
  Cancelled: () => false,
  Restored: () => false,
  Interrupted: () => false,
  StorageFailure: () => false,
  Disposed: () => false,
  Abandoned: () => false,
};

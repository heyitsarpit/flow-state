import { Option, Predicate, Result, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { withEndingsRenamed, workFromFive } from "./record-step.ts";
import { strictly, WorkRecord } from "./record-shape.ts";

// The format 7 step's rename (Operations Q8; Records R12): only Flow's own old text, at a work
// record's ending positions: an unknown's reason, with its why when it names the same reason (a
// refused hold saved both), and a NotSent's reason and why. An application's failure tag and every
// input, rest or value the application wrote keep their text, whatever they are named.

const OLD = "StorageRefused";
const NEW = "StorageFailure";
const SEED = "0".repeat(32);

// User data that looks like an ending: an input member named `ending`.
const lookalike = { cents: 5, ending: { channel: "unknown", reason: OLD, value: { why: OLD } } };

const record = (renamed: boolean) => {
  const flow = renamed ? NEW : OLD;

  return {
    body: {
      lanes: {
        "": {
          "Bank/transfer": {
            '{"transferId":"t1"}': {
              head: {
                attempt: `att-${SEED}-1`,
                rest: lookalike,
                retryCount: 0,
                hold: "Held",
                unknown: { ending: { channel: "unknown", reason: flow }, kept: false },
                claims: [],
              },
              queue: [lookalike],
              displaced: [],
            },
          },
        },
      },
      rows: [
        {
          subject: "",
          contract: "Bank/transfer",
          keyText: '{"transferId":"t2"}',
          attempt: `att-${SEED}-2`,
          rest: lookalike,
          ending: { channel: "failure", reason: OLD, value: { _tag: OLD, why: OLD } },
          kept: false,
        },
        {
          subject: "",
          contract: "Bank/transfer",
          keyText: '{"transferId":"t3"}',
          rest: lookalike,
          ending: { channel: "notSent", reason: flow, value: { why: flow } },
          kept: false,
        },
        {
          subject: "",
          contract: "Bank/transfer",
          keyText: '{"transferId":"t4"}',
          attempt: `att-${SEED}-4`,
          rest: lookalike,
          ending: { channel: "success", reason: "success", value: { ending: { reason: OLD } } },
          kept: false,
        },
        {
          subject: "",
          contract: "Bank/transfer",
          keyText: '{"transferId":"t5"}',
          attempt: `att-${SEED}-5`,
          rest: lookalike,
          ending: { channel: "unknown", reason: flow, value: { why: flow } },
          kept: false,
        },
        {
          subject: "",
          contract: "Bank/transfer",
          keyText: '{"transferId":"t6"}',
          attempt: `att-${SEED}-6`,
          rest: lookalike,
          ending: { channel: "unknown", reason: "TimeoutError", value: { why: OLD } },
          kept: false,
        },
      ],
    },
    format: 6,
    shape: "s",
  } satisfies Schema.Json;
};

describe("the format 7 rename reads only Flow's own endings (Operations Q8)", () => {
  it("Operations Q8: an unknown's reason and a NotSent's reason and why are renamed; a failure tag, a success value and every input member named ending keep their text", () => {
    expect(withEndingsRenamed(record(false))).toEqual(record(true));
  });

  it("Records R12: the renamed record is one the current work Shape reads", () => {
    expect(Result.isSuccess(strictly(WorkRecord)(withEndingsRenamed(record(false))))).toBe(true);
  });

  it("Operations Q8: a format 5 owed row is stepped by the same rule: its failure tag kept, its NotSent renamed", () => {
    const row = (channel: string, reason: string) => ({
      operation: "Bank/transfer",
      lane: null,
      attempt: null,
      channel,
      reason,
      value: channel === "notSent" ? { why: reason } : { _tag: reason },
      kept: false,
    });

    const stepped = workFromFive(
      { machine: "Bank/Transfers", name: "acct-1" },
      [],
      Option.some({
        format: 5,
        machine: "Bank/Transfers",
        name: "acct-1",
        rows: [row("failure", OLD), row("notSent", OLD)],
      }),
    );

    expect(
      Result.map(
        stepped,
        Option.map((body) =>
          body.rows.map((r) => (Predicate.hasProperty(r, "ending") ? r.ending : null)),
        ),
      ),
    ).toEqual(
      Result.succeed(
        Option.some([
          { channel: "failure", reason: OLD, value: { _tag: OLD } },
          { channel: "notSent", reason: NEW, value: { why: NEW } },
        ]),
      ),
    );
  });
});

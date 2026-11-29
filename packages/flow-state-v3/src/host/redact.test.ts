import { Redacted, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { makeRedactor } from "./redact.ts";

const Secret = Schema.String.annotate({ sensitive: true });

const DIGEST = /^hmac:[0-9a-f]{64}$/u;

describe("the redactor digests by Schema position and rewrites free text (Inspection R10)", () => {
  it("Inspection R10: a sensitive item after a tuple's rest is digested", () => {
    const redactor = makeRedactor(new Uint8Array(32));
    const schema = Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Number, Secret]);
    const [first, middle, last] = redactor.at(schema.ast, ["a", 1, "late-secret"]);

    expect([first, middle]).toEqual(["a", 1]);
    expect(DIGEST.test(String(last))).toBe(true);
  });

  it("Inspection R10: a long secret holding a shorter learned one is rewritten whole", () => {
    const redactor = makeRedactor(new Uint8Array(32));
    const long = `${"x".repeat(150)}ab${"y".repeat(150)}`;

    redactor.at(Secret.ast, "ab");
    redactor.at(Secret.ast, long);

    expect(redactor.text(`said ${long}.`).includes("x")).toBe(false);
  });

  it("Inspection R10: a Redacted value in a request's input is learned for free text", () => {
    const redactor = makeRedactor(new Uint8Array(32));

    redactor.learnAll({ token: Redacted.make("hunter-two") }, new Set());

    expect(redactor.text("refused hunter-two").includes("hunter-two")).toBe(false);
  });

  it("Inspection R10: a check after the annotation keeps a value sensitive", () => {
    const redactor = makeRedactor(new Uint8Array(32));
    const checked = Secret.check(Schema.isMinLength(2));

    expect(DIGEST.test(String(redactor.at(checked.ast, "checked-secret")))).toBe(true);
  });
});

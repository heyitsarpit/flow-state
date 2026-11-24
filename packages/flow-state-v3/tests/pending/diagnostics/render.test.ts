import { Arbitrary, Cause, Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import * as Errors from "../../../src/error.ts";
import { Diagnostic, FlowError } from "../../../src/index.ts";

// Safe rendering (Diagnostics O4, R10, I10, T6): the formatters are the only place that escapes;
// a Diagnostic keeps its data raw. Every control character from a path, a detail, the summary or
// the help is escaped in every format, the output shows no raw input, stack or Cause, and never
// a location the Diagnostic does not hold. The formatters are built by the Errors slice; until
// then this file is outside the type check and every test here is red.

const FORMATS = ["text", "terse", "json"] as const;

// C0 controls with ESC sequences, DEL, C1 (CSI alone moves a VT220's cursor), the line and paragraph
// separators that split a log line, and the bidirectional controls that reorder what a reader sees.
const HOSTILE = [
  "\u001b[31mred\u001b[0m",
  "\u001b]8;;https://evil.example\u0007link\u001b]8;;\u0007",
  "bell\u0007",
  "nul\u0000",
  "line\r\nforged: ok",
  "tab\there",
  "del\u007f",
  "csi\u009b2J",
  "next\u0085line",
  "sep\u2028arator",
  "para\u2029graph",
  "\u202eexe.txt",
  "iso\u2066late\u2069",
] as const;

// A raw control character or a character that reorders or splits text, other than the newline a
// renderer writes between its own lines.
const RAW =
  /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;

// A file location: a name with a source extension, a colon and a line.
const LOCATION = /[\w./-]+\.(?:ts|tsx|js|mjs|cjs):\d+/u;

const samples = (count: number) =>
  Effect.runSync(Arbitrary.sampleEffect(Arbitrary.schema(Diagnostic), { count, seed: 11 }));

const encode = Schema.encodeSync(Diagnostic);
const decode = Schema.decodeUnknownOption(Diagnostic);

// FLOW_STATE_ALLOW_UNKNOWN: an encoded Diagnostic is JSON.
type Json = unknown;

// Every way to put `text` in one string leaf of a Diagnostic's path or details that its Schema
// accepts, as decoded Diagnostics; `only` keeps the one leaf named.
const planted = (d: Diagnostic, text: string, only?: string) => {
  const data: Record<string, Json> = JSON.parse(JSON.stringify(encode(d)));
  const out: Array<{ readonly leaf: string; readonly diagnostic: Diagnostic }> = [];

  const leaves = (
    value: Json,
    at: ReadonlyArray<string | number>,
  ): Array<ReadonlyArray<string | number>> =>
    typeof value === "string"
      ? [at]
      : Array.isArray(value)
        ? value.flatMap((v, i) => leaves(v, [...at, i]))
        : value !== null && typeof value === "object"
          ? Object.entries(value).flatMap(([k, v]) => leaves(v, [...at, k]))
          : [];

  for (const at of [...leaves(data["path"], ["path"]), ...leaves(data["details"], ["details"])]) {
    if (only !== undefined && at.join(".") !== only) continue;
    const copy = structuredClone(data);
    let parent: Json = copy;
    for (const key of at.slice(0, -1)) parent = (parent as Record<string | number, Json>)[key];
    (parent as Record<string | number, Json>)[at[at.length - 1] as string | number] = text;

    const taken = decode(copy);
    if (taken._tag === "Some") out.push({ leaf: at.join("."), diagnostic: taken.value });
  }

  return out;
};

describe("safe rendering (Diagnostics O4, R10, I10)", () => {
  it("Diagnostics I10: every control character planted in a path or a detail is escaped in every format, and the text keeps its own line count", () => {
    let planted_ = 0;

    for (const d of samples(60))
      for (const text of HOSTILE)
        for (const { leaf, diagnostic: hostile } of planted(d, text)) {
          planted_ += 1;
          const clean = planted(d, "x".repeat(text.length), leaf)[0]?.diagnostic ?? d;

          for (const format of FORMATS) {
            const shown = Errors.render(hostile, format);

            expect(RAW.test(shown), `${format}: ${JSON.stringify(shown)}`).toBe(false);
            expect(shown).toContain(hostile.code);
          }

          expect(Errors.render(hostile, "text").split("\n").length).toBe(
            Errors.render(clean, "text").split("\n").length,
          );
        }

    expect(planted_).toBeGreaterThan(100);
  });

  it("Diagnostics R10: a Diagnostic keeps its data raw; escaping is the renderer's alone", () => {
    let kept = 0;

    for (const d of samples(20))
      for (const { diagnostic: hostile } of planted(d, HOSTILE[0])) {
        const values = [
          ...hostile.path.map(String),
          ...Object.values(hostile.details).filter((v) => typeof v === "string"),
        ];

        expect(values).toContain(HOSTILE[0]);
        kept += 1;
      }

    expect(kept).toBeGreaterThan(0);
  });

  it("Diagnostics O4: the JSON format reads back as the Diagnostic's encoded data, every hostile character escaped as \\u", () => {
    for (const d of samples(40))
      for (const { diagnostic: hostile } of planted(d, HOSTILE[7])) {
        const shown = Errors.render(hostile, "json");
        const read: Record<string, Json> = JSON.parse(shown);

        expect(read).toMatchObject(JSON.parse(JSON.stringify(encode(hostile))));
        expect(shown).toContain("\\u009b");
      }
  });

  it("Diagnostics R10: text and terse show the code, the path, every detail and the help", () => {
    for (const d of samples(40)) {
      const text = Errors.render(d, "text");

      expect(text).toContain(d.code);
      expect(Errors.render(d, "terse")).toContain(d.code);
      for (const segment of d.path)
        if (!RAW.test(String(segment))) expect(text).toContain(String(segment));
      for (const value of Object.values(d.details))
        if (typeof value === "string" && !RAW.test(value)) expect(text).toContain(value);
      if (!RAW.test(d.help)) expect(text).toContain(d.help);
    }
  });

  it("Diagnostics O4: a Diagnostic without a location renders none", () => {
    for (const d of samples(60))
      for (const format of FORMATS)
        if (!LOCATION.test(JSON.stringify(encode(d))))
          expect(LOCATION.test(Errors.render(d, format))).toBe(false);
  });

  it("Diagnostics O3, R9: a FlowError renders every diagnostic in order and nothing of its Cause, stack or fiber ids", async () => {
    const thrown = new Error("SECRET-cause-message");
    const all = samples(40);
    const first = all[0]!;
    const second = all.find(
      (d) => d.code !== first.code && !d.code.includes(first.code) && !first.code.includes(d.code),
    )!;
    const error = new FlowError({
      code: first.code,
      diagnostics: [first, second],
      cause: Cause.combine(Cause.die(thrown), Cause.interrupt(7)),
    });

    for (const format of FORMATS) {
      const shown = Errors.renderAll(error, format);

      expect(shown).not.toContain("SECRET-cause-message");
      expect(shown).not.toMatch(/\n\s+at /u);
      expect(shown).not.toMatch(LOCATION);
      expect(shown).not.toContain("#7");
      expect(shown.indexOf(first.code)).toBeGreaterThanOrEqual(0);
      expect(shown.indexOf(first.code)).toBeLessThan(shown.indexOf(second.code));
    }
  });

  it("Diagnostics O4: raw input a door refused is not shown, in the data or the text", async () => {
    const { Pay } = await import("../../../fixtures/services/shop/machines/pay.ts");
    let refused: unknown;

    try {
      // A card number where the Schema wants a payment method id: the door refuses it.
      Reflect.apply(Pay.E.PayRequested, undefined, [{ paymentMethodId: 4242_4242_4242_4242 }]);
    } catch (error) {
      refused = error;
    }

    expect(refused).toBeInstanceOf(FlowError);

    const error = refused as FlowError;
    const shown = FORMATS.map((f) => Errors.renderAll(error, f)).join("\n");

    expect(shown).not.toContain("4242424242424242");
    expect(JSON.stringify(error.diagnostics.map((d) => encode(d)))).not.toContain(
      "4242424242424242",
    );
  });
});

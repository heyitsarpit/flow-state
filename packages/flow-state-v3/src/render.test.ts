// @effect-diagnostics unstableApiUsage:off -- samples are drawn with Effect's Arbitrary, which Effect marks unstable.
import { Arbitrary, Cause, Effect, Option, Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Diagnostic, FlowError } from "./error.ts";
import { render, renderAll } from "./render.ts";

// Safe rendering (Diagnostics O4, R10, I10, T6): the formatters are the only place that escapes;
// a Diagnostic keeps its data raw. Every control character from a path, a detail, the summary or
// the help is escaped in every format, the output shows no raw input, stack or Cause, and never
// a location the Diagnostic does not hold.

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
  // Every character of the escaped class, walked whole rather than sampled.
  String.fromCodePoint(
    ...[
      [0x00, 0x1f],
      [0x7f, 0x9f],
      [0x61c, 0x61c],
      [0x200e, 0x200f],
      [0x2028, 0x202e],
      [0x2066, 0x2069],
    ].flatMap(([from = 0, to = 0]) => Array.from({ length: to - from + 1 }, (_, i) => from + i)),
  ),
] as const;

// A raw control character or a character that reorders or splits text, other than the newline a
// renderer writes between its own lines.
const RAW =
  // oxlint-disable-next-line eslint/no-control-regex -- the oracle must match every control character a renderer could leak
  /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;

// A file location: a name with a source extension, a colon and a line.
const LOCATION = /[\w./-]+\.(?:ts|tsx|js|mjs|cjs):\d+/u;

const samples = (count: number) =>
  Effect.runSync(Arbitrary.sampleEffect(Arbitrary.schema(Diagnostic), { count, seed: 11 }));

const encode = Schema.encodeSync(Diagnostic);
const decode = Schema.decodeUnknownOption(Diagnostic);
const asJson = Schema.encodeSync(Schema.fromJsonString(Diagnostic));

// FLOW_STATE_ALLOW_UNKNOWN: a printed JSON document, read back to compare with the encoded data.
const readJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

// Every way to put `text` in one string leaf of a Diagnostic's path or details that its Schema
// accepts, as decoded Diagnostics, each named by its leaf.
const planted = (d: Diagnostic, text: string) => {
  const data = encode(d);

  const inPath = data.path.flatMap((segment, i) =>
    Predicate.isString(segment)
      ? [
          {
            leaf: `path.${i}`,
            data: { ...data, path: data.path.map((s, j) => (j === i ? text : s)) },
          },
        ]
      : [],
  );

  const inDetails = Object.entries(data.details).flatMap(([key, value]) =>
    Predicate.isString(value)
      ? [{ leaf: `details.${key}`, data: { ...data, details: { ...data.details, [key]: text } } }]
      : [],
  );

  return [...inPath, ...inDetails].flatMap(({ leaf, data: changed }) =>
    Option.toArray(Option.map(decode(changed), (diagnostic) => ({ leaf, diagnostic }))),
  );
};

// One hostile leaf: printed raw in no format, and the text keeps the line count of the same leaf
// planted with plain text.
const checkLeaf = (d: Diagnostic, text: string, leaf: string, hostile: Diagnostic) => {
  const clean = planted(d, "x".repeat(text.length)).find((p) => p.leaf === leaf)?.diagnostic ?? d;

  for (const format of FORMATS) {
    const shown = render(hostile, format);

    expect([format, RAW.test(shown)]).toEqual([format, false]);
    expect(shown).toContain(hostile.code);
  }

  expect([
    render(hostile, "text").split("\n").length,
    render(hostile, "terse").split("\n").length,
    render(hostile, "json").split("\n").length,
  ]).toEqual([render(clean, "text").split("\n").length, 1, 1]);
};

describe("safe rendering (Diagnostics O4, R10, I10)", () => {
  it("Diagnostics I10: every control character planted in a path or a detail is escaped in every format, and the text keeps its own line count", () => {
    let count = 0;

    for (const d of samples(60))
      for (const text of HOSTILE)
        for (const { leaf, diagnostic } of planted(d, text)) {
          count += 1;
          checkLeaf(d, text, leaf, diagnostic);
        }

    expect(count).toBeGreaterThan(100);
  });

  it("Diagnostics R10: a Diagnostic keeps its data raw; escaping is the renderer's alone", () => {
    let kept = 0;

    for (const d of samples(20))
      for (const { diagnostic: hostile } of planted(d, HOSTILE[0])) {
        const values = [
          ...hostile.path.map(String),
          ...Object.values(hostile.details).filter(Predicate.isString),
        ];

        expect(values).toContain(HOSTILE[0]);
        kept += 1;
      }

    expect(kept).toBeGreaterThan(0);
  });

  it("Diagnostics O4: the JSON format reads back as the Diagnostic's encoded data, every hostile character escaped as \\u", () => {
    for (const d of samples(40))
      for (const { diagnostic: hostile } of planted(d, HOSTILE[7])) {
        const shown = render(hostile, "json");
        expect(readJson(shown)).toMatchObject(encode(hostile));
        expect(shown).toContain("\\u009b");
      }
  });

  it("Diagnostics R10: text and terse show the code, the path, every detail and the help", () => {
    for (const d of samples(40)) {
      const text = render(d, "text");

      // Every fact with no character the renderer escapes, which it prints as it is.
      const facts = [
        d.code,
        ...d.path.map(String),
        ...Object.values(d.details).filter(Predicate.isString),
        d.help,
      ].filter((fact) => !RAW.test(fact));

      expect(render(d, "terse")).toContain(d.code);
      expect(facts.filter((fact) => !text.includes(fact))).toEqual([]);
    }
  });

  it("Diagnostics O4: a Diagnostic without a location renders none", () => {
    for (const d of samples(60))
      for (const format of FORMATS)
        if (!LOCATION.test(asJson(d))) expect(LOCATION.test(render(d, format))).toBe(false);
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
      const shown = renderAll(error, format);

      expect(shown).not.toContain("SECRET-cause-message");
      expect(/\n\s+at /u.test(shown)).toBe(false);
      expect(LOCATION.test(shown)).toBe(false);
      expect(shown).not.toContain("#7");

      // Each whole entry, in order: the first diagnostic's rendering before the second's.
      const at = [first, second].map((d) => shown.indexOf(render(d, format)));

      expect(at.every((n) => n >= 0)).toBe(true);
      expect(at[0]! < at[1]!).toBe(true);
    }

    // JSON is read as data: its entries' codes and paths, in order.
    const parsed = Schema.decodeUnknownSync(
      Schema.fromJsonString(
        Schema.Array(Schema.Struct({ code: Schema.String, path: Schema.Array(Schema.Unknown) })),
      ),
    )(renderAll(error, "json"));

    expect(parsed.map(({ code, path }) => ({ code, path }))).toEqual(
      [first, second].map(({ code, path }) => ({ code, path })),
    );
  });
});

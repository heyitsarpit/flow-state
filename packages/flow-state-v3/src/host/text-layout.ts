// @effect-diagnostics unstableApiUsage:off -- text is measured with effect/cli's displayWidth, which Effect marks unstable.
import { Option } from "effect";
import { CliOutput } from "effect/cli";

/**
 * How text output is coloured: ANSI on a colour terminal, identity everywhere else.
 */
export type Paint = {
  readonly bold: (text: string) => string;
  readonly dim: (text: string) => string;
  readonly red: (text: string) => string;
  readonly yellow: (text: string) => string;
  readonly green: (text: string) => string;
  readonly cyan: (text: string) => string;
};

const same = (text: string) => text;

const sgr = (code: number) => (text: string) => `\u001b[${code}m${text}\u001b[0m`;

/**
 * No colour: the text a pipe, a file, a test or `NO_COLOR` reads.
 */
export const plainPaint: Paint = {
  bold: same,
  dim: same,
  red: same,
  yellow: same,
  green: same,
  cyan: same,
};

const ansiPaint: Paint = {
  bold: sgr(1),
  dim: sgr(2),
  red: sgr(31),
  yellow: sgr(33),
  green: sgr(32),
  cyan: sgr(36),
};

/**
 * The paint for a terminal that can, or cannot, show colour.
 */
export const paintOf = (canColor: boolean) => (canColor ? ansiPaint : plainPaint);

/**
 * The column every text output wraps at, and the width of its footer divider.
 */
export const WIDTH = 92;

/**
 * A count with its noun, plural unless one: `1 error`, `2 warnings`, `3 stories`.
 */
export const counted = (count: number, word: string, many = `${word}s`) =>
  `${count} ${count === 1 ? word : many}`;

/**
 * The outcome a header or footer leads with.
 */
export type Mark = "error" | "warn" | "ok";

const MARKS = {
  error: (paint) => paint.bold(paint.red("×")),
  warn: (paint) => paint.bold(paint.yellow("!")),
  ok: (paint) => paint.green("✓"),
} as const satisfies Record<Mark, (paint: Paint) => string>;

/**
 * A mark's glyph, coloured: a red `×`, a yellow `!`, a green `✓`.
 */
export const markOf = (mark: Mark, paint: Paint) => MARKS[mark](paint);

/**
 * The worst mark of an error and a warning count.
 */
export const markOfCounts = (errors: number, warnings: number) => {
  if (errors > 0) return "error";

  return warnings > 0 ? "warn" : "ok";
};

/**
 * The lines of a list that are not empty: for a line whose parts are each optional.
 */
export const present = (parts: ReadonlyArray<string>) => parts.filter((part) => part !== "");

/**
 * A section header: its title in bold, then its counts after a dim `·`.
 */
export const sectionHeader = (title: string, detail: string, paint: Paint) =>
  detail === "" ? paint.bold(title) : `${paint.bold(title)}${paint.dim(" · ")}${detail}`;

/**
 * The one footer of an output: a divider, then the mark and the summary.
 */
export const footer = (mark: Mark, summary: string, paint: Paint) => [
  paint.dim("─".repeat(WIDTH)),
  `${markOf(mark, paint)} ${summary}`,
];

// Printable ASCII: one column a character, measured without segmenting.
const ASCII = /^[\x20-\x7e]*$/u;

/**
 * The columns text takes in a terminal: a wide character two, a combining mark none.
 */
export const widthOf = (text: string) =>
  ASCII.test(text) ? text.length : CliOutput.displayWidth(text);

/**
 * Words packed greedily onto lines of at most `width` columns; a word longer than a line keeps a
 * line of its own, never split.
 */
export const wrapWords = (text: string, width: number) => {
  const lines: Array<string> = [];
  let current = "";

  for (const word of present(text.split(" "))) {
    if (current !== "" && widthOf(current) + 1 + widthOf(word) <= width)
      current = `${current} ${word}`;
    else {
      if (current !== "") lines.push(current);

      current = word;
    }
  }

  if (current !== "") lines.push(current);

  return lines;
};

const RAIL = "  │ ";
const CLOSE = "  ╰─ ";

/**
 * Text on the rail, wrapped to the output's width: one `│` line per wrapped line.
 */
export const railLines = (text: string) => wrapWords(text, WIDTH - RAIL.length);

/**
 * The line that closes a rail: a `help:` or a `next:` hint.
 */
export type Close = { readonly label: "help" | "next"; readonly text: string };

/**
 * One framed item: its anchor line, its rail lines and its closing hint, wrapped to the width and
 * coloured.
 */
export const framed = (anchor: string, rail: ReadonlyArray<string>, close: Close, paint: Paint) => {
  const lead = `${close.label}: `;
  const [first = "", ...rest] = wrapWords(close.text, WIDTH - CLOSE.length - lead.length);
  const indent = " ".repeat(CLOSE.length + lead.length);

  return [
    anchor,
    ...rail.map((line) => `${paint.dim(RAIL.trimEnd())} ${line}`),
    `${paint.dim(CLOSE)}${paint.cyan(lead)}${first}`,
    ...rest.map((line) => `${indent}${line}`),
  ];
};

/**
 * A list on the rail: each item on a `│` line, the last on the `╰─` line.
 */
export const railList = (items: ReadonlyArray<string>, paint: Paint) =>
  items.map((item, index) =>
    index === items.length - 1
      ? `${paint.dim(CLOSE)}${item}`
      : `${paint.dim(RAIL.trimEnd())} ${item}`,
  );

/**
 * The text a value has when present, else nothing: for an optional part of a line.
 */
export const optionalText = <A>(value: Option.Option<A>, show: (a: A) => string) =>
  Option.match(value, { onNone: () => "", onSome: show });

const OPENERS = "([{";
const CLOSERS = ")]}";

// Where a scan of bracketed, quoted text stands after a character.
type Scan = { readonly depth: number; readonly quoted: boolean; readonly escape: boolean };

const scanQuoted = (scan: Scan, char: string) => {
  if (char === "\\") return { ...scan, escape: true };

  return char === '"' ? { ...scan, quoted: false } : scan;
};

const scanPlain = (scan: Scan, char: string) => {
  if (char === '"') return { ...scan, quoted: true };

  if (OPENERS.includes(char)) return { ...scan, depth: scan.depth + 1 };

  return CLOSERS.includes(char) ? { ...scan, depth: scan.depth - 1 } : scan;
};

const scanned = (scan: Scan, char: string) => {
  if (scan.escape) return { ...scan, escape: false };

  return scan.quoted ? scanQuoted(scan, char) : scanPlain(scan, char);
};

// Whether a segment is one bracketed group, such as `(a, b)`.
const bracketed = (segment: string) => {
  const opener = OPENERS.indexOf(segment.charAt(0));

  return opener >= 0 && CLOSERS.indexOf(segment.charAt(segment.length - 1)) === opener;
};

// A segment's items split at its top-level `, `, each but the last keeping its comma; a segment
// wrapped whole in brackets splits inside them, its later items indented past the bracket.
const splitTopLevel = (segment: string) => {
  const base = bracketed(segment) ? 1 : 0;
  const items: Array<string> = [];
  let scan: Scan = { depth: 0, quoted: false, escape: false };
  let start = 0;

  for (let i = 0; i < segment.length; i += 1) {
    const char = segment.charAt(i);
    const open = !scan.quoted && !scan.escape && scan.depth === base;

    if (open && char === "," && segment.charAt(i + 1) === " ") {
      items.push(segment.slice(start, i + 1));
      start = i + 2;
    }

    scan = scanned(scan, char);
  }

  items.push(segment.slice(start));

  return { items, indent: base === 1 ? " " : "" };
};

// Lines filled greedily: the first `firstWidth` wide, the rest `restWidth`.
const packer = (firstWidth: number, restWidth: number) => {
  const lines: Array<string> = [];
  let current = "";
  const room = () => (lines.length === 0 ? firstWidth : restWidth);

  return {
    lines,
    fitsAlone: (piece: string) =>
      widthOf(piece) <= (current === "" && lines.length === 0 ? firstWidth : restWidth),
    fitsAfter: (piece: string, joiner: string) =>
      current !== "" && widthOf(current) + joiner.length + widthOf(piece) <= room(),
    append: (piece: string, joiner: string) => {
      current = `${current}${joiner}${piece}`;
    },
    start: (piece: string) => {
      if (current !== "") lines.push(current);

      current = piece;
    },
    done: () => (current === "" ? lines : [...lines, current]),
  };
};

// A segment too long for a line, packed item by item from a fresh line.
const packItems = (pack: ReturnType<typeof packer>, segment: string) => {
  const { items, indent } = splitTopLevel(segment);

  for (const [index, item] of items.entries()) {
    if (index > 0 && pack.fitsAfter(item, " ")) pack.append(item, " ");
    else pack.start(index === 0 ? item : `${indent}${item}`);
  }
};

/**
 * A long value cut into lines of `width` columns.
 */
export const chunked = (text: string, width: number) =>
  Array.from({ length: Math.ceil(text.length / width) }, (_, i) =>
    text.slice(i * width, (i + 1) * width),
  );

/**
 * Two-space separated segments packed greedily onto lines, the first `firstWidth` columns wide and
 * the rest `restWidth`; a segment too long for a line breaks at its top-level `, `.
 */
export const packSegments = (text: string, firstWidth: number, restWidth: number) => {
  const pack = packer(firstWidth, restWidth);

  for (const segment of present(text.split("  "))) {
    if (pack.fitsAfter(segment, "  ")) pack.append(segment, "  ");
    else if (pack.fitsAlone(segment)) pack.start(segment);
    else packItems(pack, segment);
  }

  return pack.done();
};

import regions from "../../generated/regions.json";
import type { CardCodeLine } from "./diagram-kit";

export const MAX_COLUMN_LINES = 3;

export const MAX_LINE_CHARS = 72;

const table: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>> = regions;

export type CodeColumn = { readonly title: string; readonly lines: ReadonlyArray<CardCodeLine> };

/**
 * The first line of a region that starts with `startsWith`, trimmed, with the `following` lines
 * after it joined on with a space. The lines come from `generated/regions.json`, never retyped. It
 * throws when the file, the region or the line is gone, so a renamed region fails the build instead
 * of blanking a card.
 */
export const regionLine = (file: string, region: string, startsWith: string, following = 0) => {
  const lines = table[file]?.[region]?.map((line) => line.trim());

  if (lines === undefined) throw new Error(`card code: no region "${region}" in ${file}`);

  const start = lines.findIndex((line) => line.startsWith(startsWith));

  if (start < 0)
    throw new Error(`card code: no line starting "${startsWith}" in ${file}#${region}`);

  return lines.slice(start, start + 1 + following).join(" ");
};

/** One code column; a line over the limits is a defect in the card, not something to truncate. */
export const codeColumn = (title: string, lines: ReadonlyArray<CardCodeLine>) => {
  if (lines.length > MAX_COLUMN_LINES) throw new Error(`card code: "${title}" has too many lines`);

  for (const line of lines)
    if (line.code.length > MAX_LINE_CHARS)
      throw new Error(`card code: "${line.code}" is ${line.code.length} characters`);

  return { title, lines } satisfies CodeColumn;
};

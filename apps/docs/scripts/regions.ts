// Every named region of the Bank and card-only examples, as data for the cards: file, then region
// name, then the region's lines as the pages show them.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { examplesRoot } from "./pages.ts";
import { regionsOf } from "./remark-include.ts";

// The example modules the cards read their code from.
const ROOTS = ["bank", "cards"] as const;

const CODE_DIRECTIVE_RE = /\s*\/\/\s*\[!code\s+[^\]]+\]\s*$/u;

const sourcesUnder = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? sourcesUnder(join(dir, entry.name))
        : /\.tsx?$/u.test(entry.name)
          ? [join(dir, entry.name)]
          : [],
    )
    .sort();

/**
 * The text of `generated/regions.json`: `{ "bank/parts/deposit.ts": { "deposit-def": ["..."] } }`
 * for every file under `examples/bank/` and `examples/cards/` that has a region. A region's lines
 * drop the `[!code ...]` highlight directives, which only the site's code blocks read.
 */
export const regionsJson = () => {
  const files = ROOTS.flatMap((root) => {
    const rootDir = join(examplesRoot, root);

    return sourcesUnder(rootDir).flatMap((file) => {
      const name = `${root}/${file.slice(rootDir.length + 1)}`;
      const regions = regionsOf(readFileSync(file, "utf8"), name);
      const entries = Object.entries(regions).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

      return entries.length === 0
        ? []
        : [
            [
              name,
              Object.fromEntries(
                entries.map(([region, lines]) => [
                  region,
                  lines.map((line) => line.replace(CODE_DIRECTIVE_RE, "")),
                ]),
              ),
            ] as const,
          ];
    });
  });

  return `${JSON.stringify(Object.fromEntries(files), null, 2)}\n`;
};

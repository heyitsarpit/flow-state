// Writes apps/docs/generated/: the API reference overview and concept pages. `--check` writes
// nothing and fails, naming each file, when a generated file differs from what its source gives.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { recordedCards } from "./cards.ts";
import { bankGraphs, diagramPath } from "./graph.ts";
import { docsRoot } from "./pages.ts";
import { referencePage, routes } from "./reference.ts";
import { regionsJson } from "./regions.ts";

export const generatedRoot = join(docsRoot, "generated");

// Each generated file's path under generated/ and its content: the reference pages, the Bank's
// diagrams and the CLI text that goes with them, the examples' regions, and the cards' recordings.
export const generated = (): ReadonlyMap<string, string> => {
  const { appPrint, graphs } = bankGraphs();

  return new Map([
    ...routes.map((route) => [`reference/${route.id}.md`, referencePage(route)] as const),
    ...graphs.map((graph) => [diagramPath(graph), `${graph.source}\n`] as const),
    ["cli/graph-bank.txt", `${appPrint}\n`] as const,
    ["regions.json", regionsJson()] as const,
    ...[...recordedCards()].map(([name, text]) => [`cards/${name}`, text] as const),
  ]);
};

const filesUnder = (root: string, prefix = ""): ReadonlyArray<string> =>
  existsSync(root)
    ? readdirSync(root, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? filesUnder(join(root, entry.name), `${prefix}${entry.name}/`)
          : [`${prefix}${entry.name}`],
      )
    : [];

// The files under `root` that differ from `wanted`: stale, missing, or left over from a route that
// is gone.
export const staleIn = (
  wanted: ReadonlyMap<string, string>,
  root: string,
): ReadonlyArray<string> => {
  const differs = [...wanted].filter(([path, text]) => {
    const file = join(root, path);

    return !existsSync(file) || readFileSync(file, "utf8") !== text;
  });

  return [
    ...differs.map(([path]) => path),
    ...filesUnder(root).filter((path) => !wanted.has(path)),
  ].sort();
};

export const stale = (): ReadonlyArray<string> => staleIn(generated(), generatedRoot);

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const behind = stale();

    if (behind.length > 0) {
      console.error(
        `docs: generated files are stale: ${behind.join(", ")}. Run \`nub run docs:generate\`.`,
      );
      process.exit(1);
    }

    console.log("docs: generated files are fresh");
  } else {
    rmSync(generatedRoot, { recursive: true, force: true });
    const files = generated();

    for (const [path, text] of files) {
      mkdirSync(dirname(join(generatedRoot, path)), { recursive: true });
      writeFileSync(join(generatedRoot, path), text);
    }

    console.log(`docs: wrote ${files.size} generated files`);
  }
}

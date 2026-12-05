import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

// Inspection stays out of production bundles (Inspection R15, I11; Inspection C2): the root,
// react and persistence routes reach, through every relative import, no inspect module, no
// trace codec or renderer, and no CLI or source reader.

const SOURCE = new URL("../../src/", import.meta.url);

const IMPORT =
  /^\s*(?:import|export)\b[^;]*?from\s*"([^"]+)"|\bimport\(\s*"([^"]+)"\s*\)|^\s*import\s*"([^"]+)"/gmu;

// Comments and single-quoted texts (messages quoting code); the formatter writes every import
// specifier in double quotes.
const COMMENT = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$|'(?:[^'\\\n]|\\.)*'/gmu;

const forbidden = (path: string) =>
  /^host\/inspect[^/]*\.ts$/u.test(path) ||
  /^host\/trace[^/]*\.ts$/u.test(path) ||
  path.startsWith("host/cli/") ||
  path === "oxc-parser";

const resolved = (from: string, specifier: string) =>
  specifier.startsWith(".")
    ? new URL(specifier, new URL(from, SOURCE)).href.slice(SOURCE.href.length)
    : specifier;

// The specifiers a source text imports: from-imports, re-exports, dynamic and bare imports.
const specifiersIn = (text: string) =>
  [...text.replace(COMMENT, "").matchAll(IMPORT)].map(
    (match) => match[1] ?? match[2] ?? match[3] ?? "",
  );

// The modules one source file imports; a package import is a leaf.
const importsOf = (path: string) =>
  path.endsWith(".ts") || path.endsWith(".tsx")
    ? specifiersIn(readFileSync(new URL(path, SOURCE), "utf8")).map((found) =>
        resolved(path, found),
      )
    : [];

// Every module an entry reaches, each with the chain that reached it.
const reach = (entry: string) => {
  const chains = new Map<string, ReadonlyArray<string>>([[entry, [entry]]]);
  const queue = [entry];

  for (let path = queue.shift(); path !== undefined; path = queue.shift())
    for (const next of importsOf(path).filter((found) => !chains.has(found))) {
      chains.set(next, [...(chains.get(path) ?? []), next]);
      queue.push(next);
    }

  return chains;
};

describe("inspection stays out of production bundles (Inspection R15, C2)", () => {
  for (const entry of ["index.ts", "react/index.ts", "host/persistence.ts"])
    it(`Inspection R15: ${entry} reaches no inspection module`, () => {
      const chains = reach(entry);

      expect([...chains].filter(([path]) => forbidden(path)).map(([, chain]) => chain)).toEqual([]);
      expect(chains.size).toBeGreaterThan(3);
    });

  it("Inspection R15: the walk is not blind: the testing route does reach the inspect module", () => {
    expect([...reach("host/testing/index.ts").keys()]).toContain("host/inspect.ts");
  });

  it("Inspection R15: the walk sees every import form, a bare side-effect import included", () => {
    const text = [
      'import { a } from "./a.ts";',
      'export { b } from "./b.ts";',
      'import "./c.ts";',
      'const d = () => import("./d.ts");',
      '// import "./not-me.ts";',
    ].join("\n");

    expect(specifiersIn(text)).toEqual(["./a.ts", "./b.ts", "./c.ts", "./d.ts"]);
  });
});

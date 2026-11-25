// Writes apps/docs/src/generated/api-reference.json from packages/flow-state-v3's routes: each
// route's value exports, followed through re-exports to where they are declared, described by the
// first sentence of their doc comment; an export with none fails. `--check` fails when the written
// file is stale.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "oxc-parser";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..", "..", "..");
const packageRoot = resolve(repoRoot, "packages/flow-state-v3");
const outputPath = resolve(repoRoot, "apps/docs/src/generated/api-reference.json");
const checkMode = process.argv.includes("--check");

const routes = [
  {
    id: "core",
    title: "Core",
    importPath: "flow-state-v3",
    description: "Definitions, machines, contracts, apps and the Runtime.",
    file: "src/index.ts",
  },
  {
    id: "testing",
    title: "Testing",
    importPath: "flow-state-v3/testing",
    description: "Stories, fakes, the project config and the store contract.",
    file: "src/host/testing/index.ts",
  },
  {
    id: "inspect",
    title: "Inspect",
    importPath: "flow-state-v3/inspect",
    description: "A Runtime's evidence and its inspection cut.",
    file: "src/host/inspect.ts",
  },
  {
    id: "persistence",
    title: "Persistence",
    importPath: "flow-state-v3/persistence",
    description: "Stores a Runtime saves its records to.",
    file: "src/host/persistence.ts",
  },
];

const parsed = new Map();

const moduleOf = (file) => {
  if (!parsed.has(file)) {
    const text = readFileSync(file, "utf8");
    const result = parseSync(file, text);

    if (result.errors.length > 0) throw new Error(`${file} does not parse`);

    parsed.set(file, { text, program: result.program, comments: result.comments });
  }

  return parsed.get(file);
};

const nameOf = (node) => (node.type === "Identifier" ? node.name : node.value);

const resolveFrom = (file, specifier) => {
  const target = resolve(dirname(file), specifier);

  if (!existsSync(target)) throw new Error(`${file} imports ${specifier}, which is missing`);

  return target;
};

// The names a statement declares as values.
const declaredBy = (declaration) => {
  if (declaration === null || declaration === undefined) return [];

  if (declaration.type === "VariableDeclaration")
    return declaration.declarations.flatMap((d) => (d.id.type === "Identifier" ? [d.id.name] : []));

  if (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration")
    return declaration.id === null ? [] : [declaration.id.name];

  return [];
};

// Where a module's value export is declared: the file and the statement that declares it.
const declarationOf = (file, name, depth = 0) => {
  if (depth > 16) throw new Error(`${name} re-exports too deep from ${file}`);

  const { program } = moduleOf(file);

  for (const statement of program.body) {
    const own = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;

    if (declaredBy(own).includes(name)) return { file, statement };

    if (statement.type === "ExportNamedDeclaration" && statement.exportKind !== "type")
      for (const specifier of statement.specifiers)
        if (specifier.exportKind !== "type" && nameOf(specifier.exported) === name)
          return statement.source === null
            ? declarationOf(file, nameOf(specifier.local), depth + 1)
            : declarationOf(resolveFrom(file, statement.source.value), nameOf(specifier.local), depth + 1);

    if (statement.type === "ImportDeclaration" && statement.importKind !== "type")
      for (const specifier of statement.specifiers)
        if (specifier.type === "ImportSpecifier" && nameOf(specifier.local) === name)
          return declarationOf(resolveFrom(file, statement.source.value), nameOf(specifier.imported), depth + 1);
  }

  throw new Error(`${name} has no declaration reachable from ${file}`);
};

// A route's value exports, in written order.
const valueExportsOf = (file) =>
  moduleOf(file).program.body.flatMap((statement) => {
    if (statement.type !== "ExportNamedDeclaration" || statement.exportKind === "type") return [];

    return statement.declaration === null
      ? statement.specifiers.filter((s) => s.exportKind !== "type").map((s) => nameOf(s.exported))
      : declaredBy(statement.declaration);
  });

// The first sentence of the doc comment just above a statement, or of its export.
const summaryOf = ({ file, statement }) => {
  const { text, comments } = moduleOf(file);
  const doc = comments.findLast(
    (c) => c.type === "Block" && c.value.startsWith("*") && c.end <= statement.start,
  );

  if (doc === undefined || text.slice(doc.end, statement.start).trim().replace(/^(\/\/.*\n?\s*)*/u, "").length > 0)
    return "";

  const prose = doc.value
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/u, "").trim())
    .join(" ")
    .trim();
  const sentence = /^(.+?[.!?])(\s|$)/u.exec(prose);

  return (sentence?.[1] ?? prose).replaceAll(/\{@link ([^}]+)\}/gu, "$1");
};

const output = {
  sections: routes.map((route) => {
    const file = resolve(packageRoot, route.file);

    return {
      id: route.id,
      title: route.title,
      importPath: route.importPath,
      description: route.description,
      entries: valueExportsOf(file).map((name) => {
        const description = summaryOf(declarationOf(file, name));

        if (description === "") throw new Error(`${route.importPath}'s ${name} has no doc comment`);

        return { name, description, href: `/reference/api#${route.id}` };
      }),
    };
  }),
};

const nextContent = `${JSON.stringify(output, null, 2)}\n`;

if (checkMode) {
  const currentContent = readFileSync(outputPath, "utf8");
  if (currentContent !== nextContent) {
    throw new Error(
      "Generated API reference artifact is stale. Run apps/docs/scripts/generate-api-reference.mjs.",
    );
  }
} else {
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, nextContent);
}

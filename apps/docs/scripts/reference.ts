// The API reference: one Markdown page per package route, from the doc comments on the route's value
// exports, followed through re-exports to where each is declared. An export with no doc comment
// fails, so a route is only as complete as its comments.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseSync } from "oxc-parser";
import { repoRoot } from "./pages.ts";

const packageRoot = resolve(repoRoot, "packages/flow-state-v3");

export type Route = {
  readonly id: string;
  readonly title: string;
  readonly importPath: string;
  readonly description: string;
  readonly file: string;
};

// The package's exports, in package.json order. `flow-state` is the name the docs use for the package.
export const routes: ReadonlyArray<Route> = [
  {
    id: "core",
    title: "Core",
    importPath: "flow-state",
    description: "Definitions, machines, contracts, apps and the Runtime.",
    file: "src/index.ts",
  },
  {
    id: "react",
    title: "React",
    importPath: "flow-state/react",
    description: "The provider and hooks that attach actors to components.",
    file: "src/react/index.ts",
  },
  {
    id: "testing",
    title: "Testing",
    importPath: "flow-state/testing",
    description: "Stories, fakes, the project config and the store contract.",
    file: "src/host/testing/index.ts",
  },
  {
    id: "inspect",
    title: "Inspect",
    importPath: "flow-state/inspect",
    description: "A Runtime's evidence and its inspection cut.",
    file: "src/host/inspect.ts",
  },
  {
    id: "persistence",
    title: "Persistence",
    importPath: "flow-state/persistence",
    description: "Stores a Runtime saves its records to.",
    file: "src/host/persistence.ts",
  },
  {
    id: "server",
    title: "Server",
    importPath: "flow-state/server",
    description: "Capturing a Runtime's state on the server for the client.",
    file: "src/host/server.ts",
  },
];

type Node = {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: any;
};
type Comment = {
  readonly type: string;
  readonly value: string;
  readonly start: number;
  readonly end: number;
};
type Parsed = {
  readonly text: string;
  readonly body: ReadonlyArray<Node>;
  readonly comments: ReadonlyArray<Comment>;
};

const parsed = new Map<string, Parsed>();

const moduleOf = (file: string): Parsed => {
  const known = parsed.get(file);

  if (known !== undefined) return known;

  const text = readFileSync(file, "utf8");
  const result = parseSync(file, text);

  if (result.errors.length > 0) throw new Error(`${file} does not parse`);

  const made = {
    text,
    body: result.program.body as ReadonlyArray<Node>,
    comments: result.comments as ReadonlyArray<Comment>,
  };
  parsed.set(file, made);

  return made;
};

const nameOf = (node: Node) =>
  node["type"] === "Identifier" ? (node["name"] as string) : (node["value"] as string);

const resolveFrom = (file: string, specifier: string) => {
  const target = resolve(dirname(file), specifier);

  if (!existsSync(target)) throw new Error(`${file} imports ${specifier}, which is missing`);

  return target;
};

const declaredBy = (declaration: Node | null | undefined): ReadonlyArray<string> => {
  if (declaration === null || declaration === undefined) return [];

  if (declaration["type"] === "VariableDeclaration")
    return (declaration["declarations"] as ReadonlyArray<Node>).flatMap((d) =>
      d["id"].type === "Identifier" ? [d["id"].name as string] : [],
    );

  if (
    declaration["type"] === "FunctionDeclaration" ||
    declaration["type"] === "TSDeclareFunction" ||
    declaration["type"] === "ClassDeclaration"
  )
    return declaration["id"] === null ? [] : [declaration["id"].name as string];

  return [];
};

type Found = { readonly file: string; readonly statement: Node; readonly declaration: Node };

// Where a module's value export is declared: the file and the statement that declares it.
const declarationOf = (file: string, name: string, depth = 0): Found => {
  if (depth > 16) throw new Error(`${name} re-exports too deep from ${file}`);

  for (const statement of moduleOf(file).body) {
    const own: Node =
      statement["type"] === "ExportNamedDeclaration"
        ? (statement["declaration"] as Node)
        : statement;

    if (declaredBy(own).includes(name)) return { file, statement, declaration: own };

    if (statement["type"] === "ExportNamedDeclaration" && statement["exportKind"] !== "type")
      for (const specifier of statement["specifiers"] as ReadonlyArray<Node>)
        if (specifier["exportKind"] !== "type" && nameOf(specifier["exported"]) === name)
          return statement["source"] === null
            ? declarationOf(file, nameOf(specifier["local"]), depth + 1)
            : declarationOf(
                resolveFrom(file, statement["source"].value),
                nameOf(specifier["local"]),
                depth + 1,
              );

    if (statement["type"] === "ImportDeclaration" && statement["importKind"] !== "type")
      for (const specifier of statement["specifiers"] as ReadonlyArray<Node>)
        if (specifier["type"] === "ImportSpecifier" && nameOf(specifier["local"]) === name)
          return declarationOf(
            resolveFrom(file, statement["source"].value),
            nameOf(specifier["imported"]),
            depth + 1,
          );
  }

  throw new Error(`${name} has no declaration reachable from ${file}`);
};

const valueExportsOf = (file: string): ReadonlyArray<string> =>
  moduleOf(file).body.flatMap((statement) => {
    if (statement["type"] !== "ExportNamedDeclaration" || statement["exportKind"] === "type")
      return [];

    return statement["declaration"] === null
      ? (statement["specifiers"] as ReadonlyArray<Node>)
          .filter((s) => s["exportKind"] !== "type")
          .map((s) => nameOf(s["exported"]))
      : declaredBy(statement["declaration"]);
  });

const kindOf = (name: string, { declaration }: Found, name_ = name) => {
  if (declaration["type"] === "FunctionDeclaration" || declaration["type"] === "TSDeclareFunction")
    return "function";
  if (declaration["type"] === "ClassDeclaration") return "class";

  const init = (declaration["declarations"] as ReadonlyArray<Node>).find(
    (d) => d["id"].name === name_,
  )?.["init"] as Node | null;

  return init !== null &&
    init !== undefined &&
    (init["type"] === "ArrowFunctionExpression" || init["type"] === "FunctionExpression")
    ? "function"
    : "const";
};

// The doc comment directly above a statement, as Markdown: asterisks removed, `{@link X}` as `X`.
const proseOf = ({ file, statement }: Found): string => {
  const { text, comments } = moduleOf(file);
  const doc = comments.findLast(
    (c) => c.type === "Block" && c.value.startsWith("*") && c.end <= statement.start,
  );

  if (
    doc === undefined ||
    text
      .slice(doc.end, statement.start)
      .replaceAll(/\/\*[\s\S]*?\*\/|\/\/.*/gu, "")
      .trim().length > 0
  )
    return "";

  return doc.value
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/u, "").trimEnd())
    .join("\n")
    .replaceAll(/\{@link ([^}]+)\}/gu, "`$1`")
    .trim();
};

// One route's page.
export const referencePage = (route: Route): string => {
  const file = resolve(packageRoot, route.file);
  const entries = [...new Set(valueExportsOf(file))].map((name) => {
    const found = declarationOf(file, name);
    const prose = proseOf(found);

    if (prose === "") throw new Error(`${route.importPath}'s ${name} has no doc comment`);

    return `## ${name}\n\n*${kindOf(name, found)}*\n\n${prose}\n`;
  });

  return (
    [
      `# ${route.title}`,
      "",
      `\`import { ... } from "${route.importPath}"\``,
      "",
      route.description,
      "",
      ...entries,
    ]
      .join("\n")
      .trimEnd() + "\n"
  );
};

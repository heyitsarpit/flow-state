// The Bank's diagrams, read from the real CLI: `flow graph --format mermaid` run as a subprocess
// against apps/docs/flow.config.ts. A subprocess because `inspect(app)` refuses machines with
// inline guards and the CLI reads their facts from the sources instead.
import { execFileSync } from "node:child_process";
import { docsRoot, repoRoot } from "./pages.ts";

export type Graph = {
  readonly id: string;
  readonly kind: "app" | "machine";
  readonly source: string;
};

export type Graphs = {
  // What `flow graph --app bank --format mermaid` prints: the app's flowchart and its legend.
  readonly appPrint: string;
  readonly graphs: ReadonlyArray<Graph>;
};

const SECTION_RE = /^## (.+)\n\n```mermaid\n([\s\S]*?)\n```$/gmu;
const STATE_RE = /^\s*state "([^"]+)" as /gmu;

const run = () =>
  execFileSync(
    "bun",
    [
      "--cwd",
      "packages/flow-state-v3",
      "src/host/cli/bin.ts",
      "graph",
      "--project-root",
      docsRoot,
      "--format",
      "mermaid",
    ],
    { cwd: repoRoot, encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] },
  );

// The alt line a diagram needs, taken from its own text so it cannot drift from it. No `;` or `#`:
// Mermaid reads both as syntax.
const altOf = (id: string, kind: Graph["kind"], source: string) => {
  const arrows = source
    .split("\n")
    .filter((line) => line.includes("-->") || line.includes("--")).length;

  if (kind === "machine") {
    const states = [...source.matchAll(STATE_RE)].map((match) => match[1] ?? "");

    return `State diagram of ${id}. States ${states.join(", ")}. ${arrows} transitions between them.`;
  }

  const boxes = [...source.matchAll(/\["([^"<]+)/gu)].map((match) => match[1] ?? "");

  return `Wiring of the ${id} app. Boxes ${boxes.join(", ")}. ${arrows} links between them.`;
};

const withAlt = (id: string, kind: Graph["kind"], source: string) => {
  const [first = "", ...rest] = source.split("\n");

  return [first, `    accDescr: ${altOf(id, kind, source)}`, ...rest].join("\n");
};

let cached: Graphs | undefined;

/**
 * The Bank's app flowchart and one state diagram per machine, each with an alt line, plus the
 * text the CLI page prints for `flow graph --app bank`. It runs the CLI once per process.
 */
export const bankGraphs = (): Graphs => {
  if (cached !== undefined) return cached;

  const output = run();
  const sections = [...output.matchAll(SECTION_RE)];

  const graphs = sections.map((match): Graph => {
    const heading = match[1] ?? "";
    const kind = heading.startsWith("app ") ? "app" : "machine";
    const id = kind === "app" ? heading.slice("app ".length) : heading;

    return { id, kind, source: withAlt(id, kind, match[2] ?? "") };
  });

  const firstMachine = output.indexOf("\n## ", output.indexOf("## ") + 1);

  cached = {
    appPrint: (firstMachine === -1 ? output : output.slice(0, firstMachine)).trimEnd(),
    graphs,
  };

  return cached;
};

// The generated file a diagram is written to, under generated/: `diagrams/bank-deposit.mmd`.
export const diagramPath = (graph: Graph) =>
  `diagrams/${graph.kind === "app" ? `${graph.id}-app` : graph.id.replace("/", "-").toLowerCase()}.mmd`;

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

// Through the root `flow` script, so the CLI starts the way a person starts it.
const run = () =>
  execFileSync("nub", ["run", "flow", "graph", "--project-root", docsRoot, "--format", "mermaid"], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120_000,
    stdio: ["ignore", "pipe", "pipe"],
  });

const ARROW_RE = /^\s*(?!\[\*\])\S+.*(?:-->|---)/u;

// The title and alt line a diagram needs, taken from its own text so they cannot drift from it.
// Only real transitions count, not the `[*]` start arrows. No `;` or `#`: Mermaid reads both as
// syntax.
const labelsOf = (id: string, kind: Graph["kind"], source: string) => {
  const arrows = source.split("\n").filter((line) => ARROW_RE.test(line)).length;

  if (kind === "machine") {
    const states = [...source.matchAll(STATE_RE)].map((match) => match[1] ?? "");

    return {
      title: `${id} state diagram`,
      alt: `State diagram of ${id}. States ${states.join(", ")}. ${arrows} transitions between them.`,
    };
  }

  const boxes = [...source.matchAll(/\["([^"<]+)/gu)].map((match) => match[1] ?? "");

  return {
    title: `${id} app wiring`,
    alt: `Wiring of the ${id} app. Boxes ${boxes.join(", ")}. ${arrows} links between them.`,
  };
};

const withAlt = (id: string, kind: Graph["kind"], source: string) => {
  const [first = "", ...rest] = source.split("\n");

  const { title, alt } = labelsOf(id, kind, source);

  return [first, `    accTitle: ${title}`, `    accDescr: ${alt}`, ...rest].join("\n");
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
  const headings = output.match(/^## /gmu)?.length ?? 0;

  const kinds = sections.map((match) => ((match[1] ?? "").startsWith("app ") ? "app" : "machine"));

  if (
    sections.length !== headings ||
    kinds[0] !== "app" ||
    sections.length < 2 ||
    kinds.slice(1).some((kind) => kind !== "machine")
  ) {
    throw new Error(
      `[graph] \`flow graph\` printed ${headings} sections, ${sections.length} of them diagrams (${kinds.join(", ")}); expected one app, then a machine each`,
    );
  }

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

// The static diagrams (`nub run test`): every Mermaid fence in the guides and every example
// diagram draws with Pele, has an alt line, and keeps the rules of the illustration spec: at most
// eight nodes, and narrow enough for the page column. A name in the Fragments diagrams exists in
// the Bank code.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { docsRoot } from "./pages.ts";
import { expandCodeIncludes } from "./remark-include.ts";
import { renderDiagram, renderFigure } from "./remark-pele.ts";

const pagesRoot = join(docsRoot, "src", "pages");
// A fence marked ```mermaid wide is wide by design: the page puts it in a scrolling details.
const FENCE_RE = /^```mermaid( wide)?\n([\s\S]*?)\n```$/gmu;
const MAX_NODES = 8;
const MAX_WIDTH = 690;
// A textbook figure may break out of the column to 760px.
const MAX_FIGURE_WIDTH = 760;

const pagesUnder = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? pagesUnder(join(dir, entry.name))
      : entry.name.endsWith(".mdx")
        ? [join(dir, entry.name)]
        : [],
  );

const fencesOf = (page: string) =>
  [...readFileSync(page, "utf8").matchAll(FENCE_RE)].map((match) => ({
    page: page.slice(pagesRoot.length + 1),
    source: expandCodeIncludes(match[2] ?? "", page, docsRoot),
    wideByDesign: match[1] !== undefined,
    generated: (match[2] ?? "").includes("[!include generated/"),
  }));

const fences = pagesUnder(pagesRoot).flatMap(fencesOf);

describe("the static diagrams", () => {
  it("find a Mermaid fence on the pages that draw one", () => {
    expect(new Set(fences.map((fence) => fence.page)).size).toBeGreaterThanOrEqual(10);
  });

  for (const [index, fence] of fences.entries()) {
    describe(`${fence.page} #${index + 1}`, () => {
      const figure = /^\s*%%\s*caption\s*:/mu.test(fence.source);
      const diagram = figure
        ? renderFigure(fence.source, `t${index}`, 1)
        : renderDiagram(fence.source, `t${index}`);

      it("draws with a name and an alt line", () => {
        expect(diagram.html).toContain("<title");
        expect(diagram.html).toContain("<desc");
        expect(diagram.html).toContain('role="img"');
      });

      it.skipIf(fence.generated)("has at most eight nodes", () => {
        const first = diagram.html.split("</svg>")[0] ?? "";

        expect((first.match(/class="pele-node /gu)?.length ?? 0) <= MAX_NODES).toBe(true);
      });

      it.skipIf(fence.wideByDesign)("fits the page column", () => {
        expect(diagram.width <= (figure ? MAX_FIGURE_WIDTH : MAX_WIDTH)).toBe(true);
      });
    });
  }

  it("numbers a figure and captions it with its title and sentence", () => {
    const source = [
      "stateDiagram-v2",
      "  %% caption: One `OPEN` state.",
      "  accTitle: A title",
      "  accDescr: An alt line.",
      "  [*] --> OPEN",
    ].join("\n");
    const { html } = renderFigure(source, "f", 3);

    expect(html).toContain("<b>Figure 3.</b> <i>A title.</i> One <code>OPEN</code> state.");
    expect(html).not.toContain("%%");
    expect(() => renderFigure(source.replace(/.*caption.*\n/u, ""), "f", 1)).toThrow("caption");
  });

  it("refuses a diagram without a name or an alt line", () => {
    expect(() => renderDiagram("flowchart LR\n  accDescr: x\n  a --> b", "x")).toThrow("accTitle");
    expect(() => renderDiagram("flowchart LR\n  accTitle: x\n  a --> b", "x")).toThrow("accDescr");
  });

  it("names Fragments states that exist in the Bank code", () => {
    const code = ["deposit.ts", "fragments.ts"]
      .map((file) => readFileSync(join(docsRoot, "examples", "bank", "parts", file), "utf8"))
      .join("\n");
    const compiled = readFileSync(
      join(docsRoot, "examples", "bank", "diagrams", "fragments-compiled.mmd"),
      "utf8",
    );
    const names = [...compiled.matchAll(/^\s*(?:\[\*\] --> )?([A-Z][A-Z_]+)\b/gmu)].map(
      (match) => match[1] ?? "",
    );

    expect(names).toContain("SENDING_CODE");

    for (const name of names) expect(new RegExp(`\\b${name}\\b`, "u").test(code)).toBe(true);
  });
});

// Draws every ```mermaid fence as inline SVG at build time with Pele. Vocs's own Mermaid step runs
// first and swaps a fence for a `VocsMermaid` element that imports `mermaid` in the browser, so
// this plugin takes that element over, removes its import, and puts a `div` holding Pele's SVG in
// its place. The plain-Markdown output never sees the element and keeps the Mermaid source.
import { render, type TextMeasurer } from "pele";
import { expandCodeIncludes, type MdastNode } from "./remark-include.ts";

type JsxAttribute = {
  readonly type: "mdxJsxAttribute";
  readonly name: string;
  readonly value: unknown;
};

type DiagramNode = MdastNode & {
  name?: string;
  attributes?: ReadonlyArray<JsxAttribute>;
};

// The type size of a node label in px at natural width. Pele draws edge labels at 6/7 of it, so
// this keeps them at 13px, the smallest type a diagram may use.
export const DIAGRAM_FONT_SIZE = 15.2;

// Geist Mono sets every glyph 0.6 em wide, so a label's width is its length: no DOM, no canvas.
const monoMeasurer: TextMeasurer = { width: (text, size) => text.length * size * 0.6 };

/**
 * The SVG of a Mermaid diagram, labels measured for the docs' mono font.
 *
 * Use it for any static diagram. Details: the SVG paints with CSS variables (`--pele-*`), so the
 * page's theme switches light and dark without a new render; `idPrefix` keeps ids unique per page.
 * Gotchas: it throws a `PeleError` on a syntax error, and when the diagram has no `accDescr` line,
 * which is its alt text.
 */
const drawn = (source: string, idPrefix: string) => {
  const { svg } = render(source, {
    fontSize: DIAGRAM_FONT_SIZE,
    fontFamily: "var(--fs-mono)",
    measurer: monoMeasurer,
    idPrefix,
    padding: 0,
  });

  // Pele fits the SVG to its container, which would shrink the labels under 14px. The width and
  // height attributes keep natural size instead, and a wide diagram scrolls.
  return svg.replace('style="max-width:100%;height:auto;', 'style="');
};

const LEFT_TO_RIGHT_RE = /^(\s*flowchart\s+)LR\b/mu;

// The tallest a top-to-bottom copy of a left-to-right flowchart may be and still replace it on a
// narrow screen.
const MAX_NARROW_HEIGHT = 560;

const heightOf = (svg: string) => Number(/ height="([\d.]+)"/u.exec(svg)?.[1]);

/**
 * The SVG of a Mermaid diagram, labels measured for the docs' mono font.
 *
 * Use it for any static diagram. Details: the SVG paints with CSS variables (`--pele-*`), so the
 * page's theme switches light and dark without a new render; `idPrefix` keeps ids unique per page.
 * A `flowchart LR` is drawn a second time as `TB` when that copy is at most 560px tall; the page's
 * CSS shows it under 748px. Gotchas: it throws a `PeleError` on a syntax error, and when the
 * diagram has no `accDescr` line, which is its alt text.
 */
export const renderDiagram = (source: string, idPrefix: string) => {
  if (!/^\s*accDescr\s*:/mu.test(source)) {
    throw new Error(
      `[remarkPele] A diagram needs an "accDescr: ..." line as its alt text:\n${source}`,
    );
  }

  const wide = drawn(source, idPrefix);

  if (!LEFT_TO_RIGHT_RE.test(source)) return wide;

  const narrow = drawn(source.replace(LEFT_TO_RIGHT_RE, "$1TB"), `${idPrefix}n`);

  return heightOf(narrow) <= MAX_NARROW_HEIGHT
    ? `<div class="fs-diagram-wide">${wide}</div><div class="fs-diagram-narrow">${narrow}</div>`
    : wide;
};

const isDiagram = (node: DiagramNode) =>
  node.type === "mdxJsxFlowElement" && node.name === "VocsMermaid";

const isMermaidImport = (node: MdastNode) =>
  node.type === "mdxjsEsm" && (node.value ?? "").includes("vocs/mdx/mermaid");

const chartOf = (node: DiagramNode) => {
  const chart = node.attributes?.find((attribute) => attribute.name === "chart")?.value;

  if (typeof chart !== "string") {
    throw new Error("[remarkPele] A mermaid element has no chart source");
  }

  return chart;
};

// `dangerouslySetInnerHTML={{ __html: "<svg>" }}` as MDX knows it: source text and its estree.
const innerHtml = (html: string) => {
  const literal = { type: "Literal", value: html, raw: JSON.stringify(html) };

  return {
    type: "mdxJsxAttributeValueExpression",
    value: `{ __html: ${JSON.stringify(html)} }`,
    data: {
      estree: {
        type: "Program",
        sourceType: "module",
        body: [
          {
            type: "ExpressionStatement",
            expression: {
              type: "ObjectExpression",
              properties: [
                {
                  type: "Property",
                  kind: "init",
                  method: false,
                  shorthand: false,
                  computed: false,
                  key: { type: "Identifier", name: "__html" },
                  value: literal,
                },
              ],
            },
          },
        ],
      },
    },
  };
};

const figure = (svg: string): DiagramNode => ({
  type: "mdxJsxFlowElement",
  name: "div",
  attributes: [
    { type: "mdxJsxAttribute", name: "className", value: "fs-diagram" },
    { type: "mdxJsxAttribute", name: "dangerouslySetInnerHTML", value: innerHtml(svg) },
  ],
  children: [],
});

export const makeRemarkPele =
  (docsRoot: string) => () => (tree: MdastNode, vfile: { readonly path?: string }) => {
    const fromFile = vfile.path ?? docsRoot;
    let count = 0;

    const rewrite = (parent: MdastNode) => {
      parent.children = (parent.children ?? []).map((child) => {
        if (!isDiagram(child)) {
          rewrite(child);

          return child;
        }

        count += 1;

        return figure(
          renderDiagram(expandCodeIncludes(chartOf(child), fromFile, docsRoot), `fs-d${count}`),
        );
      });
    };

    rewrite(tree);
    tree.children = (tree.children ?? []).filter((node) => !isMermaidImport(node));
  };

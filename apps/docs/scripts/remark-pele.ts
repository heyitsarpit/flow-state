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
const DIAGRAM_FONT_SIZE = 15.2;

// Geist Mono sets every glyph 0.6 em wide, so a label's width is its length: no DOM, no canvas.
const monoMeasurer: TextMeasurer = { width: (text, size) => text.length * size * 0.6 };

// Source Serif 4 averages about 0.52 em a glyph over state names and event labels. Small-caps
// names draw narrower than this, so a box is never tighter than its text.
const serifMeasurer: TextMeasurer = { width: (text, size) => text.length * size * 0.52 };

type Face = { readonly fontFamily: string; readonly measurer: TextMeasurer };

const MONO_FACE: Face = { fontFamily: "var(--fs-mono)", measurer: monoMeasurer };
const SERIF_FACE: Face = { fontFamily: "var(--fs-serif)", measurer: serifMeasurer };

const SIZED_STYLE = 'style="max-width:100%;height:auto;';
const GRAPHICS_ROLE = 'role="graphics-document document"';

const drawn = (source: string, idPrefix: string, face: Face = MONO_FACE) => {
  const { svg, width, height } = render(source, {
    fontSize: DIAGRAM_FONT_SIZE,
    fontFamily: face.fontFamily,
    measurer: face.measurer,
    idPrefix,
    padding: 0,
  });

  if (!svg.includes(SIZED_STYLE) || !svg.includes(GRAPHICS_ROLE)) {
    throw new Error("[remarkPele] Pele's SVG no longer has the style and role this plugin patches");
  }

  // Pele fits the SVG to its container, which would shrink the labels under 14px. The width and
  // height attributes keep natural size instead, and a wide diagram scrolls. The role names the
  // SVG one image, labelled by its `accTitle`.
  return {
    html: svg.replace(SIZED_STYLE, 'style="').replace(GRAPHICS_ROLE, 'role="img"'),
    width,
    height,
  };
};

const LEFT_TO_RIGHT_RE = /^(\s*flowchart\s+)LR\b/mu;

// The tallest a top-to-bottom copy of a left-to-right flowchart may be and still replace it on a
// narrow screen. The screen is narrow under 748px: `@media (max-width: 747px)` in
// src/pages/_root.css holds the same fact.
const MAX_NARROW_HEIGHT = 560;

const CAPTION_RE = /^[ \t]*%%[ \t]*caption[ \t]*:[ \t]*(.+?)[ \t]*$/mu;

const titleOf = (source: string) => /^\s*accTitle\s*:\s*(.+)$/mu.exec(source)?.[1]?.trim();

/**
 * A Mermaid diagram drawn as SVG, labels measured for the docs' mono font.
 *
 * Use it for any static diagram. Details: the SVG paints with CSS variables (`--pele-*`), so the
 * page's theme switches light and dark without a new render; `idPrefix` keeps ids unique per page.
 * A `flowchart LR` is drawn a second time as `TB` when that copy is at most 560px tall; the page's
 * CSS shows it on narrow screens. `width` is the natural width of the left-to-right drawing.
 * Gotchas: it throws a `PeleError` on a syntax error, and when the diagram lacks an `accTitle` or
 * an `accDescr` line, which are its name and alt text.
 */
export const renderDiagram = (source: string, idPrefix: string) => {
  const title = titleOf(source);

  if (title === undefined || !/^\s*accDescr\s*:/mu.test(source)) {
    throw new Error(
      `[remarkPele] A diagram needs "accTitle: ..." and "accDescr: ..." lines:\n${source}`,
    );
  }

  const wide = drawn(source, idPrefix);

  if (!LEFT_TO_RIGHT_RE.test(source)) return { html: wide.html, width: wide.width, title };

  const narrow = drawn(source.replace(LEFT_TO_RIGHT_RE, "$1TB"), `${idPrefix}n`);

  return {
    html:
      narrow.height <= MAX_NARROW_HEIGHT
        ? `<div class="fs-diagram-wide">${wide.html}</div><div class="fs-diagram-narrow">${narrow.html}</div>`
        : wide.html,
    width: wide.width,
    title,
  };
};

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

// A caption is prose with `code` spans; nothing else is markup.
const captionHtml = (text: string) => escapeHtml(text).replaceAll(/`([^`]+)`/gu, "<code>$1</code>");

/**
 * A numbered textbook figure: ink line art drawn with Pele, and a caption under it.
 *
 * Use it for a machine diagram that should read as a printed figure. A diagram opts in with one
 * `%% caption: <sentence>` line in its Mermaid source (a fence's meta never reaches this plugin,
 * because Vocs's Mermaid step drops it). The caption reads `Figure n.` in small caps, the diagram's
 * `accTitle` in italics, then the sentence; `` `code` `` spans in the sentence set in mono. Details:
 * `number` counts per page from 1, in document order; a state diagram sets in the serif and a
 * flowchart keeps mono labels, and the `.fs-figure` CSS paints the ink theme. Gotchas: it throws
 * on a source without a caption line, and it never draws the narrow top-to-bottom copy.
 */
export const renderFigure = (source: string, idPrefix: string, number: number) => {
  const caption = CAPTION_RE.exec(source)?.[1];
  const title = titleOf(source);

  if (caption === undefined || title === undefined || !/^\s*accDescr\s*:/mu.test(source)) {
    throw new Error(
      `[remarkPele] A figure needs "%% caption: ...", "accTitle: ..." and "accDescr: ..." lines:\n${source}`,
    );
  }

  const face = /^\s*flowchart\b/mu.test(source) ? MONO_FACE : SERIF_FACE;
  const art = drawn(source.replace(CAPTION_RE, ""), idPrefix, face);

  return {
    title,
    width: art.width,
    html:
      `<div class="fs-figure-art" role="region" aria-label="${escapeHtml(title)}" tabindex="0">${art.html}</div>` +
      `<figcaption><b>Figure ${number}.</b> <i>${escapeHtml(title)}.</i> ${captionHtml(caption)}</figcaption>`,
  };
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

// A focusable region, so a wide diagram scrolls from the keyboard.
const figure = (diagram: { readonly html: string; readonly title: string }): DiagramNode => ({
  type: "mdxJsxFlowElement",
  name: "div",
  attributes: [
    { type: "mdxJsxAttribute", name: "className", value: "fs-diagram" },
    { type: "mdxJsxAttribute", name: "role", value: "region" },
    { type: "mdxJsxAttribute", name: "aria-label", value: diagram.title },
    { type: "mdxJsxAttribute", name: "tabIndex", value: "0" },
    { type: "mdxJsxAttribute", name: "dangerouslySetInnerHTML", value: innerHtml(diagram.html) },
  ],
  children: [],
});

// The figure element: the art and its caption in one `figure`, so the pair moves together.
const textbookFigure = (html: string): DiagramNode => ({
  type: "mdxJsxFlowElement",
  name: "figure",
  attributes: [
    { type: "mdxJsxAttribute", name: "className", value: "fs-figure" },
    { type: "mdxJsxAttribute", name: "dangerouslySetInnerHTML", value: innerHtml(html) },
  ],
  children: [],
});

const survivingFence = (node: MdastNode): boolean =>
  (node.type === "code" && node.lang === "mermaid") || (node.children ?? []).some(survivingFence);

export const makeRemarkPele =
  (docsRoot: string) => () => (tree: MdastNode, vfile: { readonly path?: string }) => {
    const fromFile = vfile.path;
    let count = 0;
    let figures = 0;

    const rewrite = (parent: MdastNode) => {
      parent.children = (parent.children ?? []).map((child) => {
        if (!isDiagram(child)) {
          rewrite(child);

          return child;
        }

        // The page's path resolves its includes; some passes (the search index) have none, and
        // only ever see pages without a diagram to draw.
        if (fromFile === undefined)
          throw new Error("[remarkPele] A page with a diagram has no file path");

        count += 1;

        const source = expandCodeIncludes(chartOf(child), fromFile, docsRoot);

        if (!CAPTION_RE.test(source)) return figure(renderDiagram(source, `fs-d${count}`));

        figures += 1;

        return textbookFigure(renderFigure(source, `fs-d${count}`, figures).html);
      });
    };

    rewrite(tree);

    // Vocs's Mermaid step leaves an import of its browser component on every page with a diagram.
    // The import without a diagram here, or a fence left beside it, means Vocs changed what that
    // step emits, and the page would fall back to Mermaid in the browser.
    const hadImport = (tree.children ?? []).some(isMermaidImport);

    if (hadImport && (count === 0 || survivingFence(tree))) {
      throw new Error(
        `[remarkPele] ${fromFile ?? "a page"}: Vocs's Mermaid output is not what this plugin takes over`,
      );
    }

    tree.children = (tree.children ?? []).filter((node) => !isMermaidImport(node));
  };

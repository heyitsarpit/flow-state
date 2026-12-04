// Writes Vocs Markdown pages under src/pages/ from the generated API reference.
// Hand-written frame files (_root.css, _slots.tsx, *.mdx) are preserved.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { docsRoot, type Page, pagesOf, sectionTitle } from "./pages.ts";
import { generatedRoot } from "./generate.ts";
import { conceptRoutes, routes } from "./reference.ts";

export const pagesRoot = join(docsRoot, "src", "pages");

const pageLink = (page: Page) => `/${page.section}/${page.slug}`;

const FENCE_RE = /(^[ \t]*(?:```|~~~)[^\n]*\n[\s\S]*?^[ \t]*(?:```|~~~)[ \t]*$)/gmu;
const INLINE_OR_HTML_RE = /(`+)([\s\S]*?)\1|<\/?(?:details|summary|hr|br)(?:\s[^<>]*)?\/?>/giu;

const escapeProse = (text: string): string =>
  text.replaceAll("{", "\\{").replaceAll("}", "\\}").replaceAll("<", "\\<");

const mdxSafeOutsideFence = (chunk: string): string => {
  let out = "";
  let cursor = 0;

  for (const match of chunk.matchAll(INLINE_OR_HTML_RE)) {
    const start = match.index ?? 0;
    if (start > cursor) out += escapeProse(chunk.slice(cursor, start));
    out += match[0];
    cursor = start + match[0].length;
  }

  if (cursor < chunk.length) out += escapeProse(chunk.slice(cursor));
  return out;
};

const toVocsDetails = (markdown: string): string =>
  markdown.replaceAll(
    /<details>\n<summary>([^<]+)<\/summary>\n([\s\S]*?)\n<\/details>/gu,
    (_full, title: string, body: string) => `:::details[${title}]\n${body}\n:::`,
  );

// Escapes MDX-significant characters (`{`, `}`, `<`) in prose while leaving fenced code blocks,
// multi-line inline code spans, and disclosure HTML tags untouched, so plain generated Markdown
// compiles cleanly under Vocs's MDX parser without visible `\{` / `\}` escapes.
const mdxSafe = (markdown: string): string =>
  toVocsDetails(
    markdown
      .split(FENCE_RE)
      .map((chunk, index) => (index % 2 === 1 ? chunk : mdxSafeOutsideFence(chunk)))
      .join(""),
  );

// Every generated Vocs page path under src/pages/ and its Markdown content.
// Hand-authored guides live as *.mdx files under src/pages/ and are preserved untouched.
export const siteFiles = (): ReadonlyMap<string, string> => {
  const files = new Map<string, string>();

  for (const route of routes)
    files.set(
      `reference/${route.id}.md`,
      mdxSafe(readFileSync(join(generatedRoot, `reference/${route.id}.md`), "utf8")),
    );

  if (!existsSync(join(pagesRoot, "index.mdx"))) {
    const pages = pagesOf();
    const groups = [...new Set(pages.map((page) => sectionTitle(page.section)))];
    const sections = groups.flatMap((group) => [
      `## ${group}`,
      "",
      ...pages
        .filter((page) => sectionTitle(page.section) === group)
        .map((page) => `- [${page.title}](${pageLink(page)})`),
      "",
    ]);

    files.set(
      "index.md",
      [
        "# Flow State",
        "",
        ...sections,
        "## API reference",
        "",
        "- [Overview](/reference)",
        ...conceptRoutes.map((route) => `- [${route.title}](/reference/${route.id})`),
        "",
      ].join("\n"),
    );
  }

  return files;
};

const removeGeneratedMarkdown = (dir: string) => {
  if (!existsSync(dir)) return;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);

    if (entry.isDirectory()) {
      removeGeneratedMarkdown(full);

      if (readdirSync(full).length === 0) rmSync(full, { recursive: true, force: true });
    } else if (entry.name.endsWith(".md")) {
      rmSync(full, { force: true });
    }
  }
};

export const writeSite = () => {
  removeGeneratedMarkdown(pagesRoot);

  for (const [path, text] of siteFiles()) {
    mkdirSync(dirname(join(pagesRoot, path)), { recursive: true });
    writeFileSync(join(pagesRoot, path), text);
  }

  return pagesRoot;
};

if (import.meta.main) {
  const count = siteFiles().size;
  const out = writeSite();

  console.log(`docs: wrote ${count} Vocs pages to ${out}`);
}

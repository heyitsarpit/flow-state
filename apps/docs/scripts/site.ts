// Writes Vocs Markdown pages under src/pages/ from the example pages, the generated API reference
// and the error catalog. Hand-written frame files (_root.css, _slots.tsx, *.mdx) are preserved.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { docsRoot, type Page, pagesOf, sectionTitle } from "./pages.ts";
import { generatedRoot } from "./generate.ts";
import { routes } from "./reference.ts";

export const pagesRoot = join(docsRoot, "src", "pages");

const pagePath = (page: Page) => `${page.section}/${page.slug}.md`;

const pageLink = (page: Page) => `/${page.section}/${page.slug}`;

const pageMarkdown = (page: Page) => {
  const lang = page.file.endsWith(".tsx") ? "tsx" : "ts";

  return (
    [
      `# ${page.title}`,
      "",
      ...page.blocks.flatMap((block) =>
        block.kind === "prose"
          ? [`*Prose: ${block.text}*`, ""]
          : [`## ${block.name}`, "", `\`\`\`${lang}`, block.code, "```", ""],
      ),
    ]
      .join("\n")
      .trimEnd() + "\n"
  );
};

// Escapes MDX-significant characters (`{`, `}`, `<`) in prose while leaving fenced code blocks and
// inline code spans untouched, so plain generated Markdown compiles cleanly under Vocs's MDX parser.
const mdxSafe = (markdown: string): string => {
  const out: Array<string> = [];
  let inFence = false;

  for (const line of markdown.split("\n")) {
    if (/^\s*```/u.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }

    if (inFence) {
      out.push(line);
      continue;
    }

    const parts = line.split(/(`[^`]*`)/gu);
    out.push(
      parts
        .map((part, i) =>
          i % 2 === 1
            ? part
            : part.replaceAll("{", "\\{").replaceAll("}", "\\}").replaceAll("<", "\\<"),
        )
        .join(""),
    );
  }

  return out.join("\n");
};

// Every Vocs page path under src/pages/ and its Markdown content.
export const siteFiles = (): ReadonlyMap<string, string> => {
  const pages = pagesOf();
  const files = new Map<string, string>();

  for (const page of pages) files.set(pagePath(page), pageMarkdown(page));

  for (const route of routes)
    files.set(
      `reference/${route.id}.md`,
      mdxSafe(readFileSync(join(generatedRoot, `reference/${route.id}.md`), "utf8")),
    );

  files.set("errors.md", mdxSafe(readFileSync(join(generatedRoot, "errors.md"), "utf8")));

  if (!existsSync(join(pagesRoot, "index.mdx"))) {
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
        ...routes.map((route) => `- [${route.title}](/reference/${route.id})`),
        "",
        "## Errors",
        "",
        "- [Error codes](/errors)",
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

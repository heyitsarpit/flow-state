// Renders the docs to static HTML under dist/: the example pages as written, the generated reference
// and the error catalog. The frame is plain on purpose: looks come later.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { code, html } from "./markdown.ts";
import { docsRoot, type Page, pagesOf, sectionTitle } from "./pages.ts";
import { generatedRoot } from "./generate.ts";
import { routes } from "./reference.ts";

const STYLE = `
body { font: 16px/1.6 system-ui, sans-serif; margin: 0; display: flex; color: #1b1b1b; }
nav { width: 17rem; padding: 1.5rem; border-right: 1px solid #ddd; min-height: 100vh; box-sizing: border-box; }
nav h2 { font-size: .8rem; text-transform: uppercase; letter-spacing: .05em; margin: 1.2rem 0 .3rem; color: #666; }
nav a { display: block; text-decoration: none; color: #0b57d0; }
main { padding: 1.5rem 2.5rem; max-width: 50rem; }
pre { background: #f5f5f5; padding: 1rem; overflow-x: auto; }
.prose-tbd { color: #888; font-style: italic; }
h3.example { font-size: .9rem; color: #555; margin: 1.5rem 0 .3rem; }
@media (max-width: 700px) { body { display: block; } nav { width: auto; min-height: 0; border-right: 0; } }
`;

const escaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

type Entry = { readonly href: string; readonly title: string; readonly group: string };

const pageHref = (page: Page) => `${page.section}/${page.slug}.html`;

const entriesOf = (pages: ReadonlyArray<Page>): ReadonlyArray<Entry> => [
  ...pages.map((page) => ({
    href: pageHref(page),
    title: page.title,
    group: sectionTitle(page.section),
  })),
  ...routes.map((route) => ({
    href: `reference/${route.id}.html`,
    title: route.title,
    group: "API reference",
  })),
  { href: "errors.html", title: "Error codes", group: "Errors" },
];

const frame = (entries: ReadonlyArray<Entry>, at: string, title: string, body: string) => {
  const up = "../".repeat(at.split("/").length - 1);
  const groups = [...new Set(entries.map((entry) => entry.group))];
  const nav = groups
    .map(
      (group) =>
        `<h2>${escaped(group)}</h2>${entries
          .filter((entry) => entry.group === group)
          .map((entry) => `<a href="${up}${entry.href}">${escaped(entry.title)}</a>`)
          .join("")}`,
    )
    .join("");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escaped(title)} - Flow State</title><style>${STYLE}</style></head><body><nav><a href="${up}index.html"><strong>Flow State</strong></a>${nav}</nav><main>${body}</main></body></html>`;
};

const pageBody = (page: Page) =>
  [
    `<h1>${escaped(page.title)}</h1>`,
    ...page.blocks.map((block) =>
      block.kind === "prose"
        ? `<p class="prose-tbd">${escaped(`Prose: ${block.text}`)}</p>`
        : `<h3 class="example">${escaped(block.name)}</h3>${code(block.code)}`,
    ),
  ].join("\n");

// Every output file's path under dist/ and its content.
export const siteFiles = (): ReadonlyMap<string, string> => {
  const pages = pagesOf();
  const entries = entriesOf(pages);
  const files = new Map<string, string>();
  const put = (at: string, title: string, body: string) =>
    files.set(at, frame(entries, at, title, body));

  for (const page of pages) put(pageHref(page), page.title, pageBody(page));

  for (const route of routes)
    put(
      `reference/${route.id}.html`,
      route.title,
      html(readFileSync(join(generatedRoot, `reference/${route.id}.md`), "utf8")),
    );

  put("errors.html", "Error codes", html(readFileSync(join(generatedRoot, "errors.md"), "utf8")));
  put(
    "index.html",
    "Flow State",
    `<h1>Flow State</h1>${entries.map((entry) => `<p><a href="${entry.href}">${escaped(entry.group)}: ${escaped(entry.title)}</a></p>`).join("")}`,
  );

  return files;
};

export const writeSite = () => {
  const out = join(docsRoot, "dist");
  rmSync(out, { recursive: true, force: true });

  for (const [path, text] of siteFiles()) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), text);
  }

  return out;
};

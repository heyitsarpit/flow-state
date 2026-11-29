// The example pages: one `.ts` or `.tsx` file per page under examples/, in numbered folders. A page
// is its title (the first line, a comment), `// Prose: ...` placeholders, its imports, and
// `// Example: <name>` blocks. The site shows the file as written; the gates run the same file.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const docsRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const repoRoot = resolve(docsRoot, "..", "..");
export const examplesRoot = join(docsRoot, "examples");

export type Block =
  | { readonly kind: "prose"; readonly text: string }
  | { readonly kind: "code"; readonly name: string; readonly code: string };

export type Page = {
  readonly file: string;
  readonly section: string;
  readonly slug: string;
  readonly title: string;
  readonly blocks: ReadonlyArray<Block>;
};

const PROSE = /^\/\/ Prose: (.*)$/u;
const EXAMPLE = /^\/\/ Example: (.*)$/u;

const words = (folder: string) =>
  folder
    .replace(/^\d+-/u, "")
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

// A page's blocks: the lines between markers, trimmed. Imports before the first example are one
// unnamed code block; each example runs to the next marker.
export const parsePage = (file: string, text: string): Page => {
  const lines = text.split("\n");
  const title = /^\/\/ (.+)$/u.exec(lines[0] ?? "")?.[1];

  if (title === undefined) throw new Error(`${file}: the first line must be a title comment`);

  const blocks: Array<Block> = [];
  let name = "Imports";
  let code: Array<string> = [];

  const flush = () => {
    const body = code.join("\n").trim();

    if (body !== "") blocks.push({ kind: "code", name, code: body });
    code = [];
  };

  for (const line of lines.slice(1)) {
    const prose = PROSE.exec(line);
    const example = EXAMPLE.exec(line);

    if (prose !== null) {
      flush();
      blocks.push({ kind: "prose", text: prose[1] ?? "" });
      name = "Imports";
    } else if (example !== null) {
      flush();
      name = example[1] ?? "";
    } else code.push(line);
  }

  flush();

  const parts = file.split("/");
  const slug = (parts.at(-1) ?? file).replace(/\.tsx?$/u, "");

  return { file, section: parts.at(-2) ?? "", slug, title, blocks };
};

// Every page under examples/, in folder then file order.
export const pagesOf = (root: string = examplesRoot): ReadonlyArray<Page> =>
  readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .flatMap((folder) =>
      readdirSync(join(root, folder))
        .filter((file) => /\.tsx?$/u.test(file))
        .sort()
        .map((file) =>
          parsePage(`${folder}/${file}`, readFileSync(join(root, folder, file), "utf8")),
        ),
    );

export const sectionTitle = words;

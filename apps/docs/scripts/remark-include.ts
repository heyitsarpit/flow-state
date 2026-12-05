import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Predicate } from "effect";

export type MdastNode = {
  type?: string;
  lang?: string | null;
  value?: string;
  meta?: string | null;
  url?: string;
  data?: { hName?: string; hProperties?: Record<string, unknown> };
  children?: Array<MdastNode>;
};

const INCLUDE_LINE_RE = /^([ \t]*)\/\/\s*\[!include\s+([^\]]+?)\s*\]\s*$/u;
const ANY_INCLUDE_RE = /\[!include\b/u;
const REGION_START_RE = /^\s*\/\/\s*\[!region\s+(\S+)\s*\]\s*$/u;
const REGION_END_RE = /^\s*\/\/\s*\[!endregion\s+(\S+)\s*\]\s*$/u;
const INTERNAL_COMMENT_RE = /^\s*\/\/\s*(?:FLOW_STATE_ALLOW_[A-Z0-9_]+:|Prose:\s*TBD|Codes:\s*)/u;
const FILE_AND_REGION_RE = /^(.+?\.[cm]?[jt]sx?):([A-Za-z0-9_.:-]+)$/u;

const isHiddenMarkerLine = (line: string) =>
  REGION_START_RE.test(line) || REGION_END_RE.test(line) || INTERNAL_COMMENT_RE.test(line);

const isInsideDir = (target: string, root: string) => {
  const rel = path.relative(root, target);

  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

// The folders under the docs root an include may read, by the prefix a spec names them with.
const INCLUDE_ROOTS = ["examples", "src", "generated"] as const;

const rootsText = INCLUDE_ROOTS.map((root) => `${root}/`)
  .join(", ")
  .replace(/, ([^,]+)$/u, " or $1");

const resolveIncludeTarget = (
  fileRef: string,
  fromFile: string,
  docsRoot: string,
  examplesRoot: string,
  srcRoot: string,
  repoRoot: string,
) => {
  if (INCLUDE_ROOTS.some((root) => root !== "src" && fileRef.startsWith(`${root}/`))) {
    return path.resolve(docsRoot, fileRef);
  }
  if (fileRef.startsWith("apps/docs/examples/")) return path.resolve(repoRoot, fileRef);
  if (fileRef.startsWith("~/")) return path.resolve(srcRoot, fileRef.slice(2));
  if (fileRef.startsWith("./") || fileRef.startsWith("../")) {
    return path.resolve(path.dirname(fromFile), fileRef);
  }

  return path.resolve(examplesRoot, fileRef);
};

const resolvePathFromSpec = (fileRef: string, fromFile: string, docsRoot: string) => {
  const examplesRoot = path.resolve(docsRoot, "examples");
  const srcRoot = path.resolve(docsRoot, "src");
  const repoRoot = path.resolve(docsRoot, "..", "..");
  const resolved = resolveIncludeTarget(
    fileRef,
    fromFile,
    docsRoot,
    examplesRoot,
    srcRoot,
    repoRoot,
  );

  if (!INCLUDE_ROOTS.some((root) => isInsideDir(resolved, path.resolve(docsRoot, root)))) {
    throw new Error(
      `[remarkExamplesInclude] Include path "${fileRef}" from "${fromFile}" resolves outside ${rootsText}: "${resolved}"`,
    );
  }

  if (!existsSync(resolved)) {
    throw new Error(
      `[remarkExamplesInclude] Missing include file "${fileRef}" (resolved to "${resolved}") referenced in "${fromFile}"`,
    );
  }

  return resolved;
};

const parseIncludeSpec = (spec: string) => {
  const regionMatch = FILE_AND_REGION_RE.exec(spec);

  return regionMatch === null
    ? { fileRef: spec, region: undefined }
    : { fileRef: regionMatch[1] ?? "", region: regionMatch[2] };
};

// A line kept in a block with the number it has in its file (1-based), so a block can say which
// lines of the file it shows.
type NumberedLine = { readonly text: string; readonly no: number };

const numbered = (lines: ReadonlyArray<string>) =>
  lines.map((text, index): NumberedLine => ({ text, no: index + 1 }));

const collectWholeFileLines = (lines: ReadonlyArray<NumberedLine>) =>
  lines.filter((line) => !isHiddenMarkerLine(line.text));

const collectNamedRegionLines = (
  lines: ReadonlyArray<NumberedLine>,
  fileRef: string,
  region: string,
  fromFile: string,
) => {
  const collected: Array<NumberedLine> = [];
  let found = false;
  let inRegion = false;

  for (const line of lines) {
    const start = REGION_START_RE.exec(line.text);
    const end = REGION_END_RE.exec(line.text);

    if (start !== null) {
      if (start[1] === region) {
        if (found) {
          throw new Error(
            `[remarkExamplesInclude] Duplicate region "${region}" in "${fileRef}" (from "${fromFile}")`,
          );
        }

        found = true;
        inRegion = true;
      }

      continue;
    }

    if (end !== null) {
      if (end[1] === region) {
        if (!inRegion) {
          throw new Error(
            `[remarkExamplesInclude] Unexpected [!endregion ${region}] in "${fileRef}" (from "${fromFile}")`,
          );
        }

        inRegion = false;
      }

      continue;
    }

    if (inRegion && !INTERNAL_COMMENT_RE.test(line.text)) collected.push(line);
  }

  if (!found) {
    throw new Error(
      `[remarkExamplesInclude] Missing region "${region}" in "${fileRef}" (from "${fromFile}")`,
    );
  }

  if (inRegion) {
    throw new Error(
      `[remarkExamplesInclude] Unclosed region "${region}" in "${fileRef}" (from "${fromFile}")`,
    );
  }

  return collected;
};

const trimAndDedent = (
  collected: ReadonlyArray<NumberedLine>,
  fileRef: string,
  region: string | undefined,
  fromFile: string,
) => {
  let startIdx = 0;

  while (startIdx < collected.length && (collected[startIdx]?.text ?? "").trim() === "") {
    startIdx += 1;
  }

  let endIdx = collected.length - 1;

  while (endIdx >= startIdx && (collected[endIdx]?.text ?? "").trim() === "") endIdx -= 1;

  const trimmed = collected.slice(startIdx, endIdx + 1);
  const nonEmpty = trimmed.filter((line) => line.text.trim().length > 0);

  if (nonEmpty.length === 0) {
    throw new Error(
      `[remarkExamplesInclude] Empty region "${region ?? "<file>"}" in "${fileRef}" (from "${fromFile}")`,
    );
  }

  // The lines of the file the block shows: from its first kept line to its last.
  const first = trimmed[0]?.no ?? 1;
  const last = trimmed.at(-1)?.no ?? first;
  const minIndent = nonEmpty.reduce((min, line) => {
    const indentLen = /^[ \t]*/u.exec(line.text)?.[0].length ?? 0;

    return Math.min(min, indentLen);
  }, Number.POSITIVE_INFINITY);

  const dedent = (line: NumberedLine) =>
    !Number.isFinite(minIndent) || minIndent === 0
      ? line.text
      : line.text.trim().length === 0
        ? ""
        : line.text.slice(minIndent);

  return { lines: trimmed.map(dedent), first, last };
};

const extractRegion = (
  source: string,
  fileRef: string,
  region: string | undefined,
  fromFile: string,
) => {
  const lines = numbered(source.replaceAll("\r\n", "\n").split("\n"));
  const collected =
    region === undefined
      ? collectWholeFileLines(lines)
      : collectNamedRegionLines(lines, fileRef, region, fromFile);

  return trimAndDedent(collected, fileRef, region, fromFile);
};

/**
 * Every named region of a source file, dedented, in file order. A region nested in another is
 * listed too; the marker lines themselves never appear in a region's lines.
 *
 * Use it to publish a file's regions as data. It throws on a duplicate or unclosed region, like
 * an include of that region does.
 */
export const regionsOf = (
  source: string,
  fileRef: string,
): Record<string, ReadonlyArray<string>> => {
  const names = source
    .replaceAll("\r\n", "\n")
    .split("\n")
    .flatMap((line) => REGION_START_RE.exec(line)?.[1] ?? []);

  return Object.fromEntries(
    names.map((name) => [name, extractRegion(source, fileRef, name, fileRef).lines] as const),
  );
};

// A file as a block's title names it: relative to examples/, and Bank parts under bank/.
const displayName = (fileRef: string) =>
  fileRef
    .replace(/^apps\/docs\//u, "")
    .replace(/^examples\//u, "")
    .replace(/^bank\/parts\//u, "bank/");

/** The lines of one file a block includes: its repo path, and the first and last file line. */
export type IncludedSource = {
  readonly file: string;
  readonly repoPath: string;
  readonly first: number;
  readonly last: number;
};

const expandIncludeLine = (line: string, fromFile: string, docsRoot: string) => {
  const match = INCLUDE_LINE_RE.exec(line);

  if (match === null) return { lines: [line], source: undefined };

  const indent = match[1] ?? "";
  const spec = (match[2] ?? "").trim();
  const { fileRef, region } = parseIncludeSpec(spec);

  if (fileRef === "") {
    throw new Error(`[remarkExamplesInclude] Invalid include directive "${line}" in "${fromFile}"`);
  }

  const resolved = resolvePathFromSpec(fileRef, fromFile, docsRoot);
  const extracted = extractRegion(readFileSync(resolved, "utf8"), fileRef, region, fromFile);
  const source: IncludedSource = {
    file: displayName(fileRef),
    repoPath: path
      .relative(path.resolve(docsRoot, "..", ".."), resolved)
      .split(path.sep)
      .join("/"),
    first: extracted.first,
    last: extracted.last,
  };

  return {
    lines: extracted.lines.map((text) => (text.trim().length === 0 ? "" : `${indent}${text}`)),
    source,
  };
};

/**
 * Expands every `// [!include file:region]` line of a block, and says which lines of which files
 * the block now shows, in order.
 *
 * Use it when a block needs a link to its source. Details: `first` and `last` are the file's own
 * line numbers of the region's first and last kept line, not numbers inside the block. It throws
 * on a missing file or region, like `expandCodeIncludes`.
 */
export const expandWithSources = (code: string, fromFile: string, docsRoot: string) => {
  if (!code.includes("[!include")) return { code, sources: [] as ReadonlyArray<IncludedSource> };

  const out: Array<string> = [];
  const sources: Array<IncludedSource> = [];

  for (const line of code.split("\n")) {
    const expanded = expandIncludeLine(line, fromFile, docsRoot);

    out.push(...expanded.lines);
    if (expanded.source !== undefined) sources.push(expanded.source);
  }

  const expanded = out.join("\n");

  if (ANY_INCLUDE_RE.test(expanded)) {
    throw new Error(
      `[remarkExamplesInclude] Unresolved [!include] marker remains in "${fromFile}"`,
    );
  }

  return { code: expanded, sources };
};

export const expandCodeIncludes = (code: string, fromFile: string, docsRoot: string) =>
  expandWithSources(code, fromFile, docsRoot).code;

const EXISTING_TITLE_RE = /\[[^\]]+\]/u;
const INCLUDE_SPEC_RE = /\[!include\s+([^\]]+?)\s*\]/gu;

const includedFiles = (code: string) => {
  const files: Array<string> = [];

  for (const match of code.matchAll(INCLUDE_SPEC_RE)) {
    const file = displayName(parseIncludeSpec((match[1] ?? "").trim()).fileRef);

    if (!files.includes(file)) files.push(file);
  }

  return files;
};

const REPO_URL = "https://github.com/heyitsarpit/flow-state";
const GITHUB_SCHEME = "github:";

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

let cachedRef: string | undefined;

/**
 * The git ref the site's source links point at, read once per build.
 *
 * Use it for every link to the repository. Details: a clean tree on a build links the commit
 * (`git rev-parse HEAD`), so a link keeps its lines; a dirty tree, the dev server, or a checkout
 * without git history links the current branch name, which is what a reader of the working copy
 * expects. Gotchas: the answer is cached for the process, so a commit made while the dev server
 * runs shows after a restart.
 */
export const sourceRef = (docsRoot: string) => {
  if (cachedRef !== undefined) return cachedRef;

  try {
    const sha = git(docsRoot, "rev-parse", "HEAD");
    const branch = git(docsRoot, "rev-parse", "--abbrev-ref", "HEAD");
    const dirty = git(docsRoot, "status", "--porcelain", "--untracked-files=no") !== "";
    const developing = process.env["NODE_ENV"] !== "production";

    cachedRef = dirty || developing ? (branch === "HEAD" ? sha : branch) : sha;
  } catch {
    cachedRef = "main";
  }

  return cachedRef;
};

const lineRange = (source: IncludedSource) =>
  source.first === source.last ? `L${source.first}` : `L${source.first}–L${source.last}`;

const anchorRange = (source: IncludedSource) =>
  source.first === source.last ? `L${source.first}` : `L${source.first}-L${source.last}`;

const blobUrl = (ref: string, repoPath: string) => `${REPO_URL}/blob/${ref}/${repoPath}`;

/**
 * The paragraph that links a block's title bar to its source on GitHub: one link per included
 * file region, `<file> · L<a>–L<b> ↗`, to that range of the file at `ref`.
 *
 * Use it for every block built from includes. Details: the page's CSS lays the paragraph over the
 * block's title bar (`.fs-source`).
 */
export const sourceLinks = (sources: ReadonlyArray<IncludedSource>, ref: string): MdastNode => ({
  type: "paragraph",
  data: { hName: "p", hProperties: { className: ["fs-source"] } },
  children: sources.flatMap((source, index): Array<MdastNode> => [
    ...(index === 0 ? [] : [{ type: "text", value: "  " }]),
    {
      type: "link",
      url: `${blobUrl(ref, source.repoPath)}#${anchorRange(source)}`,
      children: [{ type: "text", value: `${source.file} · ${lineRange(source)} ↗` }],
    },
  ]),
});

const visitCodeNodes = (
  node: MdastNode,
  onCode: (codeNode: MdastNode) => ReadonlyArray<MdastNode>,
) => {
  if (node.children === undefined) return;

  node.children = node.children.flatMap((child) => {
    if (child.type === "code") return [...onCode(child)];

    visitCodeNodes(child, onCode);

    return [child];
  });
};

// A link `[text](github:<repo path>)` in prose is a link to that path on GitHub at the site's ref.
const resolveGithubLinks = (node: MdastNode, ref: string) => {
  if (node.type === "link" && node.url?.startsWith(GITHUB_SCHEME) === true) {
    node.url = `${REPO_URL}/blob/${ref}/${node.url.slice(GITHUB_SCHEME.length)}`;
  }

  for (const child of node.children ?? []) resolveGithubLinks(child, ref);
};

const usesBank = (node: MdastNode, bankBlocks: ReadonlySet<MdastNode>): boolean => {
  if (bankBlocks.has(node)) return true;

  return (node.children ?? []).some((child) => usesBank(child, bankBlocks));
};

// The page opts out of the Bank line with `bankNames: false` in its frontmatter.
const FRONTMATTER_OPT_OUT_RE = /^bankNames:\s*false\s*$/mu;

const optsOutOfBankLine = (tree: MdastNode) =>
  (tree.children ?? []).some(
    (child) => child.type === "yaml" && FRONTMATTER_OPT_OUT_RE.test(child.value ?? ""),
  );

/**
 * Expands a page's `[!include]` blocks, titles each with the files it shows, and links each to its
 * source on GitHub.
 *
 * Use it as a remark plugin on the docs pages. Details: a block with includes gets a `[title]`
 * from its files and a `.fs-source` paragraph before it with one `<file> · L<a>–L<b> ↗` link per
 * region, to `blob/<ref>/<repo path>#L<a>-L<b>` (`ref` from `sourceRef`; an option overrides it).
 * `[text](github:<repo path>)` in prose links a path on GitHub at the same ref. A page that shows
 * Bank blocks gets one line saying where the Bank's names live, unless its frontmatter says
 * `bankNames: false`.
 */
export const makeRemarkExamplesInclude =
  (docsRoot: string, options: { readonly ref?: string } = {}) =>
  () =>
  (tree: MdastNode, vfile: { readonly path?: string }) => {
    const fromFile = vfile.path ?? docsRoot;
    const ref = options.ref ?? sourceRef(docsRoot);
    const bankBlocks = new Set<MdastNode>();

    visitCodeNodes(tree, (codeNode) => {
      if (!Predicate.isString(codeNode.value)) return [codeNode];

      const files = includedFiles(codeNode.value);
      const expanded = expandWithSources(codeNode.value, fromFile, docsRoot);

      codeNode.value = expanded.code;

      if (files.length === 0 || codeNode.lang === "mermaid") return [codeNode];

      const meta = codeNode.meta ?? "";

      if (!EXISTING_TITLE_RE.test(meta)) codeNode.meta = `${meta} [${files.join(", ")}]`.trim();

      if (expanded.sources.length === 0) return [codeNode];

      const links = sourceLinks(expanded.sources, ref);

      // The Bank line goes before the links, so it sits above the block's title bar.
      if (files.some((file) => file.startsWith("bank/"))) {
        bankBlocks.add(codeNode);
        bankBlocks.add(links);
      }

      return [links, codeNode];
    });

    resolveGithubLinks(tree, ref);

    if (fromFile.endsWith("/bank.mdx") || tree.children === undefined) return;
    if (optsOutOfBankLine(tree)) return;

    const first = tree.children.findIndex((child) => usesBank(child, bankBlocks));

    if (first === -1) return;

    tree.children.splice(first, 0, {
      type: "paragraph",
      children: [
        { type: "text", value: "Bank names in these blocks (" },
        { type: "inlineCode", value: "Deposit" },
        { type: "text", value: ", " },
        { type: "inlineCode", value: "O.deposit" },
        { type: "text", value: ", " },
        { type: "inlineCode", value: "BankApi" },
        { type: "text", value: ") are defined in the " },
        {
          type: "link",
          url: "/bank",
          children: [{ type: "text", value: "Bank example" }],
        } as MdastNode,
        { type: "text", value: "; each block's title is its file." },
      ],
    });
  };

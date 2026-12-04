import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Predicate } from "effect";

export type MdastNode = {
  type?: string;
  lang?: string | null;
  value?: string;
  meta?: string | null;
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

const collectWholeFileLines = (lines: ReadonlyArray<string>) =>
  lines.filter((line) => !isHiddenMarkerLine(line));

const collectNamedRegionLines = (
  lines: ReadonlyArray<string>,
  fileRef: string,
  region: string,
  fromFile: string,
) => {
  const collected: Array<string> = [];
  let found = false;
  let inRegion = false;

  for (const line of lines) {
    const start = REGION_START_RE.exec(line);
    const end = REGION_END_RE.exec(line);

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

    if (inRegion && !INTERNAL_COMMENT_RE.test(line)) collected.push(line);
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
  collected: ReadonlyArray<string>,
  fileRef: string,
  region: string | undefined,
  fromFile: string,
) => {
  let startIdx = 0;

  while (startIdx < collected.length && (collected[startIdx] ?? "").trim() === "") startIdx += 1;

  let endIdx = collected.length - 1;

  while (endIdx >= startIdx && (collected[endIdx] ?? "").trim() === "") endIdx -= 1;

  const trimmed = collected.slice(startIdx, endIdx + 1);
  const nonEmpty = trimmed.filter((line) => line.trim().length > 0);

  if (nonEmpty.length === 0) {
    throw new Error(
      `[remarkExamplesInclude] Empty region "${region ?? "<file>"}" in "${fileRef}" (from "${fromFile}")`,
    );
  }

  const minIndent = nonEmpty.reduce((min, line) => {
    const indentLen = /^[ \t]*/u.exec(line)?.[0].length ?? 0;

    return Math.min(min, indentLen);
  }, Number.POSITIVE_INFINITY);

  if (!Number.isFinite(minIndent) || minIndent === 0) return trimmed;

  return trimmed.map((line) => (line.trim().length === 0 ? "" : line.slice(minIndent)));
};

const extractRegionLines = (
  source: string,
  fileRef: string,
  region: string | undefined,
  fromFile: string,
) => {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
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
    names.map((name) => [name, extractRegionLines(source, fileRef, name, fileRef)] as const),
  );
};

const expandIncludeLine = (line: string, fromFile: string, docsRoot: string) => {
  const match = INCLUDE_LINE_RE.exec(line);

  if (match === null) return [line];

  const indent = match[1] ?? "";
  const spec = (match[2] ?? "").trim();
  const { fileRef, region } = parseIncludeSpec(spec);

  if (fileRef === "") {
    throw new Error(`[remarkExamplesInclude] Invalid include directive "${line}" in "${fromFile}"`);
  }

  const resolved = resolvePathFromSpec(fileRef, fromFile, docsRoot);
  const source = readFileSync(resolved, "utf8");
  const lines = extractRegionLines(source, fileRef, region, fromFile);

  return lines.map((extracted) => (extracted.trim().length === 0 ? "" : `${indent}${extracted}`));
};

export const expandCodeIncludes = (code: string, fromFile: string, docsRoot: string) => {
  if (!code.includes("[!include")) return code;

  const out: Array<string> = [];

  for (const line of code.split("\n")) {
    out.push(...expandIncludeLine(line, fromFile, docsRoot));
  }

  const expanded = out.join("\n");

  if (ANY_INCLUDE_RE.test(expanded)) {
    throw new Error(
      `[remarkExamplesInclude] Unresolved [!include] marker remains in "${fromFile}"`,
    );
  }

  return expanded;
};

const EXISTING_TITLE_RE = /\[[^\]]+\]/u;
const INCLUDE_SPEC_RE = /\[!include\s+([^\]]+?)\s*\]/gu;

const includedFiles = (code: string) => {
  const files: Array<string> = [];

  for (const match of code.matchAll(INCLUDE_SPEC_RE)) {
    const { fileRef } = parseIncludeSpec((match[1] ?? "").trim());
    const file = fileRef
      .replace(/^apps\/docs\//u, "")
      .replace(/^examples\//u, "")
      .replace(/^bank\/parts\//u, "bank/");

    if (!files.includes(file)) files.push(file);
  }

  return files;
};

const visitCodeNodes = (node: MdastNode, onCode: (codeNode: MdastNode) => void) => {
  if (node.type === "code") {
    onCode(node);

    return;
  }

  for (const child of node.children ?? []) visitCodeNodes(child, onCode);
};

const usesBank = (node: MdastNode, bankBlocks: ReadonlySet<MdastNode>): boolean => {
  if (bankBlocks.has(node)) return true;

  return (node.children ?? []).some((child) => usesBank(child, bankBlocks));
};

export const makeRemarkExamplesInclude =
  (docsRoot: string) => () => (tree: MdastNode, vfile: { readonly path?: string }) => {
    const fromFile = vfile.path ?? docsRoot;
    const bankBlocks = new Set<MdastNode>();

    visitCodeNodes(tree, (codeNode) => {
      if (!Predicate.isString(codeNode.value)) return;

      const files = includedFiles(codeNode.value);

      codeNode.value = expandCodeIncludes(codeNode.value, fromFile, docsRoot);

      if (files.length === 0 || codeNode.lang === "mermaid") return;

      if (files.some((file) => file.startsWith("bank/"))) bankBlocks.add(codeNode);

      const meta = codeNode.meta ?? "";

      if (!EXISTING_TITLE_RE.test(meta)) codeNode.meta = `${meta} [${files.join(", ")}]`.trim();
    });

    if (fromFile.endsWith("/bank.mdx") || tree.children === undefined) return;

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

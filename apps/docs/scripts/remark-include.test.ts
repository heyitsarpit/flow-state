import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { expandCodeIncludes, makeRemarkExamplesInclude, regionsOf } from "./remark-include.ts";

const roots: Array<string> = [];

const makeTempDocs = (files: Record<string, string>) => {
  const root = mkdtempSync(path.join(tmpdir(), "flow-remark-include-"));
  roots.push(root);
  mkdirSync(path.join(root, "examples"), { recursive: true });
  mkdirSync(path.join(root, "src", "pages"), { recursive: true });

  for (const [rel, body] of Object.entries(files)) {
    const target = path.join(root, rel);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, body, "utf8");
  }

  return root;
};

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("remarkExamplesInclude", () => {
  it("expands whole files, dedents named regions, strips nested markers, and keeps [!code hl]", () => {
    const docsRoot = makeTempDocs({
      "examples/sample.ts": [
        "// [!region outer]",
        "const wrapper = {",
        "  // [!region inner]",
        "  status: 'ok', // [!code hl]",
        "  // [!endregion inner]",
        "};",
        "// [!endregion outer]",
        "",
      ].join("\n"),
    });

    const fromPage = path.join(docsRoot, "src", "pages", "guide.mdx");

    expect(expandCodeIncludes("// [!include examples/sample.ts]", fromPage, docsRoot)).toBe(
      ["const wrapper = {", "  status: 'ok', // [!code hl]", "};"].join("\n"),
    );

    expect(
      expandCodeIncludes(
        ["const before = true; // [!code hl]", "// [!include examples/sample.ts:inner]"].join("\n"),
        fromPage,
        docsRoot,
      ),
    ).toBe(["const before = true; // [!code hl]", "status: 'ok', // [!code hl]"].join("\n"));

    const remark = makeRemarkExamplesInclude(docsRoot)();
    const tree = {
      type: "root",
      children: [{ type: "code", value: "// [!include examples/sample.ts:outer]" }],
    };

    remark(tree, { path: fromPage });

    expect(tree.children[0]?.value).toBe(
      ["const wrapper = {", "  status: 'ok', // [!code hl]", "};"].join("\n"),
    );
  });

  it("fails loudly on missing files, missing/unclosed/duplicate regions, and path escape", () => {
    const docsRoot = makeTempDocs({
      "examples/broken.ts": [
        "// [!region open]",
        "const a = 1;",
        "// [!region dup]",
        "const b = 2;",
        "// [!endregion dup]",
        "// [!region dup]",
        "const c = 3;",
        "// [!endregion dup]",
      ].join("\n"),
    });
    const fromPage = path.join(docsRoot, "src", "pages", "guide.mdx");

    expect(() => expandCodeIncludes("// [!include examples/nope.ts]", fromPage, docsRoot)).toThrow(
      /Missing include file/u,
    );

    expect(() =>
      expandCodeIncludes("// [!include examples/broken.ts:missing]", fromPage, docsRoot),
    ).toThrow(/Missing region "missing"/u);

    expect(() =>
      expandCodeIncludes("// [!include examples/broken.ts:open]", fromPage, docsRoot),
    ).toThrow(/Unclosed region "open"/u);

    expect(() =>
      expandCodeIncludes("// [!include examples/broken.ts:dup]", fromPage, docsRoot),
    ).toThrow(/Duplicate region "dup"/u);

    expect(() =>
      expandCodeIncludes("// [!include ../../package.json]", fromPage, docsRoot),
    ).toThrow(/resolves outside examples\/, src\/ or generated\//u);
  });

  it("lists every named region of a file, nested ones too, without marker lines", () => {
    const source = [
      "// [!region outer]",
      "const wrapper = {",
      "  // [!region inner]",
      "  status: 'ok',",
      "  // [!endregion inner]",
      "};",
      "// [!endregion outer]",
    ].join("\n");

    expect(regionsOf(source, "sample.ts")).toEqual({
      outer: ["const wrapper = {", "  status: 'ok',", "};"],
      inner: ["status: 'ok',"],
    });
    expect(regionsOf("const none = 1;", "sample.ts")).toEqual({});
  });
});

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified, type Plugin } from "unified";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { expandCodeIncludes, makeRemarkExamplesInclude, regionsOf } from "./remark-include.ts";

const roots: Array<string> = [];

// A temporary repository with its docs app at apps/docs, as in the real one: a link's repo path
// is the file's path from the repository root.
const makeTempDocs = (files: Record<string, string>) => {
  const repo = mkdtempSync(path.join(tmpdir(), "flow-remark-include-"));
  roots.push(repo);
  const root = path.join(repo, "apps", "docs");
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

    expect(tree.children[1]?.value).toBe(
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

  describe("links to the source on GitHub", () => {
    const REPO = "https://github.com/heyitsarpit/flow-state/blob";
    const sample = [
      "// [!region outer]",
      "const wrapper = {",
      "  // [!region inner]",
      "  status: 'ok',",
      "  // [!endregion inner]",
      "};",
      "// [!endregion outer]",
      "",
      "// [!region later]",
      "",
      "export const later = 1;",
      "// [!endregion later]",
    ].join("\n");

    const render = async (docsRoot: string, markdown: string, ref = "abc123") => {
      const fromPage = path.join(docsRoot, "src", "pages", "guide.mdx");
      const file = { path: fromPage, value: markdown };

      return String(
        await unified()
          .use(remarkParse)
          .use(makeRemarkExamplesInclude(docsRoot, { ref }) as unknown as Plugin)
          .use(remarkRehype)
          .use(rehypeStringify)
          .process(file),
      );
    };

    it("puts a link with the region's real lines before each included block", async () => {
      const docsRoot = makeTempDocs({ "examples/sample.ts": sample });

      const html = await render(
        docsRoot,
        "```ts\n// [!include examples/sample.ts:outer]\n```\n\n```ts\n// [!include examples/sample.ts:inner]\n```",
      );

      expect(html).toContain(
        `<p class="fs-source"><a href="${REPO}/abc123/apps/docs/examples/sample.ts#L2-L6">sample.ts · L2–L6 ↗</a></p>`,
      );
      expect(html).toContain(
        `<a href="${REPO}/abc123/apps/docs/examples/sample.ts#L4">sample.ts · L4 ↗</a>`,
      );
    });

    it("skips the blank lines around a region, and counts a whole file's lines", async () => {
      const docsRoot = makeTempDocs({ "examples/sample.ts": sample });

      expect(
        await render(docsRoot, "```ts\n// [!include examples/sample.ts:later]\n```"),
      ).toContain("#L11");
      expect(await render(docsRoot, "```ts\n// [!include examples/sample.ts]\n```")).toContain(
        "sample.ts#L2-L11",
      );
    });

    it("links every region of a block that includes two, and links the ref it is given", async () => {
      const docsRoot = makeTempDocs({ "examples/sample.ts": sample });

      const html = await render(
        docsRoot,
        "```ts\n// [!include examples/sample.ts:inner]\n// [!include examples/sample.ts:later]\n```",
        "flow-rewrite",
      );

      expect(html).toContain(`${REPO}/flow-rewrite/apps/docs/examples/sample.ts#L4`);
      expect(html).toContain(`${REPO}/flow-rewrite/apps/docs/examples/sample.ts#L11`);
    });

    it("leaves a block without includes unlinked", async () => {
      const docsRoot = makeTempDocs({});

      expect(await render(docsRoot, "```ts\nconst a = 1;\n```")).not.toContain("fs-source");
    });

    it("resolves a github: link in prose to the same ref", async () => {
      const docsRoot = makeTempDocs({});

      expect(
        await render(docsRoot, "[proof](github:apps/docs/examples/guides/rules.ts)"),
      ).toContain(`<a href="${REPO}/abc123/apps/docs/examples/guides/rules.ts">proof</a>`);
    });
  });

  describe("the Bank line", () => {
    const bankFiles = {
      "examples/bank/parts/deposit.ts": "// [!region x]\nconst a = 1;\n// [!endregion x]\n",
    };
    const block = "```ts\n// [!include examples/bank/parts/deposit.ts:x]\n```";

    const run = (docsRoot: string, children: Array<Record<string, unknown>>) => {
      const tree = {
        type: "root",
        children: [...children, { type: "code", value: block.split("\n")[1] }],
      };

      makeRemarkExamplesInclude(docsRoot, { ref: "abc123" })()(tree, {
        path: path.join(docsRoot, "src", "pages", "guide.mdx"),
      });

      return tree.children;
    };

    it("goes above the first Bank block's title bar", () => {
      const docsRoot = makeTempDocs(bankFiles);
      const children = run(docsRoot, []);

      expect(children.map((child) => child.type)).toEqual(["paragraph", "paragraph", "code"]);
      expect(JSON.stringify(children[0])).toContain("Bank names in these blocks");
    });

    it("is dropped by a page whose frontmatter says bankNames: false", () => {
      const docsRoot = makeTempDocs(bankFiles);
      const children = run(docsRoot, [{ type: "yaml", value: "bankNames: false" }]);

      expect(JSON.stringify(children)).not.toContain("Bank names in these blocks");
    });
  });
});

// The freshness and completeness gates (`nub run test`): the committed generated files match
// their sources, cover every export across all six entry points without raw JSDoc leaks, and the
// freshness check itself fails on a stale, missing, or leftover file.
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { generated, generatedRoot, stale, staleIn } from "./generate.ts";
import { conceptRoutes, exportedCatalog, routes } from "./reference.ts";
import { siteFiles } from "./site.ts";

describe("the generated docs files", () => {
  const wanted = generated();

  it("emit the 15 concept-grouped reference pages and no errors.md", () => {
    const pages = [...wanted.keys()].filter((path) => path.startsWith("reference/"));

    expect(pages.sort()).toEqual(routes.map((r) => `reference/${r.id}.md`).sort());
    expect(pages.length).toBe(15);
    expect(wanted.has("errors.md")).toBe(false);
  });

  it("emit the Bank's diagrams, its CLI print, its example regions and the cards' recordings", () => {
    expect([...wanted.keys()].filter((path) => !path.startsWith("reference/")).sort()).toEqual([
      "cards/every-ending.json",
      "cards/lost-reply.json",
      "cards/schedules.json",
      "cards/writes-lanes.json",
      "cli/graph-bank.txt",
      "diagrams/bank-app.mmd",
      "diagrams/bank-deposit.mmd",
      "diagrams/bank-quickpreset.mmd",
      "regions.json",
    ]);

    for (const path of ["diagrams/bank-app.mmd", "diagrams/bank-deposit.mmd"]) {
      expect(wanted.get(path)).toContain("accDescr:");
    }

    const regions = JSON.parse(wanted.get("regions.json") ?? "{}");

    expect(regions["bank/parts/deposit.ts"]["deposit-def"][0]).toBe(
      "export const Deposit = definition({",
    );
    expect(JSON.stringify(regions)).not.toContain("[!code");
  });

  it("point every concept route guideLink to an active 25-guide path", () => {
    const legacyPrefixes = ["/concepts/", "/tooling/", "/production/ssr-and-lazy"];
    for (const route of conceptRoutes) {
      expect(route.guideLink).toBeDefined();
      for (const prefix of legacyPrefixes) {
        expect(route.guideLink!.startsWith(prefix)).toBe(false);
      }
      expect(route.title.length <= 18).toBe(true);
    }
  });

  it("document every export (values, types, classes, merged namespaces) with signatures and clean tags", () => {
    const catalog = exportedCatalog();
    const total = [...catalog.countsByEntrypoint.values()].reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(300);

    for (const [path, text] of [...wanted].filter(([file]) => file.startsWith("reference/"))) {
      expect(/^@example\b/mu.test(text)).toBe(false);
      expect(text.includes("{@link")).toBe(false);
      expect(text.includes("oxlint-")).toBe(false);
      expect(/^export type ([A-Za-z0-9_]+)(?:<[^>]*>)? = \1(?:<[^>]*>)?;/mu.test(text)).toBe(false);

      if (path !== "reference/index.md") {
        expect(text).toContain("\n## ");
        expect(text).toContain("\n---\n");
        expect(text).toContain("\n**Signature**\n\n```ts\n");
        expect(/`\d+ exports?` · `import \{ \.\.\. \} from "/u.test(text)).toBe(true);
      }
    }

    const machines = wanted.get("reference/core-machines.md") ?? "";
    expect(machines).toContain("### definition\n\n`function`");
    expect(machines).toContain("### Definition\n\n`type`");
    expect(machines).toContain("### Flow\n\n`namespace`");
    expect(machines).toContain("#### Flow.Unknown");
    expect(machines).toContain("<details>\n<summary>Full TypeScript signature</summary>");

    const operations = wanted.get("reference/core-operations.md") ?? "";
    expect(operations).toContain("### Feed\n\n`namespace`");
    expect(operations).toContain("#### Feed.Signal");

    const dom = wanted.get("reference/core-dom.md") ?? "";
    expect(dom).toContain("### ReadRow\n\n`const` · `type`");
    expect(dom).toContain("### FeedFailure\n\n`const` · `type`");

    const errors = wanted.get("reference/core-errors.md") ?? "";
    expect(errors).toContain("### Diagnostic\n\n`const` · `type`");
    expect(errors).toContain("### FlowError\n\n`class`");

    const stories = wanted.get("reference/testing-stories.md") ?? "";
    expect(stories).toContain("### Tab\n\n`function` · `type`");
    expect(stories).toContain("declare function Tab(name: string): Tab");
    expect(stories).toContain("### Step\n\n`const` · `type`");
    expect(stories).not.toContain("declare const Step: Schema.Codec<Step>");
    expect(stories).toContain("### Cut\n\n`type`");

    const server = wanted.get("reference/server.md") ?? "";
    expect(server).toContain("declare function dehydrate<R, A extends App>(\n");
  });

  it("emit clean MDX-safe site files without backslash brace leaks in inline code", () => {
    const files = siteFiles();
    const machinesSite = files.get("reference/core-machines.md") ?? "";
    expect(machinesSite).not.toContain("\\{");
    expect(machinesSite).not.toContain("\\}");
    expect(machinesSite).toContain(":::details[Full TypeScript signature]");
  });

  it("match the doc comments they come from", () => {
    expect(stale()).toEqual([]);
  });

  describe("the freshness check", () => {
    // The staleness of a copy of the committed files after `change` edits it.
    const staleAfter = (change: (copy: string) => void) => {
      const copy = mkdtempSync(join(tmpdir(), "flow-docs-fresh-"));

      try {
        cpSync(generatedRoot, copy, { recursive: true });
        change(copy);

        return staleIn(wanted, copy);
      } finally {
        rmSync(copy, { recursive: true, force: true });
      }
    };

    it("passes a copy of the committed files", () => {
      expect(staleAfter(() => undefined)).toEqual([]);
    });

    it("fails a page whose text no longer matches its source", () => {
      expect(
        staleAfter((copy) =>
          writeFileSync(join(copy, "reference/core-machines.md"), "# Machines\n\nan old page\n"),
        ),
      ).toEqual(["reference/core-machines.md"]);
    });

    it("fails a page nothing generates any more", () => {
      expect(
        staleAfter((copy) => writeFileSync(join(copy, "errors.md"), "# Error codes\n")),
      ).toEqual(["errors.md"]);
    });

    it("fails a page that was never written", () => {
      expect(staleAfter((copy) => rmSync(join(copy, "reference/index.md")))).toEqual([
        "reference/index.md",
      ]);
    });
  });
});

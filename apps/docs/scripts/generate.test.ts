// The freshness gate (`nub run test`): the committed generated files match their sources, and the
// check itself fails on a stale, a missing and a leftover file.
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { generated, generatedRoot, stale, staleIn } from "./generate.ts";

describe("the generated docs files", () => {
  it("match the doc comments and the catalog they come from", () => {
    expect(stale()).toEqual([]);
  });

  describe("the freshness check", () => {
    const wanted = generated();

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
          writeFileSync(join(copy, "reference/core.md"), "# Core\n\nan old page\n"),
        ),
      ).toEqual(["reference/core.md"]);
    });

    it("fails a page nothing generates any more", () => {
      expect(
        staleAfter((copy) => writeFileSync(join(copy, "reference/gone.md"), "# Gone\n")),
      ).toEqual(["reference/gone.md"]);
    });

    it("fails a page that was never written", () => {
      expect(staleAfter((copy) => rmSync(join(copy, "errors.md")))).toEqual(["errors.md"]);
    });
  });
});

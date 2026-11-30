// Every example page runs (`nub run test`): each file under apps/docs/examples/ is imported and its
// exports proven by prove.ts. A page whose examples type-check but fail to run fails here.
import { describe, expect, it } from "vite-plus/test";
import { examplesRoot, pagesOf } from "../scripts/pages.ts";
import { prove } from "./prove.ts";

describe("the example pages run", () => {
  const pages = pagesOf();

  it("there are pages to prove", () => {
    expect(pages.length).toBeGreaterThan(0);
  });

  for (const page of pages)
    it(`${page.file} runs everything it exports`, async () => {
      const exported = (await import(/* @vite-ignore */ `${examplesRoot}/${page.file}`)) as Record<
        string,
        unknown
      >;

      expect((await prove(page.file, exported)).length).toBeGreaterThan(0);
    });
});

import { describe, expect, it } from "vite-plus/test";
import { playedFragments } from "../fragments.ts";

// Search's `Filters`, a root trait on `SearchPage` reset by the query. Expected results: Changes
// R13 and Instances (a changed reset value ends the instance and starts another, fresh).

const stories = () => import("../../../fixtures/search/pending/stories.ts");

describe("filters that belong to the query (Changes Instances)", () => {
  it.fails("Changes Instances: facets toggle and send the page back to its first; a new query resets the filters, fresh", async () => {
    const { filtersUsual } = await stories();
    const { filteredPage } = await import("../../../fixtures/search/pending/app.ts");
    const run = await playedFragments(filtersUsual);
    const filtered = run.checkpoints.filtered.read(filteredPage);

    expect(filtered?.memory.filters).toEqual({ chosen: ["floor"] });
    expect(filtered?.memory.page).toBe(0);
    expect(run.checkpoints["new query"].read(filteredPage)?.memory.filters).toEqual({ chosen: [] });
  });
});

import { samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { SearchFake } from "../server/layer.ts";
import { filteredPage, searchFiltersSetup } from "../grown-app.ts";
import { SearchPage } from "../machines/search-page.ts";

/**
 * What a shopper does with the results page's filters, for generated runs: queries, a later page,
 * facets chosen twice and empty, and a close.
 */
export const filterSamples = samplesOf({
  id: "search-filters",
  story: Story.app(searchFiltersSetup, {
    id: "search-filters/samples",
    fixtures: [SearchFake],
    runRules,
  }),
  names: { setup: "searchFiltersSetup", fixtures: ["SearchFake"] },
  actors: { filteredPage },
  servers: {},
  failures: [],
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(filteredPage, SearchPage.E.Search({ q: "lamp" }))
      .send(filteredPage, SearchPage.E.Page({ page: 2 }))
      .send(filteredPage, SearchPage.E.ToggleFacet({ facet: "brass" }))
      .send(filteredPage, SearchPage.E.ToggleFacet({ facet: "brass" }))
      .send(filteredPage, SearchPage.E.ToggleFacet({ facet: "" }))
      .send(filteredPage, SearchPage.E.Search({ q: "desk" }))
      .send(filteredPage, SearchPage.E.Close()),
});

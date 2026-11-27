import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { SearchFake } from "../server/layer.ts";
import { filteredPage, searchFiltersSetup } from "../grown-app.ts";
import { SearchPage } from "../machines/search-page.ts";

/**
 * Facets chosen on a query's second page go back to its first; a new query starts the filters
 * empty.
 */
export const filtersUsual = Story.app(searchFiltersSetup, {
  id: "search/filters-usual",
  fixtures: [SearchFake],
  runRules,
})
  .ensure(filteredPage)
  .send(filteredPage, SearchPage.E.Search({ q: "lamp" }))
  .send(filteredPage, SearchPage.E.Page({ page: 1 }))
  .send(filteredPage, SearchPage.E.ToggleFacet({ facet: "brass" }))
  .send(filteredPage, SearchPage.E.ToggleFacet({ facet: "floor" }))
  .send(filteredPage, SearchPage.E.ToggleFacet({ facet: "brass" }))
  .checkpoint("filtered")
  .send(filteredPage, SearchPage.E.Search({ q: "desk lamp" }))
  .checkpoint("new query");

/**
 * Every filters Story, by name.
 */
export const filtersStories = { filtersUsual };

import { Layer } from "effect";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { app, runtimeSetup } from "../../src/index.ts";
import { SearchLive } from "./adapters/search.ts";
import { searchResultsApp } from "./results-app.ts";
import { PagerMachine } from "./machines/pager.ts";

/**
 * The search app grown with the pager each result list's view makes for itself.
 */
export const searchPaged = app({
  id: "search",
  machines: { ...searchResultsApp.machines, pager: PagerMachine },
});

/**
 * Its real setup: the search service over HTTP, with a store; each capture written at once.
 */
export const searchPagedSetup = runtimeSetup({
  app: searchPaged,
  services: Layer.merge(SearchLive("https://search.example"), layerIndexedDb()),
  scope: "search",
  persistence: { captureMs: 0 },
});

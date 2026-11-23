import { Layer } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../../src/index.ts";
import { SearchLive } from "../adapters/search.ts";
import { ResultListMachine } from "../machines/result-list.ts";
import { SavedMachine } from "../machines/saved.ts";
import { TypeaheadMachine } from "../machines/typeahead.ts";
import { SearchPageMachine } from "./search-page.ts";

/**
 * The results page, with its filters.
 */
export const filteredPage = actorRef(SearchPageMachine, "page");

/**
 * The search app grown with filters, under its app id.
 */
export const searchFiltersApp = app({
  id: "search",
  machines: {
    box: TypeaheadMachine,
    lists: ResultListMachine,
    page: SearchPageMachine,
    saved: SavedMachine,
  },
});

/**
 * The grown app's real setup, as the results app's.
 */
export const searchFiltersSetup = runtimeSetup({
  app: searchFiltersApp,
  services: Layer.merge(SearchLive("https://search.example"), layerIndexedDb()),
  scope: "search",
  persistence: { captureMs: 0 },
});

/**
 * Flow State's persistence route: the `Store` a persisted setup's services provide, and the two
 * stores Flow ships, IndexedDB and in-memory. Importing it opens nothing.
 */
export { Store, StorageFailure, StoreScope } from "./store.ts";

export type { StoreWrite } from "./store.ts";

export { layerIndexedDb } from "./platform/indexeddb.ts";

export { layerMemory } from "./platform/memory.ts";

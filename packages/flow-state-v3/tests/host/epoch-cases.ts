import type { Layer } from "effect";
import { describe, it } from "vite-plus/test";
import type { Store, StoreScope } from "../../src/host/persistence.ts";
import { storeContract } from "../../src/host/testing/index.ts";

// The cases the Store port gains with its epoch (Host R16 with the fence; Host R7, I12;
// Restore R10) are `storeContract`'s own: a load claims the scope, a later claim fences every
// earlier build, `clear` empties the scope in one batch and fences its own build, and a closed
// build stays closed. The browser runner checks the same contract on real IndexedDB.

/**
 * The store contract, epoch cases included, over one store layer.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a store's Layer may fail with its own error while it builds.
export const epochCases = (name: string, layer: () => Layer.Layer<Store, unknown, StoreScope>) =>
  storeContract(name, layer(), { describe, it });

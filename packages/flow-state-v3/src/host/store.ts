import { Context, type Effect, type Option, Schema } from "effect";
import { StorageReason } from "../core/catalog.ts";

/**
 * The store refused a load or a batch, so nothing in the batch landed.
 *
 * **Details**
 *
 * `reason` is evidence only, and every reason is a refusal: `quota` when the store is full,
 * `closed` when its connection was closed under it, `aborted` when it gave up the batch itself,
 * `fenced` when a later build of the same scope loaded after this one, `failed` for anything else,
 * such as a store that cannot be opened.
 */
export class StorageFailure extends Schema.TaggedError<StorageFailure>()("StorageFailure", {
  reason: StorageReason,
}) {}

/**
 * One record's write in a batch: its new text, or `None` to remove it.
 */
export type StoreWrite = { readonly key: string; readonly value: Option.Option<string> };

/**
 * A scope's durable store, as a persisted Runtime uses it: every record of the scope at boot, and
 * atomic batches after.
 *
 * **When to use**
 *
 * Provide a `Store` Layer in the services of a setup with `persistence`: `layerIndexedDb()` in a
 * browser, or your own adapter. Check your own with `storeContract` from `flow-state/testing`.
 *
 * **Details**
 *
 * - `load` claims the scope for this build and gives every record of it, by key, or fails
 *   `StorageFailure` when it cannot read. Once a later build of the same app and scope loaded,
 *   every `write` and `clear` of this build is refused `fenced` and lands nothing.
 * - `write(batch)` lands the whole batch or none of it: it succeeds only when every write in it
 *   landed and fails `StorageFailure` when none did. Batches land in the order they are issued.
 * - `clear` removes every record of the scope in one atomic batch, without reading them first;
 *   afterwards this build's own writes are refused `fenced`, so nothing it still issues lands.
 * - A build whose connection closed (its Layer's scope released, a version change, an eviction)
 *   refuses every later call `closed`, for good; a batch already issued still takes its own answer.
 * - An interrupted write is unanswered, as a hung store is; Flow treats it as maybe landed.
 * - Records are text. A key is any string, `/`, `|` and `{}` included.
 *
 * **Gotchas**
 *
 * - Read `StoreScope` when the Layer is built, and keep each app and scope apart: two scopes never
 *   see each other's records.
 * - A build that never loaded holds no claim: its `write` and `clear` are refused `fenced`.
 * - Ask strict durability of every readwrite batch where the platform offers a choice.
 */
export class Store extends Context.Service<
  Store,
  {
    readonly load: Effect.Effect<ReadonlyMap<string, string>, StorageFailure>;
    readonly write: (batch: ReadonlyArray<StoreWrite>) => Effect.Effect<void, StorageFailure>;
    readonly clear: Effect.Effect<void, StorageFailure>;
  }
>()("flow-state/Store") {}

/**
 * Which app and scope a `Store` holds: the Runtime provides it while it builds its services.
 *
 * **When to use**
 *
 * Read it in your own `Store` Layer to keep apps and scopes apart.
 */
export class StoreScope extends Context.Service<
  StoreScope,
  { readonly app: string; readonly scope: string }
>()("flow-state/StoreScope") {}

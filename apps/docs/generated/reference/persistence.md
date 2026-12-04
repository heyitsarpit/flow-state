# Persistence

`6 exports` · `import { ... } from "flow-state/persistence"`

Store service contracts, IndexedDB and in-memory layers, and storage failures. See the [Persistence](/production/persistence) guide or [API overview](/reference).

---

## Store Layers

### layerIndexedDb

`function`

The scope's records in the page's IndexedDB, as a `Store` Layer.

**When to use**

In the services of a persisted setup that runs in a browser.

**Details**

- `database` defaults to `flow-state/<app id>`, so apps sharing an origin never collide; every
  app and scope keeps its records apart in it, so two apps given one `database` never see each
  other's records.
- The connection opens at the build's load, inside the boot's load, so an open another
  connection blocks is reported at `storageSilent` like any slow load, and a disposal during it
  ends. An open that cannot complete refuses the load, so the Runtime runs without persistence
  and reports StorageFailure. The connection closes when the Runtime releases its services, or
  when another connection asks to upgrade or delete the database; a closed connection refuses
  every later call `closed`.
- A load claims the scope in one readwrite transaction: it reads the claim count, marks the next
  claim, and reads every record. Every earlier build's later write and clear then fail with the
  mark's ConstraintError, refused `fenced`.
- Each batch, and a clear, is one readwrite transaction with strict durability, committed at
  once and reading nothing, so a frozen page's batch never waits on the page; it lands only if
  every write in it succeeded, and one that completed with a failed request is refused
  `aborted`. A clear deletes the scope's records in one range.
- Calls are answered in the order they were made.

**Gotchas**

- Safari can lose the last batch when a page closes or enters the back-forward cache; the
  capture interval bounds what is lost.
- A release that changes `database` boots empty and leaves the old database unread.

**Signature**

```ts
declare function layerIndexedDb(options?: {
  readonly database?: string;
}): Layer.Layer<Store, never, StoreScope>
```

**Example**

```ts
import { layerIndexedDb } from "flow-state/persistence"

const services = layerIndexedDb({ database: "shop" })
```

---

### layerMemory

`function`

A store in this process's memory, as a `Store` Layer.

**When to use**

In the services of a persisted setup where no durable store exists or is wanted: a server
render, a script, a test of your own.

**Details**

- Each call is one store: every build of that Layer value loads what earlier builds landed, as a
  durable store's would, and a second call is another, empty store.
- Each app and scope keeps its own records and claim; a load claims the scope, so an earlier
  build's later writes are refused `fenced`, and a build's connection closes with its scope.

**Gotchas**

- Nothing outlives the process: a reload boots empty.

**Signature**

```ts
declare function layerMemory(): Layer.Layer<Store, never, StoreScope>
```

**Example**

```ts
import { layerMemory } from "flow-state/persistence"

const services = layerMemory()
```

---

## Store Service & Errors

### Store

`class`

A scope's durable store, as a persisted Runtime uses it: every record of the scope at boot, and
atomic batches after.

**When to use**

Provide a `Store` Layer in the services of a setup with `persistence`: `layerIndexedDb()` in a
browser, or your own adapter. Check your own with `storeContract` from `flow-state/testing`.

**Details**

- `load` claims the scope for this build and gives every record of it, by key, or fails
  `StorageFailure` when it cannot read. Once a later build of the same app and scope loaded,
  every `write` and `clear` of this build is refused `fenced` and lands nothing.
- `write(batch)` lands the whole batch or none of it: it succeeds only when every write in it
  landed and fails `StorageFailure` when none did. Batches land in the order they are issued.
- `clear` removes every record of the scope in one atomic batch, without reading them first;
  afterwards this build's own writes are refused `fenced`, so nothing it still issues lands.
- A build whose connection closed (its Layer's scope released, a version change, an eviction)
  refuses every later call `closed`, for good; a batch already issued still takes its own answer.
- An interrupted write is unanswered, as a hung store is; Flow treats it as maybe landed.
- Records are text. A key is any string, `/`, `|` and `{}` included.

**Gotchas**

- Read `StoreScope` when the Layer is built, and keep each app and scope apart: two scopes never
  see each other's records.
- A build that never loaded holds no claim: its `write` and `clear` are refused `fenced`.
- Ask strict durability of every readwrite batch where the platform offers a choice.

**Signature**

```ts
declare class Store extends Context.Service<Store, {
  readonly load: Effect.Effect<ReadonlyMap<string, string>, StorageFailure>;
  readonly write: (
    batch: ReadonlyArray<StoreWrite>,
  ) => Effect.Effect<void, StorageFailure>;
  readonly clear: Effect.Effect<void, StorageFailure>;
}>()("flow-state/Store") {}
```

---

### StoreScope

`class`

Which app and scope a `Store` holds: the Runtime provides it while it builds its services.

**When to use**

Read it in your own `Store` Layer to keep apps and scopes apart.

**Signature**

```ts
declare class StoreScope extends Context.Service<StoreScope, {
  readonly app: string;
  readonly scope: string;
}>()("flow-state/StoreScope") {}
```

---

### StorageFailure

`class`

The store refused a load or a batch, so nothing in the batch landed.

**Details**

`reason` is evidence only, and every reason is a refusal: `quota` when the store is full,
`closed` when its connection was closed under it, `aborted` when it gave up the batch itself,
`fenced` when a later build of the same scope loaded after this one, `failed` for anything else,
such as a store that cannot be opened.

**Signature**

```ts
declare class StorageFailure extends Schema.TaggedError<StorageFailure>()("StorageFailure", {
  reason: StorageReason
}) {}
```

---

### StoreWrite

`type`

One record's write in a batch: its new text, or `None` to remove it.

**Signature**

```ts
export type StoreWrite = {
  readonly key: string;
  readonly value: Option.Option<string>;
};
```

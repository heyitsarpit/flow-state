# Server

`3 exports` · `import { ... } from "flow-state/server"`

Request-scoped server capture and Hydration payloads for SSR. See the [Server Rendering](/production/ssr) guide or [API overview](/reference).

---

## Request Capture & Hydration

### dehydrate

`function`

Captures one request's data from a fresh Runtime of `setup`: it readies the Runtime, calls
`prepare` once, settles within `within`, captures, disposes, and resolves the payload.

**When to use**

In a server render, with a setup built from the request's authentication and no persistence.

**Details**

`prepare` is synchronous: it may ensure and create actors and send to them; a promise it returns
is rejected, never awaited. The Runtime is never returned or shared. Its request token is React's
request cache's in a server component render, so a layout and a page of one request share it;
elsewhere each call is its own request.

**Gotchas**

- A setup with persistence is a type error, and rejects with `DehydratePersistentSetup` when
  untyped. Settling past `within` resolves the data present and reports `DehydrateUnsettled`
  where the payload is applied.
- A host with no request cache that captures several segments of one first load must give them
  one request: capture them in one `dehydrate`, or a client before ready refuses the second
  with `HydrationCrossRequest`.

**Signature**

```ts
declare function dehydrate<R, A extends App>(
  setup: RuntimeSetup<R, A, false>,
  prepare: (runtime: Runtime<R, A>) => void,
  options: DehydrateOptions,
): Promise<Hydration<A>>
```

---

### DehydrateOptions

`type`

What `dehydrate` takes beside the setup and the preparation: how long settling may take, and
an inspector sink attached before the Runtime is ready.

**Signature**

```ts
export type DehydrateOptions = {
  readonly within: Duration.Input;
  readonly inspector?: (record: InspectorRecord) => void;
};
```

---

### Hydration

`type`

One request's captured data for an app: opaque and JSON-safe, so a server component passes it
as a prop. Only `dehydrate` makes one.

**When to use**

Hand it from the server render to the client's hydration; never build or edit one.

**Gotchas**

It carries the setup's scope and its request: a Runtime of another scope, or a never-readied
Runtime that took another request's payload, refuses it.

**Signature**

```ts
export type Hydration<A extends App = App> = Envelope & {
  readonly "~hydration"?: DefsOf<A>;
};
```

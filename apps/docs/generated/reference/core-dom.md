# Rows & DOM Bridge

`18 exports` · `import { ... } from "flow-state"`

Operation snapshot rows, handle rows, framework-agnostic DOM bindings, and live surfaces. See the [Presentations](/testing/presentations) guide or [API overview](/reference).

---

## Snapshot Rows

### ReadRow

`const` · `type`

A read's row as a snapshot shows it: `Pending`, `Ready`, `Refreshing`, `Failure`, `Defect`, or
`Interrupted`.

**Signature**

```ts
export type ReadRow<D = unknown, E = unknown, K = Values> = Data.TaggedEnum<{
  Pending: { key: K; data: D | undefined; predicted: boolean };
  Ready: { key: K; data: D; predicted: boolean };
  Refreshing: { key: K; data: D; predicted: boolean };
  Failure: { key: K; data: D | undefined; predicted: boolean; error: E };
  Defect: { key: K; data: D | undefined; predicted: boolean };
  Interrupted: { key: K; data: D | undefined; predicted: boolean };
}>;

declare const ReadRow: Data.TaggedEnum.Constructor<ReadRow>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type ReadRow<D = unknown, E = unknown, K = Values> = Data.TaggedEnum<{
  Pending: {
    key: K;
    data: D | undefined;
    predicted: boolean;
  };
  Ready: {
    key: K;
    data: D;
    predicted: boolean;
  };
  Refreshing: {
    key: K;
    data: D;
    predicted: boolean;
  };
  Failure: {
    key: K;
    data: D | undefined;
    predicted: boolean;
    error: E;
  };
  Defect: {
    key: K;
    data: D | undefined;
    predicted: boolean;
  };
  Interrupted: {
    key: K;
    data: D | undefined;
    predicted: boolean;
  };
}>;

declare const ReadRow: {
  readonly Defect: <A, B, C>(args: {
    readonly key: C;
    readonly data: A | undefined;
    readonly predicted: boolean;
  }) => {
    readonly _tag: "Defect";
    readonly key: C;
    readonly data: A | undefined;
    readonly predicted: boolean;
  }
  readonly Failure: <A, B, C>(args: {
    readonly key: C;
    readonly data: A | undefined;
    readonly predicted: boolean;
    readonly error: B;
  }) => {
    readonly _tag: "Failure";
    readonly key: C;
    readonly data: A | undefined;
    readonly predicted: boolean;
    readonly error: B;
  }
  readonly Interrupted: <A, B, C>(args: {
    readonly key: C;
    readonly data: A | undefined;
    readonly predicted: boolean;
  }) => {
    readonly _tag: "Interrupted";
    readonly key: C;
    readonly data: A | undefined;
    readonly predicted: boolean;
  }
  readonly Pending: <A, B, C>(args: {
    readonly key: C;
    readonly data: A | undefined;
    readonly predicted: boolean;
  }) => {
    readonly _tag: "Pending";
    readonly key: C;
    readonly data: A | undefined;
    readonly predicted: boolean;
  }
  readonly Ready: <A, B, C>(args: {
    readonly key: C;
    readonly data: A;
    readonly predicted: boolean;
  }) => {
    readonly _tag: "Ready";
    readonly key: C;
    readonly data: A;
    readonly predicted: boolean;
  }
  readonly Refreshing: <A, B, C>(args: {
    readonly key: C;
    readonly data: A;
    readonly predicted: boolean;
  }) => {
    readonly _tag: "Refreshing";
    readonly key: C;
    readonly data: A;
    readonly predicted: boolean;
  }
  readonly $is: <Tag extends ReadRow["_tag"]>(
    tag: Tag,
  ) => (u: unknown) => u is Extract<ReadRow, { readonly _tag: Tag }>
  readonly $match: Data.TaggedEnum.Constructor<ReadRow>["$match"]
}
```

</details>

---

### FeedFailure

`const` · `type`

The built-in lifecycle failure modes delivered by a stream's `failure` mapper or shown on its row.

**Signature**

```ts
export type FeedFailure = Data.TaggedEnum<{
  Unproven: {};
  Lost: {};
  Reset: {};
  Disconnected: { reason: string };
}>;

declare const FeedFailure: Data.TaggedEnum.Constructor<FeedFailure>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type FeedFailure = Data.TaggedEnum<{
  Closed: {};
  Silent: {};
  Flapping: {};
  Defect: {
    cause: unknown;
  };
  Interrupted: {};
}>;

declare const FeedFailure: {
  readonly Closed: (args: void) => {
    readonly _tag: "Closed";
  }
  readonly Defect: (args: {
    readonly cause: unknown;
  }) => {
    readonly _tag: "Defect";
    readonly cause: unknown;
  }
  readonly Flapping: (args: void) => {
    readonly _tag: "Flapping";
  }
  readonly Interrupted: (args: void) => {
    readonly _tag: "Interrupted";
  }
  readonly Silent: (args: void) => {
    readonly _tag: "Silent";
  }
  readonly $is: <Tag extends FeedFailure["_tag"]>(
    tag: Tag,
  ) => (u: unknown) => u is Extract<FeedFailure, { readonly _tag: Tag }>
  readonly $match: Data.TaggedEnum.Constructor<FeedFailure>["$match"]
}
```

</details>

---

### EveryStreamRow

`type`

Snapshot row for an `"every"` stream key.

**Signature**

```ts
export type EveryStreamRow<E = never, K = Record<never, never>> = {
  readonly kind: "stream";
  readonly key: K;
  readonly connection: StreamConnection;
  readonly drop: StreamDrop | undefined;
  readonly failure: E | FeedFailure | undefined;
  readonly catchingUp: boolean;
};
```

---

### LatestStreamRow

`type`

Snapshot row for a `"latest"` stream key.

**Signature**

```ts
export type LatestStreamRow<
  A = unknown,
  E = never,
  K = Record<never, never>,
> = {
  readonly kind: "stream";
  readonly key: K;
  readonly connection: StreamConnection;
  readonly drop: StreamDrop | undefined;
  readonly failure: E | FeedFailure | undefined;
  readonly value: A | undefined;
  readonly last: {
    readonly value: A;
    readonly at: number;
  } | undefined;
};
```

---

### StreamRow

`type`

A stream operation's snapshot row: `"every"` or `"latest"`.

**Signature**

```ts
export type StreamRow<A =
  | unknown, E = never, K = Record<never, never>> = EveryStreamRow<E, K>
  | LatestStreamRow<A, E, K>;
```

---

### WriteRow

`type`

A typed write lane's row as `O.x.get` or `snapshot.operations.<name>` exposes it: `cancel`
carries `pending`, `retryCount`, and `attempt?`; other policies add `uncertain` and `waiting`;
`serialize` adds `outstanding`; transactions with a `progress` Schema carry `progress?`.

**Signature**

```ts
export type WriteRow<D = unknown, E = unknown, P = never> = {
  readonly _tag: "Idle" | "InFlight" | "Waiting" | "Settled" | "Uncertain";
  readonly attemptId?: string;
  readonly progress?: P;
  readonly data?: D;
  readonly error?: E;
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type WriteRow<
  I = Values,
  K = Values,
  P = never,
  C extends Concurrency = Concurrency,
> = Simplify<(C extends "cancel" ? {
  readonly pending: boolean;
  readonly retryCount: number;
} : "serialize" extends C ? C extends "serialize" ? {
  readonly pending: boolean;
  readonly uncertain: boolean;
  readonly waiting: boolean;
  readonly retryCount: number;
  readonly outstanding: number;
} : {
  readonly pending: boolean;
  readonly uncertain: boolean;
  readonly waiting: boolean;
  readonly retryCount: number;
} : {
  readonly pending: boolean;
  readonly uncertain: boolean;
  readonly waiting: boolean;
  readonly retryCount: number;
}) & AttemptField<I, K> & ProgressField<P>>;
```

</details>

---

## Handle Rows

### Row

`type`

One row of `handle`: a fixed event of the actor, a built one, or `{ send, also }`.

**Signature**

```ts
export type Row<Ev extends Tagged, E> =
  | Fixed<Ev>
  | Built<Ev, E>
  | Kept<Ev, E>;
```

---

### Built

`type`

A built row: an event constructor's `.from(map)`, whose tag is one of the actor's and whose map
reads the gesture's own event `E`; it may return null to send nothing.

**Signature**

```ts
export type Built<Ev extends Tagged, E> = {
  readonly ending: {
    readonly event: Ev["_tag"];
  };
  readonly "~maps"?: (value: E, context: never) => PayloadsOf<Ev> | null;
};
```

---

### Kept

`type`

The per-row `{ send, also }` form: what Flow sends, and the user's own code for the row, run
first; `also` alone sends nothing and declares nothing.

**Signature**

```ts
export type Kept<Ev extends Tagged, E> = {
  readonly send?: Ev | Built<Ev, E>;
  readonly also?: (e: E) => void;
};
```

---

## DOM Bridge & Surface

### handle

`function` · `namespace`

The DOM `handle`, with its declare, callback, skip and presenting.

**Signature**

```ts
declare function handle<A extends Actor>(
  actor: A | null,
  rows: DomRows<EventOfActor<A>>,
): DomUser

declare namespace handle {
  export function declare<A extends Actor>(actor: A | null, event: EventOfActor<A>): DomUser
  export function callback<A extends Actor>(
    actor: A | null,
    build: (...args: ReadonlyArray<unknown>) => EventOfActor<A> | null,
    options: { readonly sends: ReadonlyArray<EventToken>; readonly name?: string },
  ): (...args: ReadonlyArray<unknown>) => void
  export function skip(e: Event): void
  export function presenting(e: Event): boolean
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function handle<A extends Actor>(
  actor: A | null,
  rows: DomRows<EventOfActor<A>>,
  userProps?: DomUser | Connectable,
): Connectable

declare namespace handle {
  export function declare<A extends Actor>(
    actor: A | null,
    event: EventOfActor<A>,
    userProps?: Connectable,
  ): Connectable<Element>
  export function callback<
    A extends Actor,
    Args extends ReadonlyArray<unknown>,
    const Sends extends ReadonlyArray<(...payload: never) => EventOfActor<A>>,
  >(
    actor: A | null,
    build: (...args: Args) => ReturnType<Sends[number]> | null,
    options: {
    readonly sends: Sends;
    readonly name?: string;
  }): (...args: Args) => void
  export function skip(e: Event): void
  export function presenting(e: Event): boolean
}
```

</details>

#### handle.declare

`function`

Declares an element as the control of one of the actor's events, sending nothing: for an
element whose own code or a library sends.

**Signature**

```ts
declare function handle.declare<A extends Actor>(
  actor: A | null,
  event: EventOfActor<A>,
  userProps?: Connectable,
): Connectable<Element>
```

#### handle.callback

`function`

A library or the page's own code reporting a send: `build` maps its arguments to one of the
events listed in `sends`, or null to send nothing.

**Signature**

```ts
declare function handle.callback<
  A extends Actor,
  Args extends ReadonlyArray<unknown>,
  const Sends extends ReadonlyArray<(...payload: never) => EventOfActor<A>>,
>(
  actor: A | null,
  build: (...args: Args) => ReturnType<Sends[number]> | null,
  options: {
  readonly sends: Sends;
  readonly name?: string;
}): (...args: Args) => void
```

#### handle.skip

`function`

Called from the user's handler: the row sends nothing for this gesture.

**Signature**

```ts
declare function handle.skip(e: Event): void
```

#### handle.presenting

`function`

Whether the gesture happens inside a player, where sends are inert.

**Signature**

```ts
declare function handle.presenting(e: Event): boolean
```

---

### connect

`function` · `namespace`

Connects a DOM declaration to its element: listens for each declared event and registers its
Connections; returns the disconnect.

**Signature**

```ts
declare function connect<El extends Element>(
  el: El,
  declared: Connectable<El>,
): () => void

declare namespace connect {
  export function all(...disconnects: ReadonlyArray<() => void>): () => void
}
```

#### connect.all

`function`

One disconnect for several.

**Signature**

```ts
declare function connect.all(
  ...disconnects: ReadonlyArray<() => void>,
): () => void
```

---

### surfaceOf

`function`

A live Runtime's Surface: its actors are the Runtime's own and their sends run.

**When to use**

To mount a raw DOM screen with `connect`, or to hand a `FlowProvider` its Runtime as a Surface;
`observe` reads its declarations from `flow-state/testing`.

**Details**

One Surface per Runtime: two calls return the same one. It registers declarations only while an
observer is attached.

**Signature**

```ts
declare function surfaceOf<R>(runtime: Runtime<R>): Surface
```

---

### Connectable

`type`

A DOM declaration `connect` listens on: `handle`'s or `handle.declare`'s result, typed by the
element it fits.

**Signature**

```ts
export type Connectable<El extends Element = HTMLElement> = {
  readonly [connectableMark]?: (el: El) => void;
};
```

---

### DomArg

`type`

The event a DOM row or handler takes: the DOM event of its name, with its element's type as
`currentTarget`.

**Signature**

```ts
export type DomArg<K extends keyof HTMLElementEventMap> = HTMLElementEventMap[K] & {
  readonly currentTarget: DomEl<K>;
};
```

---

### DomRows

`type`

DOM `handle`'s rows: one per DOM event name, each one of the actor's events, a built one, or
`{ send, also }`.

**Signature**

```ts
export type DomRows<Ev extends {
  readonly _tag: string;
}> = {
  readonly [K in keyof HTMLElementEventMap]?: Row<Ev, DomArg<K>>;
};
```

---

### DomUser

`type`

The user's own DOM handlers a declaration runs first.

**Signature**

```ts
export type DomUser = {
  readonly [K in keyof HTMLElementEventMap]?: (e: DomArg<K>) => void;
};
```

---

### Origin

`type`

Where a send through `handle` came from: a prop or a library callback, its renderer, the prop or
callback name, the library's reason, the input kind, and whether the browser trusted the event.
Ids and kinds only: no DOM node and no field value.

**Signature**

```ts
export type Origin = {
  readonly via: "prop" | "callback";
  readonly source: "react" | "dom";
  readonly name: string;
  readonly reason?: string;
  readonly input: "mouse" | "touch" | "pen" | "keyboard" | "virtual" | "programmatic";
  readonly trusted: boolean;
};
```

---

### Surface

`type`

What a UI reads actors from: a live Runtime's, whose sends run, or a recorded frame's, whose
sends are inert.

**Signature**

```ts
export type Surface = {
  readonly ensure: <D extends AnyDefinition>(ref: ActorRef<D>) => {
    readonly actor: Actor<D>;
    readonly release: () => void;
  };
};
```

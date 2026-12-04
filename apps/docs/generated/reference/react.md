# React

`14 exports` · `import { ... } from "flow-state/react"`

Provider, SSR hydration boundary, actor hooks, and React DOM handles. See the [React](/apps/react) guide or [API overview](/reference).

---

## Provider & Hydration

### FlowProvider

`function`

Provides a Flow [`Runtime`](/reference/core-runtime#runtime) to its subtree, managing setup Runtimes by `(app.id, scope)`.

**When to use**

Wrap the React subtree that calls [`useActorByRef`](#useactorbyref), [`useActor`](#useactor), or [`useView`](#useview).
Pass `setup` when React owns the Runtime's lifetime or `runtime` when the caller owns it; pass a
`surface` to render from a recorded frame (`frameSurface`) or a live Runtime's Surface.

**Details**

Setup providers construct inertly on render without side effects and acquire the Runtime at commit,
sharing one live Runtime per `(app.id, scope)` across re-mounts and sibling providers within
`freeGrace`. External `runtime` providers are never disposed on unmount. Ready failures throw in
render to the nearest ErrorBoundary.

**Signature**

```ts
declare function FlowProvider<R = never, A extends App = App>(
  props: FlowProviderProps<R, A>,
): ReactNode
```

---

### Hydrate

`function`

Shows a server render's payload to its subtree, then hands it to the Runtime.

**When to use**

Around each client subtree a server component prepared, inside the [`FlowProvider`](#flowprovider) of the
Runtime the payload fills; a layout and each streamed segment may each pass their own.

**Details**

In render the hooks beneath read the payload, nearest boundary first, so the first client render
matches the server's. At commit the payload applies as one store version, and each actor it
inserted is held until its first consumer attaches or the boundary unmounts.

**Gotchas**

- Outside a provider it throws `HydrateOutsideProvider`.

**Signature**

```ts
declare function Hydrate<A extends App>(
  props: HydrateProps<A>,
): ReactNode
```

---

### FlowProviderProps

`type`

Props of [`FlowProvider`](#flowprovider): a managed [`RuntimeSetup`](/reference/core-runtime#runtimesetup-1), an externally constructed
[`Runtime`](/reference/core-runtime#runtime), or a [`Surface`](/reference/core-dom#surface): exactly one.

**Signature**

```ts
export type FlowProviderProps<R = never, A extends App = App> = {
  readonly setup: RuntimeSetup<R, A>;
  readonly runtime?: never;
  readonly surface?: never;
  readonly children?: ReactNode;
} | {
  readonly runtime: Runtime<R, A>;
  readonly setup?: never;
  readonly surface?: never;
  readonly children?: ReactNode;
} | {
  readonly surface: Surface;
  readonly setup?: never;
  readonly runtime?: never;
  readonly children?: ReactNode;
};
```

---

### HydrateProps

`type`

Props of [`Hydrate`](#hydrate): one request's payload, from `dehydrate` on the server, and the subtree
that shows it.

**Signature**

```ts
export type HydrateProps<A extends App = App> = {
  readonly payload: Hydration<A>;
  readonly children?: ReactNode;
};
```

---

## Actor Hooks

### useActorByRef

`function`

Looks up or ensures a shared actor inside the nearest [`FlowProvider`](#flowprovider).

**When to use**

Pass `(ref, {})` when this component ensures the actor for its mounted lifetime; omit options
(`useActorByRef(ref)`) to observe an actor only while a live incarnation exists, returning `null`
otherwise. Pass `null` to skip lookup cleanly.

**Signature**

```ts
declare function useActorByRef(ref: null, options?: EmptyOptions): null

declare function useActorByRef<D extends AnyDefinition>(
  ref: ActorRef<D>,
  options: EmptyOptions,
): Actor<D>

declare function useActorByRef<D extends AnyDefinition>(
  ref: ActorRef<D> | null,
  options?: EmptyOptions,
): Actor<D> | null
```

---

### useActor

`function`

Creates a component-scoped local actor inside the nearest [`FlowProvider`](#flowprovider).

**When to use**

Use for UI-local state machines owned by one component instance, optionally with `Flow.input`
fields, updated via `setProps`.

**Details**

Pre-attach `getSnapshot()`, `setProps()`, `send()`, and `onEmit()` are buffered until the
component commits and the Runtime is open; multiple pre-attach `setProps()` calls collapse into
initial props with no extra props turn. Unmounting releases the component use cleanly.

**Signature**

```ts
declare function useActor<D extends AnyDefinition>(
  machine: Machine<D>,
  options?: UseActorOptions<D>,
): LocalActor<D>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function useActor<D extends AnyDefinition>(machine: Machine<D>, ...rest: [
  keyof Parts<D>["Input"]
] extends [
  never
] ? [
  options?: UseActorOptions<D>
] : [
  options: UseActorOptions<D>
]): LocalActor<D>
```

</details>

---

### useView

`function`

Subscribes a component to a derived slice of an actor's outside snapshot via
`useSyncExternalStore`, re-rendering only when the selected slice changes by Flow's deep equality.

**Signature**

```ts
declare function useView<D extends AnyDefinition, U>(
  actor: Actor<D>,
  select: (snapshot: Snapshot<D, "outside">) => U,
): U
```

---

### useOnEmit

`function`

Hears an actor's emits in a component: each handler of the latest render, called after the
commit of the first render whose snapshot is at or after the emit's turn.

**When to use**

For a one-shot signal a machine gives its view: move focus, relay a change to the state that owns
a value, show a toast. A fragment's emits are heard under its instance name, and an `.each`
copy's handler hears its keys.

**Details**

Emits queue in turn order and flush in order; a render React discards delivers nothing, and a
server render delivers nothing. Listening is not a use: it keeps no actor alive.

**Signature**

```ts
declare function useOnEmit<D extends AnyDefinition>(
  actor: Actor<D>,
  handlers: EmitHandlersOf<D>,
): void
```

---

### useNow

`function`

The Runtime Clock's time in epoch milliseconds, read again every `every`; none while the first
view cannot know the time.

**When to use**

Wherever a view shows time (a countdown to a schedule's `dueAt`, "sent a minute ago"): read it
here rather than from `Date.now`, so Stories and frames control it. Render a placeholder for
none.

**Details**

In a server render and while the browser hydrates, it is the nearest `Hydrate` payload's capture
time, or none with no payload above, so the server's HTML and the browser's first render match.
After hydration, and in a render with no server render before it, it is the Runtime Clock. A
render schedules nothing; from the commit a tick on the Runtime Clock re-renders every `every`,
until unmount or the Runtime's disposal.

**Signature**

```ts
declare function useNow(every: Duration.Input): number | null
```

---

### UseActorOptions

`type`

Options accepted by [`useActor`](#useactor): `input` is required when the machine declares `Flow.input`
fields and optional otherwise; `props`, only for a machine that declares props, is read on every
render and applied whole.

**Gotchas**

- A prop left out of `props` returns to its default.

**Signature**

```ts
export type UseActorOptions<D extends AnyDefinition> = Types.Simplify<InputOption<D> & PropsOption<D>>;
```

---

## DOM Handles

### handle

`function` · `namespace`

Maps a component's own props to sends: each row's prop handler runs the user's handler from
`userProps`, then the row's `also`, then, unless one of them called `handle.skip(e)`, builds and
sends; the returned `ref` registers the element for a player.

**When to use**

On a DOM element or a component that spreads its props onto one: a submit, a field, a button.

**Details**

A row is a fixed event of the actor's own definition, a built one (`E.X.from((e) => fields)`),
which may return null to send nothing, or `{ send?, also? }`. The user's `ref` is merged, and a
nested spread passed as `userProps` keeps its handlers (they run first) and its ref.
`handle(null, …)` returns `userProps` unchanged.

**Gotchas**

- A builder that throws is a defect: the user's code has run, nothing is sent, and the error is
  rethrown.
- `e.preventDefault()` keeps only its browser meaning; call `handle.skip(e)` to send nothing.

**Signature**

```ts
declare function handle<A extends Actor>(
  actor: A | null,
  rows: Rows<EventOfActor<A>>,
  userProps?: UserProps,
): Spread

declare namespace handle {
  export function declare<A extends Actor>(
    actor: A | null,
    event: EventOfActor<A>,
    userProps?: UserProps,
  ): Spread
  export function callback<A extends Actor, Args extends ReadonlyArray<unknown>>(
    actor: A | null,
    build: (...args: Args) => EventOfActor<A> | null,
    options: { readonly sends: ReadonlyArray<EventToken>; readonly name?: string },
  ): (...args: Args) => void
  export function useCallback<A extends Actor, Args extends ReadonlyArray<unknown>>(
    actor: A | null,
    build: (...args: Args) => EventOfActor<A> | null,
    options: { readonly sends: ReadonlyArray<EventToken>; readonly name?: string },
  ): (...args: Args) => void
  export function skip(e: React.SyntheticEvent | Event): void
  export function presenting(e: React.SyntheticEvent | Event): boolean
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function handle<A extends Actor>(
  actor: A | null,
  rows: Rows<EventOfActor<A>>,
  userProps?: UserProps,
): Spread

declare namespace handle {
  export function declare<A extends Actor>(
    actor: A | null,
    event: EventOfActor<A>,
    userProps?: UserProps,
  ): Spread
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
  export function useCallback<
    A extends Actor,
    Args extends ReadonlyArray<unknown>,
    const Sends extends ReadonlyArray<(...payload: never) => EventOfActor<A>>,
  >(
    actor: A | null,
    build: (...args: Args) => ReturnType<Sends[number]> | null,
    options: {
    readonly sends: Sends;
    readonly name?: string;
  }): ((...args: Args) => void)
  export function skip(e: React.SyntheticEvent | Event): void
  export function presenting(e: React.SyntheticEvent | Event): boolean
}
```

</details>

#### handle.declare

`function`

Declares an element as the control of one of the actor's events, sending nothing: for an
element a library listens on itself, such as a menu trigger.

**Signature**

```ts
declare function handle.declare<A extends Actor>(
  actor: A | null,
  event: EventOfActor<A>,
  userProps?: UserProps,
): Spread
```

#### handle.callback

`function`

A library callback that reports a send: `build` maps the library's arguments to one of the
events `sends` lists, or null to send nothing; the result has the callback's own signature.
An event outside `sends` is not sent.

Gotcha: under a player, a callback is registered again by each render of a new frame. In a
component a presentation shows that may skip renders, use `handle.useCallback`, which holds
its Connection for the component's lifetime.

**Signature**

```ts
declare function handle.callback<A extends Actor, Args extends ReadonlyArray<unknown>>(
  actor: A | null,
  build: (...args: Args) => EventOfActor<A> | null,
  options: {
    readonly sends: ReadonlyArray<EventToken>;
    readonly name?: string;
  },
): (...args: Args) => void
```

<details>
<summary>Full TypeScript signature</summary>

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

</details>

#### handle.useCallback

`function`

`handle.callback` as a hook: the callback's Connection is held for the component's lifetime,
registered at mount, kept while the component skips renders, and removed at unmount.

**When to use**

In a component a presentation shows that may skip renders (`memo`, an actor passed by prop):
the player still finds the step's library callback.

**Details**

Takes `handle.callback`'s arguments and returns a function with the callback's own signature,
stable while the actor, name and listed events stay the same; it calls the latest `build`.

**Gotchas**

- A hook: call it at a component's top level, never inside `.map` or a condition; use
  `handle.callback` there.

**Signature**

```ts
declare function handle.useCallback<A extends Actor, Args extends ReadonlyArray<unknown>>(
  actor: A | null,
  build: (...args: Args) => EventOfActor<A> | null,
  options: {
    readonly sends: ReadonlyArray<EventToken>;
    readonly name?: string;
  },
): (...args: Args) => void
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function handle.useCallback<
  A extends Actor,
  Args extends ReadonlyArray<unknown>,
  const Sends extends ReadonlyArray<(...payload: never) => EventOfActor<A>>,
>(
  actor: A | null,
  build: (...args: Args) => ReturnType<Sends[number]> | null,
  options: {
  readonly sends: Sends;
  readonly name?: string;
}): ((...args: Args) => void)
```

</details>

**Example**

```tsx
const onOpenChange = handle.useCallback(menu, (open: boolean) => (open ? null : RowMenu.E.Close({ itemId, reason: "escape-key" })), { sends: [RowMenu.E.Close] });
```

#### handle.skip

`function`

Called from the user's handler or `also`: the row sends nothing for this gesture.

**Signature**

```ts
declare function handle.skip(e: React.SyntheticEvent | Event): void
```

#### handle.presenting

`function`

Whether the gesture happens inside a player, where sends are inert: skip analytics and
navigation there.

**Signature**

```ts
declare function handle.presenting(
  e: React.SyntheticEvent | Event,
): boolean
```

**Example**

```tsx
<input value={query} {...handle(search, { onChange: Search.E.QueryChanged.from((e) => ({ query: e.currentTarget.value })) })} />
```

---

### Rows

`type`

`handle`'s rows: one per React DOM handler prop, each one of the actor's events, a built one
whose map reads the prop's own event, or `{ send, also }`.

**Signature**

```ts
export type Rows<Ev extends {
  readonly _tag: string;
}> = {
  readonly [P in Prop]?: Row<Ev, ArgOf<NonNullable<Handlers<DefaultEl<P>>[P]>>>;
};
```

---

### Spread

`type`

What a `handle` spread carries: the handlers for its rows and the user's, and the ref the user
never writes.

**Signature**

```ts
export type Spread<El extends Element = HTMLElement> = Partial<Handlers<El>> & {
  readonly ref: React.RefCallback<El>;
};
```

---

### UserProps

`type`

The user's own props a spread merges: handlers, a ref, or another spread.

**Signature**

```ts
export type UserProps<El extends Element = HTMLElement> = Partial<Handlers<El>> & {
  readonly ref?: React.Ref<El>;
};
```

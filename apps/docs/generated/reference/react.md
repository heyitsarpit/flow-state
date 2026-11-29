# React

`import { ... } from "flow-state/react"`

The provider and hooks that attach actors to components.

## FlowProvider

*function*

Provides a Flow `Runtime` to its subtree, managing setup Runtimes by `(app.id, scope)`.

**When to use**

Wrap the React subtree that calls `useActorByRef`, `useActor`, or `useView`.
Pass `setup` when React owns the Runtime's lifetime or `runtime` when the caller owns it; pass a
`surface` to render from a recorded frame (`frameSurface`) or a live Runtime's Surface.

**Details**

Setup providers construct inertly on render without side effects and acquire the Runtime at commit,
sharing one live Runtime per `(app.id, scope)` across re-mounts and sibling providers within
`freeGrace`. External `runtime` providers are never disposed on unmount. Ready failures throw in
render to the nearest ErrorBoundary.

## useActorByRef

*function*

Looks up or ensures a shared actor inside the nearest `FlowProvider`.

**When to use**

Pass `(ref, {})` when this component ensures the actor for its mounted lifetime; omit options
(`useActorByRef(ref)`) to observe an actor only while a live incarnation exists, returning `null`
otherwise. Pass `null` to skip lookup cleanly.

## useActor

*function*

Creates a component-scoped local actor inside the nearest `FlowProvider`.

**When to use**

Use for UI-local state machines owned by one component instance, optionally with `Flow.input`
fields, updated via `setProps`.

**Details**

Pre-attach `getSnapshot()`, `setProps()`, `send()`, and `onEmit()` are buffered until the
component commits and the Runtime is open; multiple pre-attach `setProps()` calls collapse into
initial props with no extra props turn. Unmounting releases the component use cleanly.

## useView

*function*

Subscribes a component to a derived slice of an actor's outside snapshot via
`useSyncExternalStore`, re-rendering only when the selected slice changes by Flow's deep equality.

## useOnEmit

*function*

Hears an actor's emits in a component: each handler of the latest render, called after the
commit of the first render whose snapshot is at or after the emit's turn.

**When to use**

For a one-shot signal a machine gives its view: move focus, relay a change to the state that owns
a value, show a toast. A fragment's emits are heard under its instance name, and an `.each`
copy's handler hears its keys.

**Details**

Emits queue in turn order and flush in order; a render React discards delivers nothing, and a
server render delivers nothing. Listening is not a use: it keeps no actor alive.

## useNow

*function*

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

## Hydrate

*function*

Shows a server render's payload to its subtree, then hands it to the Runtime.

**When to use**

Around each client subtree a server component prepared, inside the `FlowProvider` of the
Runtime the payload fills; a layout and each streamed segment may each pass their own.

**Details**

In render the hooks beneath read the payload, nearest boundary first, so the first client render
matches the server's. At commit the payload applies as one store version, and each actor it
inserted is held until its first consumer attaches or the boundary unmounts.

**Gotchas**

- Outside a provider it throws `HydrateOutsideProvider`.

## handle

*const*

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

@example
```tsx
<input value={query} {...handle(search, { onChange: Search.E.QueryChanged.from((e) => ({ query: e.currentTarget.value })) })} />
```

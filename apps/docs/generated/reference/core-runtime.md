# Runtime & Actors

`20 exports` · `import { ... } from "flow-state"`

App assembly, runtime setup, actor handles and references, guard checks, snapshots, and timers. See the [App & Runtime](/apps/app-and-runtime) guide or [API overview](/reference).

---

## Apps & Runtime

### app

`function`

Declares an app: the closed list of machines a Runtime may run.

**When to use**

Once per application, in `app.ts`; `runtimeSetup` takes it.

**Gotchas**

- Unknown fields, two machines with one id, one machine under two keys, or two contracts with
  one id throw one [`FlowError`](/reference/core-errors#flowerror) naming every entry.
- A lazy entry `{ id, load, context? }` is not loaded: its id is checked against every other
  entry's, and a lazy machine an eager entry's wiring names is checked with the eager ones.

**Signature**

```ts
declare function app<M extends Readonly<Record<string, AppEntry>>>(config: {
  readonly id: string;
  readonly machines: M;
}): App<M>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function app<const M extends Readonly<Record<string, AppEntry>>>(config: App<M> & {
  readonly machines: CheckedEntries<NoInfer<M>>;
}): App<M>
```

</details>

---

### runtimeSetup

`function`

Sets up a Runtime over an app: `construct()` is synchronous and inert.

**When to use**

Once per host. `construct()` builds the Runtime; `ready()` starts it.

**Gotchas**

- A setup with an unknown or wrong-kind field, or an app `app` refuses, throws one
  [`FlowError`](/reference/core-errors#flowerror) naming each field.

**Signature**

```ts
declare function runtimeSetup<A extends App>(config: {
  readonly app: A;
  readonly services?: ServicesLayer<ServicesOf<A>>;
  readonly scope?: string;
  readonly persistence?: { readonly captureMs?: number };
  readonly repairSlots?: number;
  readonly checkReplays?: boolean;
}): RuntimeSetup<ServicesOf<A>, A>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function runtimeSetup<A extends App>(
  config: PersistedSetupConfig<A>,
): RuntimeSetup<ServicesOf<A>, A, true>

declare function runtimeSetup<A extends App>(
  config: PlainSetupConfig<A>,
): RuntimeSetup<ServicesOf<A>, A, false>
```

</details>

---

### RuntimeDefaults

`const`

The Runtime's named defaults: every timing and pacing value it runs on, each defined here once.

**When to use**

Read a default by name wherever its value matters: a test that waits out the disposal bound
advances by `disposalBound`, never by a copied literal.

**Details**

- `freeGrace`: how long a shared actor free of uses and work lives before it ends.
- `disposalBound`: how long the Runtime's disposal waits for calls on the wire and its own
  writes.
- `storageSilent`: how long an awaited store write, or the boot's load, may stay unanswered
  before StorageSilent is reported; it decides nothing.
- `captureInterval`: how long a plain dirty record may wait before its capture is issued, when
  the setup names no `captureMs`. A refused batch is captured again one interval later.
- `drainYield`: how many mail items one step serves before it yields to the host and leaves the
  rest to a later step. A fairness yield, never a limit: nothing is dropped or refused. Set so a
  step stays within `slowWorkBudget` at the bench's slowest ordinary turn.
- `turnStorm`: how many failing endings in a row, for one input of one actor's operation, are
  recorded as TurnStorm evidence; it decides nothing.
- `loopGuard`: how many events the turns of one admitted event may send before the next send is
  refused as a runaway chain. Set so a runaway chain stops within about a second at the bench's
  slowest ordinary turn. It counts only events sent by turns, among them the turns of the
  `onContext` events its context updates reach; the context updates and those events never
  count.
- `slowWorkBudget`: a step slower than this is reported SlowWork, on a host that times work
  (dev only): one 60 Hz frame, about a hundred times the bench's ordinary turn.

- `repairSlots`: how many background repairs of entity answers run at once; the rest wait in
  priority order.
- `forcedRepairMaxAsks`: how many times a forced repair of an unknown write's record is asked
  before RepairOverdue is reported; news asks again.
- `entityGcTime`: how long a confirmed entity record no answer, claim or mark holds is kept, and
  how long a versioned tombstone guards its record.

- `inspectorCapacity`: how many records an inspector buffer keeps when it is attached with no
  capacity: its window of the newest records, a tool's view and not the Runtime's; a first guess,
  to be set from the bench.
- `lazyLoadTimeout`: how long a hydrated lazy entry's load may take after `ready` before it
  reports `EntryLoadFailed`; `ready` never waits for it. A first guess, to be set from real client
  loading times.

None of them caps a size or a queue of the Runtime's own: a mailbox, a lane's queue, a key, a name and a record have
no limit beyond the host's memory and storage quota.

**Signature**

```ts
declare const RuntimeDefaults: {
  readonly repairSlots: 4;
  readonly forcedRepairMaxAsks: 3;
  readonly entityGcTime: Duration.Duration;
  readonly freeGrace: Duration.Duration;
  readonly disposalBound: Duration.Duration;
  readonly storageSilent: Duration.Duration;
  readonly captureInterval: Duration.Duration;
  readonly drainYield: 100;
  readonly streamBatchYield: 64;
  readonly streamIdleGrace: Duration.Duration;
  readonly loopGuard: 5000;
  readonly turnStorm: 10;
  readonly slowWorkBudget: Duration.Duration;
  readonly inspectorCapacity: 1024;
  readonly lazyLoadTimeout: Duration.Duration;
}
```

---

### App

`type`

An app: every machine a Runtime may run, by key.

**Signature**

```ts
export type App<
  M extends Readonly<Record<string, AppEntry>> = Readonly<Record<string, AppEntry>>,
> = {
  readonly id: string;
  readonly machines: M;
};
```

---

### AppEntry

`type`

One machine an app runs: the machine, the machine with the default wiring of its context
slots, each to the ref of the actor that provides it, or a lazy entry.

**Signature**

```ts
export type AppEntry = Machine | {
  readonly machine: Machine;
  readonly context?: Readonly<Record<string, ActorRef>>;
} | LazyEntry;
```

---

### LazyEntry

`type`

A machine an app declares but does not load until a call holding it adopts it: its definition
id, the loader that imports its module, and the default wiring of its context slots.

**When to use**

For a feature whose code should stay out of the first bundle: `load` is a build-local
`import()`, optionally selecting an export.

**Gotchas**

- The Runtime never calls `load`: a ref or a machine already carries the code, and the first
  call that holds it adopts the entry.

**Signature**

```ts
export type LazyEntry = {
  readonly id: string;
  readonly load: () => Promise<Machine>;
  readonly context?: Readonly<Record<string, ActorRef>>;
};
```

---

### RuntimeSetup

`type`

What a Runtime is set up with; `R` is the services its app's contracts require, `P` whether it
saves.

**Signature**

```ts
export type RuntimeSetup<
  R = never,
  A extends App = App,
  P extends boolean = boolean,
> = {
  readonly construct: () => Runtime<R, A>;
  readonly "~services"?: R;
  readonly "~app"?: A;
  readonly "~persists"?: P;
};
```

---

### Runtime

`type`

A constructed Runtime.

**Details**

`ready()` runs the one bootstrap: it reads storage before any actor starts. `ensureActor`
returns the one shared actor of a ref, creating it from the ref's input or restoring it.
`createActor` creates a new local actor from its input: it never persists, no ref names it, and
it lives until disposed. `disposeActor` takes a ref, a handle, or a `useActor` handle, whose
local it ends (nothing before its component attached); the view then reads the disposed snapshot
with its last props. `dispose()` keeps the scope's saved data; `dispose({ forget: true })`
deletes every record of the scope and succeeds only once the deletion landed, failing
`StorageFailure` when the store refused it. Disposal ends the core's work, interrupts every
call and waits for it, then runs a wanted forget, then releases the services, the Store among
them; a forget asked after that stage fails `StorageFailure`. A cleanup that fails rejects every
`dispose()` with `CleanupFailed`, keeping each Cause. `unsettledWrites()` lists every identity
with a write still out, for a host's `beforeunload`. `runPromise(effect, { signal })` runs a host
Effect with the app's services `R` in the Runtime's Scope, so a disposal interrupts it: it rejects
`RuntimeNotReady` before ready and `RuntimeDisposed` once disposal starts, running nothing; a
failed, defective or interrupted Effect rejects with a FlowError coded `RunFailed` keeping the
whole Cause; aborting the signal interrupts the Effect.

**Signature**

```ts
export type Runtime<R = never, A extends App = App> = {
  readonly "~app"?: A;
  readonly ready: () => Effect.Effect<void, FlowError>;
  readonly ensureActor: <D extends DefsOf<A>>(ref: ActorRef<D>) => Actor<D>;
  readonly createActor: <D extends DefsOf<A>>(machine: Machine<D>, options: {
    readonly input: Parts<D>["Input"];
    readonly props?: PropsPatchOf<D>;
  }) => LocalActor<D>;
  readonly disposeActor: <D extends DefsOf<A>>(
    actor: Actor<D> | ActorRef<D>,
  ) => void;
  readonly dispose: (options?: {
    readonly forget?: boolean;
  }) => Effect.Effect<void, FlowError>;
  unsettledWrites<Ds extends DefsOf<A> = DefsOf<A>>(...exact: [
    DefsOf<A>
  ] extends [
    Ds
  ] ? [
  ] : [
    never
  ]): ReadonlyArray<Unsettled<Ds>>;
  runPromise<A, E>(effect: Effect.Effect<A, E, R>, options?: {
    readonly signal?: AbortSignal;
  }): Promise<A>;
};
```

---

### Unsettled

`type`

One identity with writes still out, as `runtime.unsettledWrites()` lists it.

**Details**

`bound` is whether a live actor or its saved record holds the lanes; an unbound lane waits for an
adopting ensure or its owner's cancel. Each lane names its operation, its key text (none for an
unkeyed operation), its head's Attempt and its state: `Held` when its outcome is unsure,
`InFlight` for any other head (queued for its write, on the wire, or waiting to re-send).

`Ds` is the Runtime's app's definitions: each identity's machine and its lanes' operations are
one definition's.

**Signature**

```ts
export type Unsettled<Ds extends AnyDefinition =
  AnyDefinition> = Ds extends AnyDefinition
    ? UnsettledOf<Ds["id"], keyof Parts<Ds>["Operations"] & string>
    : never;
```

---

## Actors & Refs

### actorRef

`function`

Names a shared actor. Inert.

**When to use**

`actorRef(machine, value)` names a machine with `Flow.input` fields by those fields of `value`;
`actorRef(machine, "name")` names a machine with no input by a literal name.

**Details**

An actor is its machine plus its input: the input fields are encoded with their Schemas, in
field-name order, so a reorder or a field beyond the input names the same actor. The value is
checked where the ref is used: an ensure, send or dispose throws SchemaValidation naming a
field its Schema refuses.

**Signature**

```ts
declare function actorRef<D extends AnyDefinition, const N>(
  machine: Machine<D> & Shared<D>,
  nameOrValue: N & RefName<D, N>,
  options?: {
  readonly context: ContextRefs<Parts<D>["Slots"]>;
}): ActorRef<D>
```

---

### ActorRef

`type`

A shared actor's name: its machine and either the literal name of a machine with no input, or
the value that carries a machine's input fields.

**Signature**

```ts
export type ActorRef<D extends AnyDefinition = AnyDefinition> = Branded<"ref"> & {
  readonly machine: Machine<D>;
  readonly value: unknown;
  readonly context: Readonly<Record<string, ActorRef>>;
};
```

---

### Actor

`type`

A handle to an actor: it follows the identity, not the incarnation.

**Details**

`getSnapshot()` returns the actor's last published snapshot, the same object until a
publication changes it; `subscribe(listener)` is told once per such publication, and once more
at the Runtime's end. `onEmit(handlers)` adds a listener of the actor's emits, any of its own and, under each slot's
name, its fragments'; it returns the listener's stop. Listening is not a use.

**Signature**

```ts
export type Actor<D extends AnyDefinition = AnyDefinition> = {
  readonly machine: Machine<D>;
  send(event: EventOf<D>): void;
  readonly getSnapshot: () => Option.Option<Snapshot<D, "outside">>;
  readonly subscribe: (listener: () => void) => () => void;
  onEmit(handlers: EmitHandlersOf<D>): () => void;
};
```

---

### LocalActor

`type`

A handle to a local actor: an actor's handle, and `setProps(patch)`, which merges the patch
into its props when it is served, in its place among the actor's mail.

**Gotchas**

- A patch with a prop its Schema refuses throws `SchemaValidation` and sends nothing.

**Signature**

```ts
export type LocalActor<D extends AnyDefinition = AnyDefinition> = Actor<D> & {
  readonly setProps: (patch: PropsPatchOf<D>) => void;
};
```

---

### PropsPatchOf

`type`

What `setProps` takes: any of a local machine's props, each of its type, or `undefined` to
return it to its default.

**Signature**

```ts
export type PropsPatchOf<D extends AnyDefinition> = {
  readonly [K in keyof Parts<D>["Props"]]?: Parts<D>["Props"][K] | undefined;
};
```

---

## Snapshots, Guards & Timers

### check

`function`

Evaluates a public event's guards against a snapshot without mutating state or running a turn.

**Signature**

```ts
declare function check<
  D extends AnyDefinition,
  M extends "inside" | "outside" = "inside",
>(
  snapshot: Snapshot<D, M>,
  event: EventOf<D>,
): GuardOutcome
```

---

### GuardOutcome

`const` · `type`

What [`check`](#check) returns: `Allowed` when the event would select and accept a transition,
`Denied` with every declined alternative's code and context, or `Unhandled` when no handler
applies.

**Signature**

```ts
export type GuardOutcome = Data.TaggedEnum<{
  Allowed: {};
  Denied: {
    readonly reasons: ReadonlyArray<{ readonly code: string; readonly context: unknown }>;
  };
  Unhandled: {};
}>;

declare const GuardOutcome: Data.TaggedEnum.Constructor<GuardOutcome>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type GuardOutcome = Data.TaggedEnum<{
  Allowed: {};
  Denied: {
    reasons: ReadonlyArray<{
      readonly code: string;
      readonly context: unknown;
    }>;
  };
  Unhandled: {};
}>;

declare const GuardOutcome: {
  readonly Allowed: (args: void) => {
    readonly _tag: "Allowed";
  }
  readonly Denied: (args: {
    readonly reasons: ReadonlyArray<{
      readonly code: string;
      readonly context: unknown;
    }>;
  }) => {
    readonly _tag: "Denied";
    readonly reasons: ReadonlyArray<{
      readonly code: string;
      readonly context: unknown;
    }>;
  }
  readonly Unhandled: (args: void) => {
    readonly _tag: "Unhandled";
  }
  readonly $is: <Tag extends GuardOutcome["_tag"]>(
    tag: Tag,
  ) => (u: unknown) => u is Extract<GuardOutcome, { readonly _tag: Tag }>
  readonly $match: Data.TaggedEnum.Constructor<GuardOutcome>["$match"]
}
```

</details>

---

### Snapshot

`type`

What a handle shows of an identity: its leaf state, its memory and its write lanes'
rows.

**Details**

`Snapshot<D>` types `state` as the definition's leaf paths, `operations` by the definition's
operation names, `context` by its slots and `props` by its props, each absent while the actor
rests. `View` is whose
memory it shows: `"inside"`, a Story's `read(ref)`, has every field, `Flow.private` ones
included; `"outside"`, a handle's `getSnapshot()`, omits the private ones. `Snapshot` with no
definition is erased: `state` is a string and `memory` and `context` are `Values`.

**Signature**

```ts
export type Snapshot<
  D extends AnyDefinition = AnyDefinition,
  View extends "inside" | "outside" = "inside",
> = {
  readonly state: LeafState<D>;
  readonly memory: MemoryView<D, View>;
  readonly operations: SnapshotOperations<D>;
  readonly lifecycle: Lifecycle;
  readonly context: ContextOf<D>;
  readonly props: PropsOf<D>;
  readonly schedules: TimersOf<D>;
  readonly issues: ReadonlyArray<Issue>;
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type Snapshot<
  D extends AnyDefinition = AnyDefinition,
  View extends "inside" | "outside" = "inside",
> = {
  readonly "~definition"?: () => D;
  readonly state: Erased<D> extends true ? string : Parts<D>["Leaves"];
  readonly memory: Erased<D> extends true ? Values : View extends "outside" ? ShownMemory<D, Parts<D>["Outside"]> : ShownMemory<D, Parts<D>["Memory"]>;
  readonly operations: Erased<D> extends true ? Operations : ReadonlyMap<keyof Parts<D>["Operations"] & string, ReadonlyMap<string, AnyRow>> & SnapshotOperations<Parts<D>["Operations"]>;
  readonly lifecycle: Lifecycle;
  readonly context: Erased<D> extends true ? Values : Parts<D>["Context"];
  readonly props: Erased<D> extends true ? Values : Parts<D>["Props"];
  readonly issues: ReadonlyArray<Diagnostic>;
  readonly schedules: Erased<D> extends true ? Timers : TimersOf<D>;
};
```

</details>

---

### TimerView

`type`

One timer entry on a snapshot's `schedules` map: armed with its due millisecond, or paused on
hold reasons with its remaining milliseconds.

**Signature**

```ts
export type TimerView<R extends string = string> = {
  readonly dueAt: number;
} | {
  readonly left: number;
  readonly pausedBy: ReadonlyArray<R>;
};
```

---

### Timers

`type`

A snapshot's armed timers by schedule name: a keyed schedule's as a list in key order, each with
its key. A schedule with no armed timer is absent.

**Signature**

```ts
export type Timers = Readonly<Record<string, TimerView | ReadonlyArray<{
  readonly key: Values;
} & TimerView>>>;
```

---

### TimersOf

`type`

Typed view of a definition's armed timers in snapshots and rule callbacks: unkeyed schedules map
to `TimerView`, keyed ones to sorted arrays carrying each key.

**Signature**

```ts
export type TimersOf<D extends AnyDefinition> = {
  readonly [N in keyof Parts<D>["Schedules"]]?: [
    KeyOfDecl<Parts<D>["Schedules"][N]>
  ] extends [
    undefined
  ] ? TimerView<ReasonOfDecl<Parts<D>["Schedules"][N]>> : ReadonlyArray<{
    readonly key: KeyOfDecl<Parts<D>["Schedules"][N]>;
  } & TimerView<ReasonOfDecl<Parts<D>["Schedules"][N]>>>;
};
```

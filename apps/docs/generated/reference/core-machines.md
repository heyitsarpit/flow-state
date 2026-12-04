# Machines

`19 exports` · `import { ... } from "flow-state"`

Machine definitions, state transitions, fragments, rules, schedules, and Flow markers. See the [States & Events](/machines/states-and-events) guide or [API overview](/reference).

---

## Definitions & Machines

### definition

`function`

Declares a machine's structure: its states, events, memory and operations.

**When to use**

In a `*.definition.ts` file. `machine(definition, body)` then writes its handlers.

**Details**

`states` is an ordered list of leaf names and single-key compounds (`{ ON: ["PLAYING",
"PAUSED"] }`). Each memory field starts from one source: `Flow.input`, `Flow.initial`, or
absence for an optional key. Inert: it starts no actor, work, timer or storage access, and runs
no default; `operations` runs once, with the internal events' tokens.

**Gotchas**

- An invalid declaration throws one FlowError listing every violation found, in declaration
  order, each with its path.

**Signature**

```ts
declare function definition<Id extends string>(config: {
  readonly id: Id;
  readonly persist?: boolean;
  readonly states: StateTree;
  readonly events: Readonly<Record<string, EventFields>>;
  readonly internalEvents?: Readonly<Record<string, EventFields>>;
  readonly memory?: MemoryConfig;
  readonly context?: ContextConfig;
  readonly operations?: (tokens: { readonly E: EventTokens }) => OperationsMap;
  readonly schedules?: ScheduleDecls;
  readonly traits?: Readonly<Record<string, Placement>>;
  readonly emits?: EmitsConfig;
  readonly props?: PropsConfig;
}): Definition<Id>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function definition<
  const States extends StateTree,
  const Ev extends Readonly<Record<string, EventFields>>,
  const In extends Readonly<Record<string, EventFields>> = Record<never, never>,
  M extends MemoryConfig = Record<never, never>,
  O extends Readonly<Record<string, OperationsEntry<Id>>> = Record<never, never>,
  Cx extends ContextConfig = Record<never, never>,
  const Id extends string = string,
  const Sch extends ScheduleDecls = Record<never, never>,
  Tr extends Readonly<Record<string, Placed>> = Record<never, never>,
  const Em extends EmitsConfig = Record<never, never>,
  Pr extends PropsConfig = Record<never, never>,
>(
  config: DefinitionConfig<States, Ev, In, M, O, Cx, Id, Sch, Tr, Em, Pr> & DefinitionCheck<States, Id> & SlotCheck<SlotsOf<States, Tr>, MemoryOf<M>> & DefinitionFillsCheck<FlatOperations<O>, MemoryOf<M>>,
): Definition<States, Ev, In, M, FlatOps<O>, Cx, Id, Sch, Tr, false, Em, Pr>
```

</details>

---

### machine

`function`

Compiles a definition and its handlers into a Machine.

**When to use**

In a `*.machine.ts` file. The body runs exactly once with `{ S, E, O, C }` and returns static
configuration that mirrors the definition's tree: the root's and each compound's default direct
child, and each state's handlers, schedules and `onContext` reactions.

**Details**

The active leaf's handlers are tried first, then each ancestor's, then the root's. A compound
target enters its default leaf; `S.X.history` enters X's last active child, else its default.

`C.slot.change({ when, event })` turns a change of a context slot's value into one of the
machine's events, `E.X` or `E.X.from((value) => payload)`; `when(current, previous, { memory })`
may decline it. Guards, targets and memory updates stay in that event's `on` handler.

**Gotchas**

- An invalid body does not throw: the machine is `Refused` with every violation found, in walk
  order, each with its path, and starting a Runtime of its app raises them with every other
  machine's.

**Signature**

```ts
declare function machine<D extends AnyDefinition>(
  definition: D,
  body: (tokens: BodyTokens<D>) => MachineBody<D>,
): Machine<D, never, true>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function machine<
  D extends AnyDefinition,
  B extends MachineBody<D> = MachineBody<D>,
>(
  definition: D,
  body: BodyOf<NoInfer<D>, B>,
): Machine<D, never, true>
```

</details>

---

### Flow

`namespace`

Flow's markers for definitions and schedules.

**When to use**

- `Flow.initial(schema, value)`: a memory field that starts at a constant.
- `Flow.input(schema)`: a memory field the creator supplies; read-only afterwards.
- `Flow.private(field)`: a memory field kept from outside snapshots, or an event field redacted
  from exported evidence.
- `Flow.uncertain(fields)`: an internal event an operation's unknown ending maps to.
- `Flow.entry`: in a schedule's `armOn`, arm it on its state's entry too.
- `Flow.context(X.M.field)`: a context slot that passes a provider's public memory field
  through; `Flow.context(X.S.STATE)` reads whether the provider is in a state, and
  `Flow.context(X.state)` its state's name. `Flow.context(Schema, { reads, select })` derives a
  value from several reads of one provider, recomputed only when one of them changed.

**Gotchas**

- Every read of one slot comes from one provider: a type error, and a construction error past
  the types. Values from two machines need two slots.
- `Flow.initial` takes a constant, never a function: a value other fields determine is derived
  where it is read, or taken as an input.

**Signature**

```ts
declare namespace Flow {
  export const initial: <S extends Plain>(
    schema: S,
    value: S["Type"],
  ) => Initial<S>
  export const input: <S extends Plain>(schema: S) => Input<S>
  export const private: <F>(field: F) => Private<F>
  export const uncertain: <F extends Fields>(fields: F) => Uncertain<F>
  export const context: (
    tokenOrSchema: Token | Schema,
    spec?: ContextSpec,
  ) => ContextSlot
  export const state: <C, T>(
    children: C,
    options: { readonly traits: T },
  ) => PlacedState<C, T>
  export const exit: <F extends Fields>(fields: F) => Exit<F>
  export const callback: <F extends Fields>(fields: F) => Callback<F>
  export const guard: <F extends Fields>(fields: F) => GuardPort<F>
  export const optional: (port: Callback | GuardPort) => OptionalPort
  export const entry: Entry
  export const ignore: Ignore
  export type Unknown = Data.TaggedEnum<{ ... }>
  export type NotSent = { readonly _tag: NotSentTag }
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare namespace Flow {
  export type Unknown = Data.TaggedEnum<{
    Outcome: {
      error: unknown;
    };
    StillUnknown: {
      failure: unknown;
    };
    Defect: {
      cause: Cause.Cause<unknown>;
    };
    Cancelled: {};
    Restored: {};
    Interrupted: {};
    StorageFailure: {};
    Disposed: {};
    Abandoned: {};
  }>;
  export type NotSent = {
    readonly _tag: "Cancelled";
  } | {
    readonly _tag: "Disposed";
  } | {
    readonly _tag: "NoPersistence";
  } | {
    readonly _tag: "Rejected";
  } | {
    readonly _tag: "Restored";
  } | {
    readonly _tag: "StorageFailure";
  } | {
    readonly _tag: "Unencodable";
  };
  export type Ignore = Branded<"ignore">;
  export const initial: <S extends Plain>(
    schema: S,
    value: S["Type"],
  ) => Initial<S>
  export const input: <S extends Plain>(schema: S) => Input<S>
  export const private: <F extends Initial | OptionalField | Plain>(
    field: F,
  ) => Private<F>
  export const uncertain: <const F extends Fields>(fields: F) => Uncertain<F>
  export const entry: Entry
  export const context: <
    V,
    Id extends string,
    P,
  >(
    token: MemoryToken<V, Id, P>,
  ) => ContextSlot<V, P>
  export const context: <
    L extends string,
    Id extends string,
    P,
  >(
    token: StateNameToken<L, Id, P>,
  ) => ContextSlot<L, P>
  export const context: <Id extends string, P>(
    token: StateToken<string, Id, string, string, P>,
  ) => ContextSlot<boolean, P>
  export const context: <
    V,
    I,
    const R extends Readonly<Record<string, ReadToken>>,
  >(schema: Schema.Codec<V, I>, spec: {
    readonly reads: R & OneProvider<R>;
    readonly select: (values: ReadValues<R>) => NoInfer<V>;
  }) => ContextSlot<V, ProviderOfRead<R[keyof R]>>
  export const state: <
    const C,
    const T extends Readonly<Record<string, Placed>>,
  >(children: C, options: {
    readonly traits: T;
  }) => PlacedState<C, T>
  export const exit: <const F extends Fields>(fields: F) => Exit<F>
  export const callback: <const F extends Fields>(fields: F) => Callback<F>
  export const guard: <const F extends Fields>(fields: F) => GuardPort<F>
  export const optional: <F extends Fields>(
    port: Callback<F>,
  ) => OptionalCallback<F>
  export const optional: <F extends Fields>(
    port: GuardPort<F>,
  ) => OptionalGuard<F>
  export const ignore: Ignore
  export const NotSent: Schema.TaggedUnion<{
    readonly Cancelled: Schema.TaggedStruct<"Cancelled", {}>;
    readonly Disposed: Schema.TaggedStruct<"Disposed", {}>;
    readonly NoPersistence: Schema.TaggedStruct<"NoPersistence", {}>;
    readonly Rejected: Schema.TaggedStruct<"Rejected", {}>;
    readonly Restored: Schema.TaggedStruct<"Restored", {}>;
    readonly StorageFailure: Schema.TaggedStruct<"StorageFailure", {}>;
    readonly Unencodable: Schema.TaggedStruct<"Unencodable", {}>;
  }>
  export const Unknown: Schema.TaggedUnion<{
    readonly Abandoned: Schema.TaggedStruct<"Abandoned", {}>;
    readonly Cancelled: Schema.TaggedStruct<"Cancelled", {}>;
    readonly Defect: Schema.TaggedStruct<"Defect", {
      cause: Schema.Cause<Schema.Unknown, Schema.Unknown>;
    }>;
    readonly Disposed: Schema.TaggedStruct<"Disposed", {}>;
    readonly Interrupted: Schema.TaggedStruct<"Interrupted", {}>;
    readonly Outcome: Schema.TaggedStruct<"Outcome", {
      error: Schema.Unknown;
    }>;
    readonly Restored: Schema.TaggedStruct<"Restored", {}>;
    readonly StillUnknown: Schema.TaggedStruct<"StillUnknown", {
      failure: Schema.Unknown;
    }>;
    readonly StorageFailure: Schema.TaggedStruct<"StorageFailure", {}>;
  }>
}
```

</details>

#### Flow.Unknown

`type`

The eight ways a write's outcome can be uncertain.

**Signature**

```ts
export type Unknown = Data.TaggedEnum<{
  Outcome: {
    error: unknown;
  };
  StillUnknown: {
    failure: unknown;
  };
  Defect: {
    cause: Cause.Cause<unknown>;
  };
  Cancelled: {};
  Restored: {};
  Interrupted: {};
  StorageFailure: {};
  Disposed: {};
  Abandoned: {};
}>;
```

#### Flow.NotSent

`type`

The ways a commit ends without being sent.

**Signature**

```ts
export type NotSent = {
  readonly _tag: "Cancelled";
} | {
  readonly _tag: "Disposed";
} | {
  readonly _tag: "NoPersistence";
} | {
  readonly _tag: "Rejected";
} | {
  readonly _tag: "Restored";
} | {
  readonly _tag: "StorageFailure";
} | {
  readonly _tag: "Unencodable";
};
```

#### Flow.Ignore

`type`

Marker ignoring an ending (`Flow.ignore`).

**Signature**

```ts
export type Ignore = Branded<"ignore">;
```

---

### send

`function`

Sends a public event to another actor, as a later turn of the target. Inert.

**When to use**

A rare escape hatch, as XState's `sendTo`: one actor tells another to act. Prefer context, a
provider the other actor reads, when the other actor only needs to see a value.

**Details**

`send(to, event)` captures its callbacks and reads neither; the turn calls them with its memory
after the update and its event. `to` returns the target's ref; the event is the target's own
token mapped from that input (`Target.E.X.from(f)`), a constant (`Target.E.X(payload)`), or a
callback returning the event. When the turn runs, the ref must name an actor and the event pass
the target's event check, as a handle's `send` does, or the sender's turn is refused.

The event is delivered after the sender's turn commits, by the target's state: a live actor gets
it, an ended persisted one is restored from its record first, and a send never creates an actor
or counts as a use of one. A target with no actor is reported on the sender as
`SendTargetAbsent` evidence, and the sender's turn stands. Several sends keep their order.

**Gotchas**

- The sends one admitted event's turns make are counted, follow-ups included, and so are the
  sends of every `onContext` turn its context updates reach; the turn that would pass
  `RuntimeDefaults.loopGuard` is refused `InvalidTurn`, naming the admitted event. Context
  updates and their `onContext` events never count.
- Two machines that send to each other import each other's Machine: annotate one as
  `const AMachine: Machine<typeof A> = machine(A, ...)` so TypeScript can type the cycle.

**Signature**

```ts
declare function send<
  M,
  P,
  D extends AnyDefinition,
>(
  to: (input: NoInfer<SendArg<M, P>>) => ActorRef<D>,
  event: NoInfer<SendEvent<SendArg<M, P>, D>>,
): SendToken<M, P>
```

**Example**

```ts
on: {
  Confirm: {
    actions: [
      send(
        ({ memory }) => actorRef(AccountMachine, { accountId: memory.payee }),
        Account.E.Credit.from(({ memory }) => ({ cents: memory.cents })),
      ),
    ],
  },
}
```

---

### Definition

`type`

A definition: a machine's structure, before its handlers.

**Details**

`Event`, `State`, `Input`, `Memory` and `Snapshot` are its Schemas: `Event` decodes its public
envelopes, `State` its leaf paths, `Input` what a creator supplies, `Memory` the whole memory and
`Snapshot` an outside snapshot's state and memory, without the `Flow.private` fields.

The declaration itself stays off the face: its states are read through `S`, its events through
`E` and `Event`, its memory through `M` and `Memory`, its operations through `O`.

`M`, `S` and `state` are what another definition's context slots read: `M` has one token per
public memory field (a `Flow.private` field has none), `S` each state, true while the actor is in
it or below it, and `state` the current state's name. A slot's value passes through its Schema's
JSON form once, so a consumer reads, saves and compares the same value live and after a reload.

```ts
context: { user: Flow.context(Session.M.user), signedIn: Flow.context(Session.S.SIGNED_IN) }
```

**Signature**

```ts
export type Definition<Id extends string = string> = {
  readonly id: Id;
  readonly persist: boolean;
  readonly M: MemoryTokens;
  readonly state: StateNameToken;
  readonly S: StateTokens & { readonly root: RootToken };
  readonly E: EventTokens;
  readonly O: OperationHandles;
  readonly Event: Schema.Codec<PublicEvent>;
  readonly State: Schema.Codec<LeafState, string>;
  readonly Input: Schema.Codec<Input>;
  readonly Memory: Schema.Codec<Memory>;
  readonly Snapshot: Schema.Codec<OutsideSnapshot>;
  readonly Emits: EmitsSchemas;
  readonly Props: Schema.Struct<PropsConfig>;
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type Definition<
  States extends StateTree = StateTree,
  Ev extends Readonly<Record<string, EventFields>> = Readonly<Record<string, EventFields>>,
  In extends Readonly<Record<string, EventFields>> = Readonly<Record<string, EventFields>>,
  M extends MemoryConfig = MemoryConfig,
  O extends Readonly<Record<string, Bound>> = Readonly<Record<string, Bound>>,
  Cx extends ContextConfig = ContextConfig,
  Id extends string = string,
  Sch extends ScheduleDecls = ScheduleDecls,
  Tr extends Readonly<Record<string, Placed>> = Record<never, never>,
  Fragment extends boolean = false,
  Em extends EmitsConfig = Record<never, never>,
  Pr extends PropsConfig = Record<never, never>,
> = Branded<"definition"> & {
  readonly [Declared]: Declaration<States, Ev, In, M, O, Cx, Sch, Em, Pr> & {
    readonly traits: Tr;
    readonly fragment: Fragment;
  };
  readonly id: Id;
  readonly persist: boolean;
  readonly M: {
    readonly [K in keyof OutsideOf<M> & string]-?: MemoryToken<OutsideOf<M>[K], Id, ProvidedBy<States, M>>;
  };
  readonly state: StateNameToken<LeavesOf<States>, Id, ProvidedBy<States, M>>;
  readonly S: StateTokens<
    States,
    "",
    Id,
    LeavesOf<States>,
    ProvidedBy<States, M>,
  > & {
    readonly root: RootToken<LeavesOf<States>, NamesOf<States>>;
  };
  readonly E: Tokens<Ev & In, Id> & RaiseFamilies<SlotsOf<States, Tr>, MemoryOf<M>, Id>;
  readonly O: Handles<O, MemoryOf<M>, Id, LeavesOf<States>, Partial<ContextOf<Cx>>>;
  readonly Event: Schema.Codec<{
    readonly [K in keyof Ev & string]: Envelope<K, PayloadOf<Ev[K]>>;
  }[keyof Ev & string], EventEncodedOf<Ev>>;
  readonly State: Schema.Codec<LeavesOf<States>, string>;
  readonly Input: Schema.Codec<InputOf<M>, InputEncodedOf<M>>;
  readonly Memory: Schema.Codec<MemoryOf<M>, MemoryEncodedOf<M>>;
  readonly Snapshot: Schema.Codec<{
    readonly state: LeavesOf<States>;
    readonly memory: OutsideOf<M>;
  }, {
    readonly state: LeavesOf<States>;
    readonly memory: OutsideEncodedOf<M>;
  }>;
  readonly Emits: {
    readonly [K in keyof Em]: Schema.Struct<Em[K]>;
  };
  readonly Props: Schema.Struct<Pr>;
};
```

</details>

---

### Machine

`type`

A compiled machine: its definition; its Compiled, which holds the body's callbacks, is kept for
the core off its face. A bare machine from `machine()` (`Bare = true`) exposes `.rules(build)`
once to attach rules (`Machine<D, N, false>`); both assign to `Machine<D>`.

**Signature**

```ts
export type Machine<D extends AnyDefinition = AnyDefinition> = {
  readonly definition: D;
  readonly rules: MachineRules<D>;
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type Machine<
  D extends AnyDefinition = AnyDefinition,
  N extends string = never,
  Bare extends boolean = false,
> = Branded<"machine"> & {
  readonly definition: D;
  readonly rules: [
    Bare
  ] extends [
    true
  ] ? {
    <const I extends string = never, const T extends string = never>(build: (tokens: MachineRuleTokens<D>) => MachineRulesResult<D, I, T>): Machine<D, I | T>;
    <N2 extends string = never>(shared: RulesBuild<D, N2>): Machine<D, N2>;
  } : {
    readonly [K in N]: RuleToken<`${D["id"]}.${K}`>;
  };
};
```

</details>

---

### BodyTokens

`type`

The tokens a machine body receives: the definition's `S`, `E` and `O`; `C` and `P`, its context
slots' and props' change reactions; and `emits`, its emit tokens.

**When to use**

To type a helper written apart from its `machine(definition, body)` call that takes the body's
tokens, such as one that builds an action several handlers share.

```ts
const releaseHold = ({ O }: Flow.BodyTokens<typeof Pay>) =>
  O.void.commit(({ memory }) => ({ intentId: memory.intentId }))
```

**Signature**

```ts
export type BodyTokens<D extends AnyDefinition> = {
  readonly S: D["S"];
  readonly E: D["E"];
  readonly O: D["O"];
  readonly C: ContextTokens<Parts<D>["Slots"], Parts<D>["Memory"], Parts<D>["Id"]>;
  readonly P: PropTokens<Parts<D>["Props"], Parts<D>["Memory"], Parts<D>["Id"]>;
  readonly emits: EmitTokens<Parts<D>["Emits"], Parts<D>["Memory"], Parts<D>["Reads"], Parts<D>["Id"]>;
};
```

---

### ScheduleDecl

`type`

One schedule as its definition declares it: the fields of its key when it has a timer per key,
the reasons that pause it, and the Schema of its `restartOn` selection. `{}` declares a plain
schedule.

**Signature**

```ts
export type ScheduleDecl = {
  readonly key?: Fields;
  readonly pausedBy?: ReadonlyArray<string>;
  readonly restartOn?: Plain;
};
```

---

### ScheduleDecls

`type`

A definition's schedules, by name.

**Signature**

```ts
export type ScheduleDecls = Readonly<Record<string, ScheduleDecl>>;
```

---

## Composition & Fragments

### trait

`function`

Declares a trait: a fragment of memory and handlers placed on a machine's root or on a state,
one instance, or one copy per entry of a host list with `.each`.

**When to use**

For state a host repeats or several hosts share: a host places it in `traits` (`F`, `F.each`,
`F.resumable()`, `F.resetOn(Schema)`), raises its `hostEvents` and `events` with `E.slot.X`,
fills its `Flow.input` fields with `input` and hears its callbacks.

**Details**

Its face is a definition's: `M`, `S`, `E`, `O` and the `Event`, `State`, `Input` and `Memory`
Schemas, so a helper is typed with `typeof Trait.Memory.Type`; `callbacks` names its ports.

**Signature**

```ts
declare function trait<Id extends string>(
  config: {
    readonly id: Id;
    readonly hostEvents?: Readonly<Record<string, EventFields>>;
    readonly events?: Readonly<Record<string, EventFields>>;
    readonly internalEvents?: Readonly<Record<string, EventFields>>;
    readonly memory?: MemoryConfig;
    readonly operations?: (tokens: { readonly E: EventTokens }) => OperationsMap;
    readonly schedules?: ScheduleDecls;
    readonly callbacks?: Readonly<Record<string, Callback | OptionalCallback>>;
    readonly guards?: Readonly<Record<string, GuardPort | OptionalGuard>>;
    readonly traits?: Readonly<Record<string, Placement>>;
    readonly emits?: EmitsConfig;
  },
  body: (tokens: FragmentTokens) => FragmentBody,
): Trait<Id>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function trait<
  const Hosted extends Events = Empty,
  const Ev extends Events = Empty,
  const In extends Events = Empty,
  M extends MemoryConfig = Empty,
  O extends OperationsOf<Id> = Empty,
  const Id extends string = string,
  const Sch extends ScheduleDecls = Empty,
  const Cb extends Ports<Callback | OptionalCallback> = Empty,
  Tr extends Readonly<Record<string, Placed>> = Empty,
  const Em extends EmitsConfig = Empty,
  const G extends Ports<GuardPort | OptionalGuard> = Empty,
  D extends AnyDefinition = TraitDefinition<Hosted & Ev, In, M, O, Id, Sch, Tr, Em>,
  B extends FragmentBody<D> = FragmentBody<D>,
>(
  config: SharedConfig<Hosted, Ev, In, M, O, Id, Sch, Cb, Tr, Em, G>,
  body: BodyOf<NoInfer<D>, Empty, NoInfer<Cb>, B, NoInfer<G>>,
): Trait<Hosted & Ev, In, M, O, Id, Sch, Cb, Tr, Em, G, never, true>
```

</details>

---

### subroutine

`function`

Declares a subroutine: a fragment that is a state, with its own states, entered at its default
and left by its exits.

**When to use**

For a step a host goes into and comes out of with an answer: a host places it as a state
(`{ CHALLENGE: Subroutine }`), fills its `input`, its `callbacks` and one handler per exit.

**Details**

Its face is a definition's, with `exits` and `callbacks` tokens beside `S`, `E` and `O`. An
exit is a target as a state is: a bare `exits.X` wherever a bare `S.X` works, `exits.X.from(f)`
for its payload.

**Signature**

```ts
declare function subroutine<Id extends string>(
  config: {
    readonly id: Id;
    readonly states?: StateTree;
    readonly default?: string;
    readonly hostEvents?: Readonly<Record<string, EventFields>>;
    readonly events?: Readonly<Record<string, EventFields>>;
    readonly internalEvents?: Readonly<Record<string, EventFields>>;
    readonly exits?: Readonly<Record<string, Exit>>;
    readonly callbacks?: Readonly<Record<string, Callback | OptionalCallback>>;
    readonly guards?: Readonly<Record<string, GuardPort | OptionalGuard>>;
    readonly memory?: MemoryConfig;
    readonly operations?: (tokens: { readonly E: EventTokens }) => OperationsMap;
    readonly schedules?: ScheduleDecls;
    readonly traits?: Readonly<Record<string, Placement>>;
    readonly emits?: EmitsConfig;
  },
  body: (tokens: FragmentTokens) => FragmentBody,
): Subroutine<Id>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function subroutine<const States extends StateTree = readonly [
], const Hosted extends Events = Empty, const Ev extends Events = Empty, const In extends Events = Empty, M extends MemoryConfig = Empty, O extends OperationsOf<Id> = Empty, const Id extends string = string, const Sch extends ScheduleDecls = Empty, const Ex extends Ports<Exit> = Empty, const Cb extends Ports<Callback | OptionalCallback> = Empty, Tr extends Readonly<Record<string, Placed>> = Empty, const Em extends EmitsConfig = Empty, const G extends Ports<GuardPort | OptionalGuard> = Empty, D extends AnyDefinition = SubroutineDefinition<States, Hosted & Ev, In, M, O, Id, Sch, Tr, Em>, B extends FragmentBody<D> = FragmentBody<D>>(config: SharedConfig<Hosted, Ev, In, M, O, Id, Sch, Cb, Tr, Em, G> & {
  readonly states?: States;
  readonly default?: NamesOf<States>;
  readonly exits?: Ex;
}, body: BodyOf<NoInfer<D>, NoInfer<Ex>, NoInfer<Cb>, B, NoInfer<G>>): Subroutine<States, Hosted & Ev, In, M, O, Id, Sch, Ex, Cb, Tr, Em, G, never, true>
```

</details>

---

### Trait

`type`

A trait (`trait(config, body)`): a fragment of memory and handlers placed on a root or a state.

**Signature**

```ts
export type Trait<Id extends string = string> = {
  readonly id: Id;
  readonly M: MemoryTokens;
  readonly S: StateTokens;
  readonly E: EventTokens;
  readonly O: OperationHandles;
  readonly callbacks: PortTokens;
  readonly guards: GuardTokens;
  readonly each: (spec: EachOf) => Placement;
  readonly resumable: () => Placement;
  readonly resetOn: <S extends Plain>(schema: S) => Placement;
  readonly rules: (build: RulesBuildFn) => Trait<Id>;
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type Trait<
  Hosted extends Events = Events,
  In extends Events = Events,
  M extends MemoryConfig = MemoryConfig,
  O extends Readonly<Record<string, Bound>> = Readonly<Record<string, Bound>>,
  Id extends string = string,
  Sch extends ScheduleDecls = ScheduleDecls,
  Cb extends Readonly<Record<string, Callback | OptionalCallback>> = Empty,
  Tr extends Readonly<Record<string, Placed>> = Empty,
  Em extends EmitsConfig = Empty,
  G extends Readonly<Record<string, GuardPort | OptionalGuard>> = Empty,
  N extends string = never,
  Bare extends boolean = false,
> = Branded<"fragment"> & Pick<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"], Extract<SharedDefinitionKey, keyof {
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]>> & {
  readonly "~fragment"?: {
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
};
  readonly exits: PortTokens<"exitTo", {
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}["exits"], MemoryOfDefinition<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]>, IdOf<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}>>;
  readonly callbacks: PortTokens<"notify", {
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}["callbacks"], MemoryOfDefinition<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]>, IdOf<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}>>;
  readonly guards: GuardTokens<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}["guards"], MemoryOfDefinition<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]>, IdOf<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}>>;
  readonly each: <
    const Of extends string,
    const By extends string = never,
  >(
    spec: {
    readonly of: Of;
    readonly by?: By;
    readonly max: number;
  }) => Placement<Fragment<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}, N, Bare>, EachOf<Of, By>>;
  readonly resumable: () => Placement<Fragment<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}, N, Bare>>;
  readonly resetOn: <S extends Plain>(schema: S) => Placement<Fragment<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}, N, Bare>, never, S["Type"]>;
  readonly rules: [
    Bare
  ] extends [
    true
  ] ? <
    const I extends string = never,
    const T extends string = never,
  >(build: (tokens: {
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}["kind"] extends "trait" ? TraitRuleTokens<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]> : SubroutineRuleTokens<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]>) => FragmentRulesResult<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}, I, T>) => Fragment<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}, I | T> : {
    readonly [K in N]: RuleToken<`${IdOf<{
  readonly kind: "trait";
  readonly definition: Definition<readonly [
  ], Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Empty;
  readonly callbacks: Cb;
  readonly guards: G;
}>}.${K}`>;
  };
};
```

</details>

---

### Subroutine

`type`

A subroutine (`subroutine(config, body)`): a fragment that is a state, with its own states, left
by its exits.

**Signature**

```ts
export type Subroutine<Id extends string = string> = {
  readonly id: Id;
  readonly M: MemoryTokens;
  readonly S: StateTokens;
  readonly E: EventTokens;
  readonly O: OperationHandles;
  readonly exits: PortTokens;
  readonly callbacks: PortTokens;
  readonly guards: GuardTokens;
  readonly each: (spec: EachOf) => Placement;
  readonly resumable: () => Placement;
  readonly resetOn: <S extends Plain>(schema: S) => Placement;
  readonly rules: (build: RulesBuildFn) => Subroutine<Id>;
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type Subroutine<
  States extends StateTree = StateTree,
  Hosted extends Events = Events,
  In extends Events = Events,
  M extends MemoryConfig = MemoryConfig,
  O extends Readonly<Record<string, Bound>> = Readonly<Record<string, Bound>>,
  Id extends string = string,
  Sch extends ScheduleDecls = ScheduleDecls,
  Ex extends Readonly<Record<string, Exit>> = Empty,
  Cb extends Readonly<Record<string, Callback | OptionalCallback>> = Empty,
  Tr extends Readonly<Record<string, Placed>> = Empty,
  Em extends EmitsConfig = Empty,
  G extends Readonly<Record<string, GuardPort | OptionalGuard>> = Empty,
  N extends string = never,
  Bare extends boolean = false,
> = Branded<"fragment"> & Pick<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"], Extract<SharedDefinitionKey, keyof {
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]>> & {
  readonly "~fragment"?: {
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
};
  readonly exits: PortTokens<"exitTo", {
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}["exits"], MemoryOfDefinition<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]>, IdOf<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}>>;
  readonly callbacks: PortTokens<"notify", {
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}["callbacks"], MemoryOfDefinition<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]>, IdOf<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}>>;
  readonly guards: GuardTokens<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}["guards"], MemoryOfDefinition<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]>, IdOf<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}>>;
  readonly each: <
    const Of extends string,
    const By extends string = never,
  >(
    spec: {
    readonly of: Of;
    readonly by?: By;
    readonly max: number;
  }) => Placement<Fragment<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}, N, Bare>, EachOf<Of, By>>;
  readonly resumable: () => Placement<Fragment<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}, N, Bare>>;
  readonly resetOn: <S extends Plain>(schema: S) => Placement<Fragment<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}, N, Bare>, never, S["Type"]>;
  readonly rules: [
    Bare
  ] extends [
    true
  ] ? <
    const I extends string = never,
    const T extends string = never,
  >(build: (tokens: {
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}["kind"] extends "trait" ? TraitRuleTokens<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]> : SubroutineRuleTokens<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}["definition"]>) => FragmentRulesResult<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}, I, T>) => Fragment<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}, I | T> : {
    readonly [K in N]: RuleToken<`${IdOf<{
  readonly kind: "subroutine";
  readonly definition: Definition<States, Hosted, In, M, O, Empty, Id, Sch, Tr, true, Em>;
  readonly hosted: Hosted;
  readonly exits: Ex;
  readonly callbacks: Cb;
  readonly guards: G;
}>}.${K}`>;
  };
};
```

</details>

---

### Placement

`type`

A fragment placed with options (`F.each(spec)`, `F.resumable()`, `F.resetOn(Schema)`): `Each` its
copies' spec (`never` for one instance) and `R` the value its reset is selected as (`never` for
none).

**Signature**

```ts
export type Placement<F, Each = never, R = never> = Branded<"placement"> & {
  readonly "~placed"?: {
    readonly fragment: F;
    readonly each: Each;
    readonly reset: R;
  };
  readonly resumable: () => Placement<F, Each, R>;
} & ([
  Each
] extends [
  never
] ? {
  readonly resetOn: <S extends Plain>(
    schema: S,
  ) => Placement<F, never, S["Type"]>;
} : Empty);
```

---

### EachOf

`type`

How copies of a fragment are placed, as its `.each` names them: the host's memory field `Of`
and the entry's key field `By`.

**Signature**

```ts
export type EachOf<Of extends string = string, By extends string = string> = {
  readonly of: Of;
  readonly by: By;
};
```

---

## Rules & Invariants

### rules

`function`

Builds typed, reusable rules bound to one `Definition` or `Machine`, attachable via `.rules(shared)`.

**When to use**

Extract rule definitions shared across several machines constructed from one definition so each
machine reports identical rules without duplication (`RulesDiffer` stays satisfied).

**Gotchas**

- Attaching the resulting build to a machine of any other definition fails type checking and
  produces `RulesWrongSubject` at construction.

**Signature**

```ts
declare function rules<D extends AnyDefinition>(
  source: D | Machine<D>,
  build: (tokens: MachineRuleTokens<D>) => MachineRulesResult<D>,
): RulesBuild<D>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function rules<
  D extends AnyDefinition,
  const I extends string = never,
  const T extends string = never,
>(
  source: D,
  build: (tokens: MachineRuleTokens<D>) => MachineRulesResult<D, I, T>,
): RulesBuild<D, I | T>

declare function rules<
  D extends AnyDefinition,
  const I extends string = never,
  const T extends string = never,
>(
  source: Branded<"machine"> & {
  readonly definition: D;
}, build: (tokens: MachineRuleTokens<D>) => MachineRulesResult<D, I, T>): RulesBuild<D, I | T>
```

</details>

---

### deny

`function`

A guard's refusal with a literal code.

**When to use**

Return it from a guard that declines: `memory.ready || deny("NotReady")`.

**Signature**

```ts
declare function deny(code: string): Denial
```

---

### RuleToken

`type`

Branded identifier token for one declared machine or fragment rule (`Machine.rules.<Name>`).

**When to use**

Pass `RuleToken` values to `story.rules({ expectBroken, off })` or `verdictOf` to expect or
silence declared rules with compile-time ownership checks.

**Signature**

```ts
export type RuleToken<Id extends string = string> = Branded<"rule"> & {
  readonly "~rule": Id;
};
```

---

### Denial

`type`

A guard's refusal: a literal code (`deny`).

**Signature**

```ts
export type Denial = {
  readonly _tag: "Flow/Denial";
  readonly code: string;
};
```

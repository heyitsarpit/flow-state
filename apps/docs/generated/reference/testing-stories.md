# Stories & Config

`55 exports` · `import { ... } from "flow-state/testing"`

Declarative Stories, reload forks, multi-tab primitives, project config, and store contracts. See the [Stories & Fakes](/testing/stories-and-fakes) guide or [API overview](/reference).

---

## Stories & Reloads

### Story

`const` · `type`

A scripted run of an app over fakes: inert data until `run()`. Each step word returns a new
Story with one more step; `Names` are its checkpoints' names.

Scripts runs of an app as data.

**When to use**

Write what a user, the network and storage do as chained steps over the app's own setup, then
read what the run recorded through its checkpoints and evidence.

**Details**

`Story.app(setup, { id, fixtures, world, runRules })` takes the app's `runtimeSetup`; the fixtures replace
its services, and must provide every service its contracts list, each once. `world` words apply
before the tab first opens. `run()` drives the real Runtime in one tab, `main`: Effect's
scheduler over a task list drained after every step, and Effect's `TestClock`, so time moves only
on `advance`. `reload` abandons the tab's open and boots its next one over the same store and fake
servers, at the same time, and ensures again every actor the Story still uses; `reload({ reattach: false })`
ensures none, so only what the boot itself wakes is live. A store write still held at a reload
aborts with its tab; `reload({ inflight: "land" })` lands every held write as the old tab dies,
unheard, as a transaction that commits just before its tab is killed. `hide` hides the tab's
page, as a visibilitychange to hidden or a pagehide does, and `show` shows it again; a reload
opens the page shown. `steps` is the Story as
data, and `run({ steps })` runs the same subject over another step array.

**Gotchas**

- A failed rule verdict rejects `run()` with `StoryFailed` carrying both `{ verdict, run }`; a
  fault of the script (a release with nothing held, a hold/drop/refuse never used, a repeated
  checkpoint name, a handler or control that throws, a tab that does not boot or stays busy, a
  Runtime step after `disposeRuntime`) rejects with `StoryScriptFault`.
- A fixture must not resume a fiber from a host Promise: a run never yields to the host.
- Not built yet: `advance({ next: { key } })`, `Story.machine`'s `context` option and
  `setContext` throw defects when used.

**Signature**

```ts
declare const Story: {
  readonly app: <R, A extends App>(
    setup: RuntimeSetup<R, A>,
    options: {
      readonly id: string;
      readonly fixtures: ReadonlyArray<Fixture>;
      readonly runRules: ReadonlyArray<Rule>;
      readonly world?: ReadonlyArray<WorldWord | StreamWord>;
    },
  ) => Story<never, DefsOf<A>, RuleIdsOfApp<A>>;

  readonly machine: <D extends AnyDefinition>(
    machine: Machine<D>,
    options: MachineOptions<D>,
  ) => MachineStory<never, D>;

  readonly fragment: <F extends Trait | Subroutine>(
    fragment: F,
    options: {
      readonly id: string;
      readonly runRules: ReadonlyArray<Rule>;
    },
  ) => FragmentStory<F>;
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export interface Story<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  RuleIds extends string = never,
> extends ActorWords<Story<Names, Ds, RuleIds>, Ds> {
  readonly [StoryId]: string;
  readonly [SubjectId]: Subject;
  readonly id: string;
  readonly steps: Steps<Names>;
  readonly rules: (
    options: StoryRulesOptions<RuleIds>,
  ) => Story<Names, Ds, RuleIds>;
  readonly disposeRuntime: (options?: {
    readonly forget?: true;
  }) => Story<Names, Ds, RuleIds>;
  readonly world: (
    ...words: ReadonlyArray<WorldWord | StreamWord>,
  ) => Story<Names, Ds, RuleIds>;
  advance(duration: Duration.Input): Story<Names, Ds, RuleIds>;
  advance(duration: Duration.Input, options: {
    readonly suspended: true;
  }): Story<Names, Ds, RuleIds>;
  advance(target: {
    readonly to: number;
  }): Story<Names, Ds, RuleIds>;
  advance(target: {
    readonly next: DeadlineAddress<Ds>;
  }): Story<Names, Ds, RuleIds>;
  together(
    build: (inputs: Together<Ds>) => Together<Ds>,
  ): Story<Names, Ds, RuleIds>;
  readonly reload: {
    (options?: ReloadOptions): Story<Names, Ds, RuleIds>;
    (tab?: Tab, options?: ReloadOptions): Story<Names, Ds, RuleIds>;
  };
  readonly closeTab: {
    (options?: Death): Story<Names, Ds, RuleIds>;
    (tab?: Tab, options?: Death): Story<Names, Ds, RuleIds>;
  };
  readonly hide: {
    (transition?: PageTransition): Story<Names, Ds, RuleIds>;
    (tab?: Tab, transition?: PageTransition): Story<Names, Ds, RuleIds>;
  };
  readonly show: {
    (transition?: PageTransition): Story<Names, Ds, RuleIds>;
    (tab?: Tab, transition?: PageTransition): Story<Names, Ds, RuleIds>;
  };
  readonly freeze: (tab?: Tab) => Story<Names, Ds, RuleIds>;
  readonly resume: (tab?: Tab) => Story<Names, Ds, RuleIds>;
  readonly openTab: <N extends string = never>(
    tab: Tab,
    build: (scope: TabScope<never, Ds>) => TabScope<N, Ds>,
  ) => Story<Names | N, Ds, RuleIds>;
  readonly inTab: <N extends string = never>(
    tab: Tab,
    build: (scope: TabScope<never, Ds>) => TabScope<N, Ds>,
  ) => Story<Names | N, Ds, RuleIds>;
  render(element: ReactElement): Story<Names, Ds, RuleIds>;
  render(
    element: ReactElement,
    options: RenderOptions,
  ): Story<Names, Ds, RuleIds>;
  checkpoint<N extends string>(
    name: N & NewName<N, Names>,
    options?: CheckpointAt<Ds>,
  ): Story<Names | N, Ds, RuleIds>;
  dehydrate(label: string, options: {
    readonly within: Duration.Input;
  }): Story<Names, Ds, RuleIds>;
  hydrate(
    source: HydrationSource<Ds>,
    label?: string,
  ): Story<Names, Ds, RuleIds>;
  hydrate(label: string): Story<Names, Ds, RuleIds>;
  readonly run: {
    (): Promise<StoryRun<Names, Ds>>;
    <N extends string>(options: {
      readonly steps: Steps<N>;
    }): Promise<StoryRun<N, Ds>>;
    <N extends string>(options: {
      readonly steps: Steps<N>;
      readonly seed: number;
    }): Promise<StoryRun<N, Ds>>;
  };
}

declare const Story: {
  fragment: <F extends Storied>(fragment: F, options: {
    readonly id: string;
    readonly runRules: ReadonlyArray<Rule>;
  }) => FragmentStory<F>;
  machine: <
    D extends AnyDefinition,
    const N extends string = never,
    M extends Machine<D, N> | Machine<D, never, true> = Machine<D, N> | Machine<D, never, true>,
  >(
    machine: (Machine<D, N> | Machine<D, never, true>) & M,
    options: MachineOptions<NoInfer<D>>,
  ) => MachineStory<never, D, RuleIdsOfMachine<M>>;
  app: <
    R,
    A extends App,
    const Fx extends ReadonlyArray<Fixture>,
  >(
    setup: RuntimeSetup<R, A>,
    options: {
    readonly id: string;
    readonly fixtures: Fx & Covering<R, Fx>;
    readonly runRules: ReadonlyArray<Rule>;
    readonly world?: ReadonlyArray<WorldWord | StreamWord>;
  }) => Story<never, DefsOf<A>, RuleIdsOfApp<A>>;
}
```

</details>

---

### forkReloads

`function`

Runs a reload at every position of a Story, each forked from the world saved there instead of
replayed from boot.

**When to use**

A sweep that inserts a reload at each position of a Story: replaying the steps before each one
makes the sweep's cost grow with the square of the Story's length, and forking skips them.

**Details**

Runs the Story's own steps once. Before each step and after the last, `visit` gets the position
`at` and `fork(reload, rest)`, the run `story.run({ steps })` gives for the Story's first `at`
steps, then `reload`, then `rest`. The saved world is all a reload keeps: the fake servers'
truth, calls, waiting words and held calls, the store's records, batches and armed words, the
actors the Story holds, what the run recorded so far, the tab's open count and the time. The
tab itself is not saved, since a reload abandons it, so a fork starts with its reload. Returns
the Story's own run.

**Gotchas**

- A fault of the Story's own run fails the whole call, at the step that faulted.
- A fork is a run of its own: it never changes the Story's own run or another fork.

**Signature**

```ts
declare function forkReloads<Names extends string, Ds extends AnyDefinition, E>(
  story: Scripted<Names, Ds, Cut<Ds>>,
  visit: (
    at: number,
    fork: (reload: Reload, rest: ReadonlyArray<Step>) => Effect.Effect<StoryRun<never, Ds>, RunFault>,
  ) => Effect.Effect<void, E>,
): Effect.Effect<StoryRun<Names, Ds, Cut<Ds>>, E | RunFault, never>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function forkReloads<
  Names extends string,
  Ds extends AnyDefinition,
  E,
>(
  story: Scripted<Names, Ds, Cut<Ds>>,
  visit: (at: number, fork: (reload: Reload, rest: ReadonlyArray<Step>) => Effect.Effect<StoryRun<never, Ds>, RunFault>) => Effect.Effect<void, E>,
): Effect.Effect<StoryRun<Names, Ds, Cut<Ds>>, E | RunFault, never>
```

</details>

---

### Tab

`function` · `type`

A page of a Story, declared by its name: `const second = Tab("second")`. The root chain runs in
the default tab, `main`, which no declaration names.

Declares a tab of a Story by its name.

**When to use**

Once per extra page a Story opens, as a constant beside the Story: `openTab(second, build)`
opens it, `inTab(second, build)` acts on it again, and the page words take it.

**Gotchas**

- Two Tab values of one name in one Story, or a declared `Tab("main")`, are the script fault
  `DuplicateTab`: a tab is its value, and the root chain already is `main`.

**Signature**

```ts
export type Tab = {
  readonly name: string
  readonly toString: () => string
}

declare function Tab(name: string): Tab
```

---

### Step

`const` · `type`

One step of a Story, as data, tagged with its step word's name.

The step words a script writes by hand, with the matchers for [`Step`](#step).

**Details**

An actor's steps (ensure, detach, send, dispose) are written with the Story's own words, which
take only its app's refs and each ref's own events; a hand-written actor step would name any
machine and any envelope.

**Signature**

```ts
export type Step<Names extends string = string> = {
  readonly _tag: string;
  // Ensure, Create, Send, Advance, Together, Checkpoint, Reload, Tab, Render, Hydrate, World, ...
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type Step = Data.TaggedEnum<{
  ensure: {
    actor: ActorId;
    context: Wiring;
  };
  create: {
    machine: string;
    input: Values;
    props: Values;
    remade: boolean;
  };
  props: {
    actor: ActorId;
    patch: Values;
  };
  detach: {
    actor: ActorId;
  };
  send: {
    actor: ActorId;
    event: Envelope;
  };
  dispose: {
    actor: ActorId;
    how: "dispose" | "forget";
  };
  disposeRuntime: {
    forget: boolean;
  };
  world: {
    words: ReadonlyArray<WorldWord | StreamWord>;
  };
  advance: {
    duration: Duration.Input;
    suspended?: true;
  };
  advanceTo: {
    to: number;
  };
  advanceNext: {
    next: DeadlineMatch;
  };
  together: {
    steps: ReadonlyArray<Step>;
  };
  setContext: {
    actor: ActorId;
    context: Values;
  };
  reload: {
    tab: Tab;
    reattach: boolean;
    inflight: Inflight;
    hide: boolean;
    lostAcked?: number;
  };
  closeTab: {
    tab: Tab;
    inflight: Inflight;
    hide: boolean;
    lostAcked?: number;
  };
  openTab: {
    tab: Tab;
    steps: ReadonlyArray<Step>;
  };
  inTab: {
    tab: Tab;
    steps: ReadonlyArray<Step>;
  };
  hide: {
    tab: Tab;
    persisted: boolean;
  };
  show: {
    tab: Tab;
    persisted: boolean;
  };
  freeze: {
    tab: Tab;
  };
  resume: {
    tab: Tab;
  };
  checkpoint: {
    name: string;
    settled?: SettledOperation;
  };
  dehydrate: {
    label: string;
    within: Duration.Input;
  };
  hydrate: {
    from: HydrateFrom;
  };
  emits: {
    actor: ActorId;
    emits: ReadonlyArray<{
      readonly name: string;
      readonly payload: Values;
      readonly address: string;
    }>;
  };
  render: {
    component: string;
    transition: boolean;
  };
}>;

declare const Step: {
  readonly disposeRuntime: (args: {
    readonly forget: boolean;
  }) => {
    readonly _tag: "disposeRuntime";
    readonly forget: boolean;
  }
  readonly world: (args: {
    readonly words: ReadonlyArray<WorldWord | StreamWord>;
  }) => {
    readonly _tag: "world";
    readonly words: ReadonlyArray<WorldWord | StreamWord>;
  }
  readonly advance: (args: {
    readonly duration: Input;
    readonly suspended?: true;
  }) => {
    readonly _tag: "advance";
    readonly duration: Input;
    readonly suspended?: true;
  }
  readonly reload: (options?: Partial<Omit<Extract<Step, {
    readonly _tag: "reload";
  }>, "_tag">>) => {
    readonly _tag: "reload";
    readonly tab: Tab;
    readonly reattach: boolean;
    readonly inflight: Inflight;
    readonly hide: boolean;
    readonly lostAcked?: number;
  }
  readonly hide: (tab?: Tab, transition?: PageTransition) => {
    readonly _tag: "hide";
    readonly tab: Tab;
    readonly persisted: boolean;
  }
  readonly show: (tab?: Tab, transition?: PageTransition) => {
    readonly _tag: "show";
    readonly tab: Tab;
    readonly persisted: boolean;
  }
  readonly checkpoint: (args: {
    readonly name: string;
    readonly settled?: SettledOperation;
  }) => {
    readonly _tag: "checkpoint";
    readonly name: string;
    readonly settled?: SettledOperation;
  }
  readonly $is: <Tag extends Step["_tag"]>(
    tag: Tag,
  ) => (u: unknown) => u is Extract<Step, { readonly _tag: Tag }>
  readonly $match: Data.TaggedEnum.Constructor<Step>["$match"]
}
```

</details>

---

### StoryRun

`type`

A finished run: its steps, every evidence record in order, each checkpoint by name, `end`, a cut
after the last step, `tabs`, each tab's life at the end, `trace`, every step, evidence record,
call and write in order, and `disposals`, the Exit each `disposeRuntime` step's `dispose()`
answered, in step order.

**Gotchas**

- A disposal still running when the run ends (its store held past the last step) has no Exit in
  `disposals`.

**Signature**

```ts
export type StoryRun<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  C = Cut<Ds>,
> = {
  "~app"?(app: Ds): void;
  readonly steps: ReadonlyArray<StepOf<Ds>>;
  readonly evidence: ReadonlyArray<EvidenceIn<Ds>>;
  readonly checkpoints: {
    readonly [K in Names]: C;
  };
  readonly end: Cut<Ds>;
  readonly frames: ReadonlyArray<Frame<Ds>>;
  readonly tabs: TabLives;
  readonly trace: Trace;
  readonly disposals: ReadonlyArray<Exit.Exit<void, FlowError>>;
  readonly reports: ReadonlyArray<Cause.Cause<unknown>>;
  readonly payloads: Readonly<Record<string, HydrationOf<Ds>>>;
};
```

---

### MachineStory

`type`

A scripted run of one local actor of a machine: its subject, made from its input and props as
the Story's first step; `send(event)`, `props(values)` and `emits([...])` act on it alone.

**Signature**

```ts
export type MachineStory<
  Names extends string,
  D extends AnyDefinition,
  RuleIds extends string = never,
> = Omit<Scripted<Names, D, Cut<D> & Snapshot<D>>, "run"> & {
  Names extends string,
  D extends AnyDefinition,
  RuleIds extends string = never,
> = Omit<Scripted<Names, D, Cut<D> & Snapshot<D>>, "run"> & {
  rules(options: StoryRulesOptions<RuleIds>): MachineStory<Names, D, RuleIds>;
  send(event: EventOf<D>): MachineStory<Names, D, RuleIds>;
  props(values: PropsPatchOf<D>): MachineStory<Names, D, RuleIds>;
  setContext(context: ContextWordOf<D>): MachineStory<Names, D, RuleIds>;
  // ... full shape below
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type MachineStory<
  Names extends string,
  D extends AnyDefinition,
  RuleIds extends string = never,
> = Omit<Scripted<Names, D, Cut<D> & Snapshot<D>>, "run"> & {
  rules(options: StoryRulesOptions<RuleIds>): MachineStory<Names, D, RuleIds>;
  send(event: EventOf<D>): MachineStory<Names, D, RuleIds>;
  props(values: PropsPatchOf<D>): MachineStory<Names, D, RuleIds>;
  setContext(context: ContextWordOf<D>): MachineStory<Names, D, RuleIds>;
  emits(
    emits: ReadonlyArray<EmitEntryOf<D>>,
  ): MachineStory<Names, D, RuleIds>;
  world(
    ...words: ReadonlyArray<WorldWord | StreamWord>,
  ): MachineStory<Names, D, RuleIds>;
  advance(
    duration: Parameters<typeof StepData.advance>[0]["duration"],
  ): MachineStory<Names, D, RuleIds>;
  reload(): MachineStory<Names, D, RuleIds>;
  render(element: ReactElement): MachineStory<Names, D, RuleIds>;
  render(
    element: ReactElement,
    options: RenderOptions,
  ): MachineStory<Names, D, RuleIds>;
  checkpoint<N extends string>(
    name: N & NewName<N, Names>,
  ): MachineStory<Names | N, D, RuleIds>;
  readonly run: {
    (): Promise<MachineStoryRun<Names, D>>;
    <N extends string>(options: {
      readonly steps: Steps<N>;
    }): Promise<MachineStoryRun<N, D>>;
    <N extends string>(options: {
      readonly steps: Steps<N>;
      readonly seed: number;
    }): Promise<MachineStoryRun<N, D>>;
  };
};
```

</details>

---

### MachineStoryRun

`type`

A finished machine Story's run: each checkpoint is a cut that also shows its subject's
snapshot, its state, memory and props among it.

**Signature**

```ts
export type MachineStoryRun<Names extends string, D extends AnyDefinition> = {
  "~app"?(app: D): void;
  readonly steps: ReadonlyArray<StepOf<D>>;
  readonly evidence: ReadonlyArray<EvidenceIn<D>>;
  readonly checkpoints: {
    readonly [K in Names]: Cut<D> & Snapshot<D>;
  };
  readonly end: Cut<D>;
  readonly frames: ReadonlyArray<Frame<D>>;
  readonly tabs: TabLives;
  readonly trace: Trace;
  readonly disposals: ReadonlyArray<Exit.Exit<void, FlowError>>;
  readonly reports: ReadonlyArray<Cause.Cause<unknown>>;
  readonly payloads: Readonly<Record<string, HydrationOf<D>>>;
};
```

---

### FragmentStory

`type`

A fragment's Story: the fragment alone in a stand-in host, entered with its input, sent its
host events, and left; its exits and callbacks are the run's `Exited` and `Called` records.

**Signature**

```ts
export type FragmentStory<
  F extends Storied = Storied,
  Names extends string = never,
> = {
  readonly rules: (
    options: StoryRulesOptions<RuleIdsOfFragment<F>>,
  ) => FragmentStory<F, Names>;
  readonly enter: {
    (input: F["Input"]["Type"], options: {
      readonly subject: ResetValue;
    }): FragmentStory<F, Names>;
    (input: F["Input"]["Type"]): FragmentStory<F, Names>;
  };
  readonly send: (event: F["Event"]["Type"]) => FragmentStory<F, Names>;
  readonly leave: () => FragmentStory<F, Names>;
  readonly reset: KindOf<F> extends "trait" ? (subject: ResetValue) => FragmentStory<F, Names> : never;
  guards(answers: GuardAnswersOf<F>): FragmentStory<F, Names>;
  readonly advance: (duration: Duration.Input) => FragmentStory<F, Names>;
  readonly checkpoint: <const N extends string>(
    name: N & NewName<N, Names>,
  ) => FragmentStory<F, Names | N>;
  readonly run: () => Promise<FragmentStoryRun<F, Names>>;
};
```

---

### Cut

`type`

**Signature**

```ts
export type Cut<Ds extends AnyDefinition = AnyDefinition> = {
  readonly now: number;
  readonly inspection: RuntimeCut<Ds>;
  readonly unsettled: ReadonlyArray<Unsettled<Ds>>;
  readonly records: {
    readonly stored: ReadonlyMap<string, string>;
    readonly batches: ReadonlyArray<Batch>;
    readonly loads: ReadonlyArray<Load>;
    readonly foreign: ReadonlySet<string>;
  // ... full shape below
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type Cut<Ds extends AnyDefinition = AnyDefinition> = {
  readonly now: number;
  readonly inspection: RuntimeCut<Ds>;
  readonly unsettled: ReadonlyArray<Unsettled<Ds>>;
  readonly records: {
    readonly stored: ReadonlyMap<string, string>;
    readonly batches: ReadonlyArray<Batch>;
    readonly loads: ReadonlyArray<Load>;
    readonly foreign: ReadonlySet<string>;
    readonly images: ReadonlyArray<Image>;
    readonly clears: ReadonlyArray<Clear>;
  };
  readonly calls: ReadonlyArray<CallEntry & CallName>;
  readonly tabs: TabLives;
  readonly edge: EdgeCut;
  readonly published: ReadonlyMap<string, Snapshot>;
  readonly snapshotOf: (key: string) => Snapshot | undefined;
  readonly alarms: ReadonlyArray<string>;
  readonly entity: <
    F extends Fields,
    PK extends ReadonlyArray<keyof F & string>,
    V extends string,
  >(
    entity: Entity<string, F, PK, V>,
    key: EntityKeyOf<F, PK>,
  ) => EntityRecordView<F, PK, ReadonlyArray<keyof F & string>>;
  readonly read: {
    <R extends ActorRef<Ds>>(ref: R): SnapshotOf<R> | undefined;
    <I>(endpoint: EndpointHandle<I>): ReadonlyArray<CallEntry<I>>;
    <T>(server: {
      readonly "~server": AnyServer;
      readonly "~truth"?: T;
    }): T;
  };
};
```

</details>

---

### Frame

`type`

One publication a tab's Runtime committed: the step that ran it (-1 at a tab's first boot), its
tab, the world's time, the sequence of the evidence record whose commit published it, and the
published actors and work as they stood then.

**Details**

A run records one frame per publication, in commit order, never collapsing two; a frame refers to
evidence by sequence and copies none, and never changes once recorded.

**Signature**

```ts
export type Frame<Ds extends AnyDefinition = AnyDefinition> = {
  readonly step: number;
  readonly tab: TabOpen;
  readonly now: number;
  readonly cause: number;
  readonly inspection: RuntimeCut<Ds>;
  readonly read: <R extends ActorRef<Ds>>(
    ref: R,
  ) => SnapshotOf<R> | undefined;
};
```

---

### Image

`type`

A committed cut of a run: after `step` steps, with the default tab's open the only live one and
quiescent (its edge quiet, no batch held), the digest of its World's image and of the store's
records then, each of the actor and work keys only (`digestOf`: equal digests, equal records).
A run notes one when either moved since the last.

**Signature**

```ts
export type Image = {
  readonly step: number;
  readonly tab: TabOpen;
  readonly image: string;
  readonly stored: string;
};
```

---

### Reload

`type`

A reload step, the step a fork starts with.

**Signature**

```ts
export type Reload = Extract<Step, {
  readonly _tag: "reload";
}>;
```

---

### RunFault

`type`

Why a run may fail: a broken verdict (`StoryFailed`), a script fault (`StoryScriptFault`), or an
ensure/dispose refused with `FlowError`.

**Signature**

```ts
export type RunFault = StoryFailed | StoryFault | FlowError;
```

---

### TabLife

`type`

A tab's life in a run: shown, hidden, frozen while hidden, or gone, with its open count.

**Signature**

```ts
export type TabLife = "Shown" | "Hidden" | "Frozen" | "Gone";
```

---

### TabLives

`type`

Every tab a run opened, by name, with its life and its open count at that point.

**Signature**

```ts
export type TabLives = {
  readonly [name: string]: {
    readonly life: TabLife;
    readonly open: number;
  };
};
```

---

### Scripted

`type`

What every Story is, whatever its words: its id, its subject, its steps, and its run, over its
own steps or another array of them. The helpers that run, sweep and judge Stories take it.

**Signature**

```ts
export type Scripted<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  C = Cut<Ds>,
> = {
  readonly [StoryId]: string;
  readonly [SubjectId]: Subject;
  readonly id: string;
  readonly steps: Steps<Names>;
  readonly run: {
    (): Promise<StoryRun<Names, Ds, C>>;
    <N extends string>(options: {
      readonly steps: Steps<N>;
    }): Promise<StoryRun<N, Ds, C>>;
    <N extends string>(options: {
      readonly steps: Steps<N>;
      readonly seed: number;
    }): Promise<StoryRun<N, Ds, C>>;
  };
};
```

---

### Covering

`type`

`unknown` when the fixtures provide every service `R` lists, each once; otherwise a type that
names what is missing or doubled, so `Story.app` is a type error.

**Signature**

```ts
export type Covering<R, Fx extends ReadonlyArray<Fixture>> = [
  Exclude<R, Layer.Success<Fx[number]>>
] extends [
  never
] ? [
  Twice<Fx>
] extends [
  never
] ? unknown : {
  readonly "two fixtures of": Twice<Fx>;
} : {
  readonly "no fixture for": Exclude<R, Layer.Success<Fx[number]>>;
};
```

---

### Fixture

`type`

A fixture: a Layer of the app's own services that may require only the run's fake servers.

**Signature**

```ts
export type Fixture = Layer.Layer<never, unknown, FakeWorld>;
```

---

### SubjectContextOf

`type`

The context a machine Story's subject reads, by its declared slots: what `context` and
`setContext` will take once built, each slot as the value its provider would publish.

**Gotchas**

- Not built yet: passing `context` to `Story.machine` or calling `setContext` throws a defect.

**Signature**

```ts
export type SubjectContextOf<D extends AnyDefinition> = ContextOf<Parts<D>["Slots"]>;
```

---

### ResetValue

`type`

A trait's reset value, as its host's `resetOn` filling returns it: compared by `Equal.equals`;
null or undefined leaves the trait unplaced.

**Signature**

```ts
export type ResetValue = unknown;
```

---

### EventOf

`type`

A public event of an actor's definition, as `send` takes it.

**Signature**

```ts
export type EventOf<D extends AnyDefinition> = {
  readonly [K in keyof Parts<D>["Public"] & string]: Envelope<K, PayloadOf<Parts<D>["Public"][K]>>;
}[keyof Parts<D>["Public"] & string];
```

---

## Steps & Words

### Advance

`type`

How a Story moves time: by a duration, to an instant, to the next running deadline an address
matches, or by a duration with the default tab's page in the background.

**Gotchas**

- Not built yet: `advance({ next: { key } })` throws a defect.

**Signature**

```ts
export type Advance<Self, Ds extends AnyDefinition> = {
  (duration: Duration.Input): Self;
  (duration: Duration.Input, options: {
    readonly suspended: true;
  }): Self;
  (target: {
    readonly to: number;
  }): Self;
  (target: {
    readonly next: DeadlineAddress<Ds>;
  }): Self;
};
```

---

### At

`type`

Where a wire word acts on a call: before the server's handler runs, or after it, on its answer.

**Signature**

```ts
export type At = "request" | "response";
```

---

### CheckpointAt

`type`

What a checkpoint takes beside its name: `at: { settled: O.x }` names the frame of the
publication that applied that operation's settlement in the step before.

**Signature**

```ts
export type CheckpointAt<Ds extends AnyDefinition> = {
  readonly at: {
    readonly settled: SettledHandle<Ds>;
  };
};
```

---

### Cleanup

`type`

How a fake call's cleanup ends when the call is interrupted: it dies with a defect, or fails
with a typed error.

**Signature**

```ts
export type Cleanup = "dies" | "fails";
```

---

### ControlWord

`type`

A server's control word: what a fake server's control returns, and what a sample's failures and
controls take.

**Signature**

```ts
export type ControlWord = Data.TaggedEnum.Value<WorldWord, "control">;
```

---

### DeadlineAddress

`type`

What `advance({ next })` matches: the earliest running deadline of an actor, a schedule or timer
by name, or a tab, each field narrowing the match.

**Gotchas**

- Not built yet: passing `key` (`advance({ next: { key } })`) throws a defect.

**Signature**

```ts
export type DeadlineAddress<Ds extends AnyDefinition = AnyDefinition> = {
  readonly actor?: ActorRef<Ds>;
  readonly schedule?: ScheduleNameOf<Ds>;
  readonly timer?: string;
  readonly key?: Values;
  readonly tab?: Tab;
};
```

---

### HydrationOf

`type`

A payload of an app that runs these definitions: `Hydration`'s phantom, which a payload a run
stored carries too.

**Signature**

```ts
export type HydrationOf<Ds extends AnyDefinition = AnyDefinition> = Envelope & {
  readonly "~hydration"?: Ds;
};
```

---

### HydrationSource

`type`

What a Story's `hydrate` takes: a payload of an app whose definitions the Story runs, or a source
Story whose `dehydrate` stores the payload under the label the step names.

**Signature**

```ts
export type HydrationSource<Ds extends AnyDefinition = AnyDefinition> = HydrationOf<Ds> | {
  readonly id: string;
  readonly steps: ReadonlyArray<Step>;
  readonly [SubjectId]: Subject;
};
```

---

### Inflight

`type`

What a dying open's held store batches become: `abort` leaves the records as before them, as
Safari does; `land` applies them in issue order, as Chrome does. The dead page hears neither.

**Signature**

```ts
export type Inflight = "abort" | "land";
```

---

### PageTransition

`type`

How a Story's `hide` or `show` reaches the page: `persisted`, named after
`PageTransitionEvent.persisted`, says the page enters or leaves the back-forward cache.

**When to use**

To drive what a bfcache navigation does: `hide({ persisted: true })` fires the hidden listeners
and then pagehide, which interrupts the calls on the wire; `show({ persisted: true })` fires
pageshow, which resumes what pagehide parked.

**Details**

A plain `hide()` or `show()` changes visibility only: no pagehide or pageshow is heard.

**Signature**

```ts
export type PageTransition = {
  readonly persisted: boolean;
};
```

**Example**

```ts
story.hide({ persisted: true }).show({ persisted: true })
```

---

### RenderOptions

`type`

Options for [`Story.render`](#story) steps: pass `{ transition: true }` to schedule the render
inside React `startTransition` rather than committing synchronously.

**Signature**

```ts
export type RenderOptions = {
  readonly transition?: true;
};
```

---

### ScheduleNameOf

`type`

The schedule names the definitions declare.

**Signature**

```ts
export type ScheduleNameOf<Ds extends AnyDefinition> =
  Ds extends AnyDefinition
    ? keyof Parts<Ds>["Schedules"] & string
    : never;
```

---

### SettledHandle

`type`

The write operation handles (`O.x`) the definitions declare, which a checkpoint at a settlement
names.

**Signature**

```ts
export type SettledHandle<Ds extends AnyDefinition> = Ds extends {
  readonly O: infer O;
} ? Extract<O[keyof O], {
  readonly commit: unknown;
}> : never;
```

---

### StoryExpect

`type`

Expected failure filter accepted in Story `.rules({ expectBroken })`: either a bare rule token or
a narrowed record matching step, actor, or predicate.

**Signature**

```ts
export type StoryExpect<Ids extends string = string> = StoryRuleId<Ids> | {
  readonly rule: StoryRuleId<Ids>;
  readonly step?: number;
  readonly actor?: ActorRef;
  readonly where?: (b: Broken) => boolean;
};
```

---

### StoryRuleId

`type`

A rule identifier accepted by Story `.rules(...)`: either a typed `RuleToken` or a switchable
tooling rule (`"UnusedWireRule" | "CleanupLeft" | "PromisePending" | "PublicationDrift"`).

**Signature**

```ts
export type StoryRuleId<Ids extends string =
  | string> = RuleToken<Ids>
  | Exclude<ToolingRule, "RuleThrew" | "TerminalLeft">;
```

---

### StoryRulesOptions

`type`

Options accepted by Story `.rules(...)` on `Story`, `MachineStory`, and `FragmentStory`.

**Signature**

```ts
export type StoryRulesOptions<Ids extends string = string> = {
  readonly expectBroken?: ReadonlyArray<StoryExpect<Ids>>;
  readonly off?: "all" | ReadonlyArray<StoryRuleId<Ids>>;
};
```

---

### StreamWord

`type`

One deterministic fake stream control or delivery word created by `Fake.stream(...)`.

**Signature**

```ts
export type StreamWord = Data.TaggedEnum<{
  streamEmit: {
    streamId: string;
    keyText: string;
    summary: string;
  };
  streamLive: {
    streamId: string;
    keyText: string;
  // ... full shape below
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type StreamWord = Data.TaggedEnum<{
  streamEmit: {
    streamId: string;
    keyText: string;
    summary: string;
  };
  streamLive: {
    streamId: string;
    keyText: string;
    summary: string;
  };
  streamPing: {
    streamId: string;
    keyText: string;
  };
  streamDown: {
    streamId: string;
    keyText: string;
    summary: string;
  };
  streamFail: {
    streamId: string;
    keyText: string;
    summary: string;
  };
  streamClose: {
    streamId: string;
    keyText: string;
  };
  streamCatchUpPage: {
    streamId: string;
    keyText: string;
    summary: string;
  };
  streamIgnoreAbort: {
    streamId: string;
    keyText: string;
  };
}>;
```

</details>

---

### TabOpen

`type`

Where a call, write, load or trace event came from: its tab's name and which open of that tab it
is, counted from 1. A reload is the same tab's next open.

**Signature**

```ts
export type TabOpen = {
  readonly name: string;
  readonly open: number;
};
```

---

### Together

`type`

The inputs of one `together` step: sends, control words and time, which arrive in order while
admission is held, then run in that order.

**Signature**

```ts
export type Together<Ds extends AnyDefinition = AnyDefinition> = {
  readonly steps: ReadonlyArray<Step>;
  readonly send: <D extends Ds>(
    ref: ActorRef<D>,
    event: EventOf<D>,
  ) => Together<Ds>;
  readonly world: (...words: ReadonlyArray<WorldWord>) => Together<Ds>;
  readonly advance: (duration: Duration.Input) => Together<Ds>;
};
```

---

### WorldWord

`type`

One word a `world` step applies, as data: a fake control, a wire word on an endpoint, how an
endpoint's next held call cleans up, or a storage word. Made by a server's controls and
endpoints and by `Fake.storage`, never by hand.

**Signature**

```ts
export type WorldWord = Data.TaggedEnum<{
  control: {
    server: AnyServer;
    control: string;
    input: Values;
  };
  wire: {
    server: AnyServer;
    endpoint: string;
  // ... full shape below
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type WorldWord = Data.TaggedEnum<{
  control: {
    server: AnyServer;
    control: string;
    input: Values;
  };
  wire: {
    server: AnyServer;
    endpoint: string;
    word: "hold" | "release" | "lose" | "drop" | "never" | "duplicate" | "refuse" | "close";
    at: At;
    times: number;
  };
  late: {
    server: AnyServer;
    endpoint: string;
    after: Duration.Input;
  };
  cleanup: {
    server: AnyServer;
    endpoint: string;
    outcome: Cleanup;
  };
  storage: {
    word: StorageWord;
    reason: StorageReason;
  };
  stored: {
    key: string;
    text: string;
  };
  mutated: {
    kind: MutationKind;
  };
  network: {
    word: "offline" | "online";
  };
  lockLost: {
    tab: Tab;
  };
  locksAbsent: {};
}>;
```

</details>

---

## Story Errors

### StoryScriptFault

`class`

A run's fault of its script, not of the app: it rejects `run()` before any verdict.

**Signature**

```ts
declare class StoryScriptFault extends Data.TaggedError("StoryScriptFault")<{
  readonly problem: string;
  readonly step: Option.Option<number>;
  readonly now: Option.Option<number>;
  readonly trace: Option.Option<Trace>;
}> {
  readonly message: string
}
```

---

### StoryInvalidCommand

`class`

A Story word that cannot act now, such as a release with nothing held or a detach with no use.

**Signature**

```ts
declare class StoryInvalidCommand extends Data.TaggedError("StoryInvalidCommand")<Where & {
  readonly reason: InvalidCommandReason;
}> {
  readonly message: string
}
```

---

### StoryFakeError

`class`

A broken fake: a route, input, handler, stream or answer the fake cannot serve.

**Signature**

```ts
declare class StoryFakeError extends Data.TaggedError("StoryFakeError")<Where & {
  readonly reason: FakeErrorReason;
}> {
  readonly message: string
}
```

---

### SubjectAbsent

`class`

A step names something the run does not have: a machine the app does not run, a server, endpoint
or control outside its world, or a settlement its step never reached.

**Signature**

```ts
declare class SubjectAbsent extends Data.TaggedError("SubjectAbsent")<Where> {
  readonly message: string
}
```

---

### AmbiguousRead

`class`

A read that could name two things, such as a checkpoint at a settlement its step reached twice.

**Signature**

```ts
declare class AmbiguousRead extends Data.TaggedError("AmbiguousRead")<Where> {
  readonly message: string
}
```

---

### InvalidDuration

`class`

An advance by a negative, infinite or unparsable duration, or to an instant before now.

**Signature**

```ts
declare class InvalidDuration extends Data.TaggedError("InvalidDuration")<Where> {
  readonly message: string
}
```

---

### DuplicateFixture

`class`

Two fixtures provide one service, found before either is built.

**Signature**

```ts
declare class DuplicateFixture extends Data.TaggedError("DuplicateFixture")<Where & {
  readonly service: string;
}> {
  readonly message: string
}
```

---

### InvalidCommandReason

`type`

Why a Story word cannot act now: reasons a tab, actor or deadline cannot answer a step.

**Signature**

```ts
export type InvalidCommandReason =
  | "ActorAbsent" | "AlreadyEntered" | "NotEntered" | "NothingHeld"
  | "NoDeadline" | "NoConnection" | "RuntimeDisposed" | "TabOpen"
  | "TabClosed" | "TabNotOpen" | "AlreadyHidden" | "AlreadyShown"
  | "NotHidden" | "AlreadyFrozen" | "NotFrozen" | "TabFrozen"
  | "DuplicateTab" | "NotHolder";
```

---

### FakeErrorReason

`type`

Why a fake broke: no route, an input its fields reject, a throw, a stream no placement opened, or
a handler answering with a connection error.

**Signature**

```ts
export type FakeErrorReason =
  | "NoRoute"
  | "InvalidInput"
  | "Crashed"
  | "UnplacedStream"
  | "InvalidRefusal";
```

---

## Project Config & Store Contract

### defineConfig

`function`

Declares a project's Flow config, the default export of its `flow.config.ts`.

**When to use**

Once per project, so `flow check` finds its apps and `flow story list`, `flow story run` and
`flow trace` find its Stories.

**Details**

`apps` lists each app with globs, relative to the project root, of the files its Stories are
exported from; `stories` lists the files of Stories with no app. Every Story a matched file
exports at its top level is found, by its own id. `silence` names, per warning reason, the ids
`flow check` does not warn for: `{ SharedTransaction: ["Shop/charge"] }` silences that
transaction only. `digestKey`, at least 32 bytes as lowercase hex read from the environment and
never committed, keys the digests sensitive values leave Story runs as, so they repeat across
runs; with none, each process draws its own key and the CLI warns `NoDigestKey` once.

**Gotchas**

- A Story found under an app must run that app.
- Two Stories with one id, or a glob that matches no file, fail the command before any Story runs.

**Signature**

```ts
declare function defineConfig(config: {
  readonly apps: Config["apps"];
  readonly stories?: ReadonlyArray<string>;
  readonly silence?: Silence;
  readonly digestKey?: string;
}): Config
```

**Example**

```ts
import { defineConfig } from "flow-state/testing"
import { CheckoutApp } from "./app/app.ts"

export default defineConfig({
  apps: [{ app: CheckoutApp, stories: ["features/**/*.story.ts"] }],
})
```

---

### storeContract

`function`

Checks a `Store` Layer against the store's contract, as Flow checks its own adapters.

**When to use**

Once per store adapter, in its own test file, with your runner's `describe` and `it`:

```ts
import { describe, it } from "vitest"

storeContract("my store", layerMyStore, { describe, it })
```

**Details**

Each case builds the Layer for its own scope of the app `contract/<name>`, through `StoreScope`,
so a durable store can be checked on one database. A durable store keeps what the cases wrote:
run the contract on a store that starts empty, such as a fresh browser profile. The cases: an
empty scope loads empty; a load gives exactly what landed, writes and removals; two batches
issued back to back commit in issue order; text is kept exactly; 5,000 records land in one
batch; an interrupted write does not block the next; a fresh build after the first one's scope
closed loads what landed; a later build's load fences the earlier build's write and clear, but
reads what it wrote before; clear empties its scope alone and fences its own later writes; and a
build whose scope closed refuses load, write and clear `closed`.

**Gotchas**

- A refused or torn batch cannot be arranged through the port: test those in the adapter.
- The runner is an argument so that importing `flow-state/testing` loads no test runner.

**Signature**

```ts
declare function storeContract(
  name: string,
  layer: Layer.Layer<Store, unknown, StoreScope>,
  runner: ContractRunner,
): void
```

---

### Config

`type`

A project's Flow config: its apps, each with the files its Stories are in, the files of Stories
with no app, and the warnings `flow check` silences. Each file entry is a glob relative to the
project root.

**Signature**

```ts
export type Config = {
  readonly [ConfigId]: typeof ConfigId;
  readonly apps: ReadonlyArray<{
    readonly app: App;
    readonly stories: ReadonlyArray<string>;
  }>;
  readonly stories: ReadonlyArray<string>;
  readonly silence: Silence;
  readonly digestKey: Option.Option<Redacted.Redacted<Uint8Array>>;
};
```

---

### Silence

`type`

The warnings a project config may silence: for each warning's reason, the ids it is silenced
for, each the id its finding's path starts with (a transaction's for `SharedTransaction`, else
the machine's or fragment's).

**Signature**

```ts
export type Silence = {
  readonly [R in SilenceableWarningReason]?: ReadonlyArray<string>;
};
```

---

### ContractRunner

`type`

The two functions of a test runner `storeContract` registers its cases with: `describe` and
`it` from Vitest, Jest, Bun's or Node's test runner.

**Signature**

```ts
export type ContractRunner = {
  readonly describe: (name: string, body: () => void) => unknown;
  readonly it: (name: string, body: () => Promise<void>) => unknown;
};
```

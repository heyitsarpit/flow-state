# Traces & Playback

`44 exports` · `import { ... } from "flow-state/testing"`

Trace projections, recorded evidence queries, UI playback, and live presentations. See the [Presentations](/testing/presentations) guide or [API overview](/reference).

---

## Evidence & Trace Projections

### traceView

`function`

Projects a finished Story run into the flat, sanitized plain-JS view shared with `flow trace --format json`.

**When to use**

In tests and code-mode scripts that inspect events, checkpoints or memory diffs directly in process
without CLI startup overhead.

**Details**

Strips `Flow.private` fields by default (pass `{ includePrivate: true }` to keep them), hides
routine `Task`, `Report` and `flush landed` `Write` noise unless `{ all: true }`, aliases long
attempt ids (`pay#1`), emits shallow `diff` records on `published` events by default (`{ full: true }`
adds full `memory`), and escapes terminal control and bidirectional characters.

**Signature**

```ts
declare function traceView<Names extends string = never, Ds extends AnyDefinition = AnyDefinition>(
  run: ViewableRun<Names, Ds>,
  options?: TraceViewOptions,
): TraceView<Names, Ds>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function traceView<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  Full extends boolean = false,
  All extends boolean = false,
>(
  run: ViewableRun<Names, Ds>,
  options?: TraceViewOptions<Full, All>,
): TraceView<Names, Ds, Full, All>
```

</details>

**Example**

```ts
const view = traceView(run)
const issues = view.events.filter((e) => e.kind === "issue" || e.kind === "denied")
```

---

### evidenceOf

`function`

Every evidence record that names one event of one definition, in order: its turns, deliveries,
unhandled arrivals, denials and dropped sends.

**When to use**

To assert on what happened to an event in a run, selected by its token so a renamed or
misspelt event fails to compile instead of selecting nothing. Narrow the result by `_tag`.
`{ actor }` keeps one actor's records; its token must then be one of that actor's definition.

**Details**

A record matches when its event is the token's and its actor is of the token's definition, so
a same-named event of another machine never matches.

```ts
const unheard = evidenceOf(run, Stepper.E.WheelDue).filter((e) => e._tag === "Unhandled")
```

**Signature**

```ts
declare function evidenceOf<Ds extends AnyDefinition, T extends AppToken<Ds>>(
  run: Recorded<Ds>,
  token: T,
  options?: { readonly actor?: ActorRef<DefinitionOf<Ds, T>> },
): ReadonlyArray<EvidenceRecord>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function evidenceOf<Ds extends AnyDefinition, T extends AppToken<Ds> & {
  readonly tag: string;
}>(run: Recorded<Ds>, token: T): ReadonlyArray<{
  readonly _tag: "Delivered";
  readonly operation: keyof Parts<DefinitionOf<Ds, T>>["Operations"] & string;
  readonly attempt: Option.Option<string>;
  readonly event: keyof Parts<DefinitionOf<Ds, T>>["Events"] & string;
  readonly actor: {
    readonly machine: AnyDefinition extends Ds ? TokenId<T> : DefinitionOf<Ds, T>["id"];
    readonly name: string;
  };
} | {
  readonly _tag: "DeliveryDenied";
  readonly actor: {
    readonly machine: AnyDefinition extends Ds ? TokenId<T> : DefinitionOf<Ds, T>["id"];
    readonly name: string;
  };
  readonly operation: keyof Parts<DefinitionOf<Ds, T>>["Operations"] & string;
  readonly event: keyof Parts<DefinitionOf<Ds, T>>["Events"] & string;
} | {
  readonly _tag: "Denied";
  readonly actor: {
    readonly machine: AnyDefinition extends Ds ? TokenId<T> : DefinitionOf<Ds, T>["id"];
    readonly name: string;
  };
  readonly event: keyof Parts<DefinitionOf<Ds, T>>["Events"] & string;
  readonly reasons: ReadonlyArray<string>;
} | {
  readonly _tag: "SendTargetAbsent";
  readonly actor: {
    readonly machine: AnyDefinition extends Ds ? TokenId<T> : DefinitionOf<Ds, T>["id"];
    readonly name: string;
  };
  readonly event: keyof Parts<DefinitionOf<Ds, T>>["Events"] & string;
  readonly reason: SendDrop;
  readonly sender: Option.Option<{
    readonly machine: Ds["id"];
    readonly name: string;
  }>;
} | {
  readonly _tag: "Turn";
  readonly actor: {
    readonly machine: AnyDefinition extends Ds ? TokenId<T> : DefinitionOf<Ds, T>["id"];
    readonly name: string;
  };
  readonly event: keyof Parts<DefinitionOf<Ds, T>>["Events"] & string;
  readonly from: Parts<DefinitionOf<Ds, T>>["Leaves"];
  readonly to: Parts<DefinitionOf<Ds, T>>["Leaves"];
  readonly parts: ReadonlyArray<NamedPart<PathsTo<Parts<DefinitionOf<Ds, T>>["Leaves"]>>>;
  readonly steps: ReadonlyArray<StepShown>;
  readonly skipped: ReadonlyArray<string>;
  readonly members: ReadonlyArray<NamedMember<Named<DefinitionOf<Ds, T>, AnyDefinition extends Ds ? TokenId<T> : DefinitionOf<Ds, T>["id"]>>>;
} | {
  readonly _tag: "Unhandled";
  readonly actor: {
    readonly machine: AnyDefinition extends Ds ? TokenId<T> : DefinitionOf<Ds, T>["id"];
    readonly name: string;
  };
  readonly event: keyof Parts<DefinitionOf<Ds, T>>["Events"] & string;
}>

declare function evidenceOf<Ds extends AnyDefinition, D extends Ds>(
  run: Recorded<Ds>,
  token: NoInfer<TokenOf<D>>,
  options: {
  readonly actor: ActorRef<D>;
}): ReadonlyArray<{
  readonly _tag: "Delivered";
  readonly operation: keyof Parts<D>["Operations"] & string;
  readonly attempt: Option.Option<string>;
  readonly event: keyof Parts<D>["Events"] & string;
  readonly actor: {
    readonly machine: D["id"];
    readonly name: string;
  };
} | {
  readonly _tag: "DeliveryDenied";
  readonly actor: {
    readonly machine: D["id"];
    readonly name: string;
  };
  readonly operation: keyof Parts<D>["Operations"] & string;
  readonly event: keyof Parts<D>["Events"] & string;
} | {
  readonly _tag: "Denied";
  readonly actor: {
    readonly machine: D["id"];
    readonly name: string;
  };
  readonly event: keyof Parts<D>["Events"] & string;
  readonly reasons: ReadonlyArray<string>;
} | {
  readonly _tag: "SendTargetAbsent";
  readonly actor: {
    readonly machine: D["id"];
    readonly name: string;
  };
  readonly event: keyof Parts<D>["Events"] & string;
  readonly reason: SendDrop;
  readonly sender: Option.Option<{
    readonly machine: Ds["id"];
    readonly name: string;
  }>;
} | {
  readonly _tag: "Turn";
  readonly actor: {
    readonly machine: D["id"];
    readonly name: string;
  };
  readonly event: keyof Parts<D>["Events"] & string;
  readonly from: Parts<D>["Leaves"];
  readonly to: Parts<D>["Leaves"];
  readonly parts: ReadonlyArray<NamedPart<PathsTo<Parts<D>["Leaves"]>>>;
  readonly steps: ReadonlyArray<StepShown>;
  readonly skipped: ReadonlyArray<string>;
  readonly members: ReadonlyArray<NamedMember<Named<D, D["id"]>>>;
} | {
  readonly _tag: "Unhandled";
  readonly actor: {
    readonly machine: D["id"];
    readonly name: string;
  };
  readonly event: keyof Parts<D>["Events"] & string;
}>

declare function evidenceOf<
  K extends "exitTo" | "notify",
  Id extends string,
  N extends string,
>(
  run: Recorded,
  port: {
  readonly "~port"?: K;
  readonly name: N;
  readonly fragment: Id;
}): ReadonlyArray<PortRecord<K, Id, N>>
```

</details>

---

### turnsOf

`function`

Every turn one event of one definition ran, in order.

**When to use**

To assert which turns an event ran, selected by its token so a renamed or misspelt event fails
to compile instead of selecting nothing. `{ actor }` keeps one actor's turns; its token must then
be one of that actor's definition.

**Details**

A turn matches when its event is the token's and its actor is of the token's definition, so a
same-named event of another machine never matches.

```ts
expect(turnsOf(run, Accounts.E.Unsure).map((t) => t.actor.name)).toEqual(["acct-1", "acct-2"])
```

**Signature**

```ts
declare function turnsOf<Ds extends AnyDefinition, T extends AppToken<Ds>>(
  run: Recorded<Ds>,
  token: T,
  options?: { readonly actor?: ActorRef<DefinitionOf<Ds, T>> },
): ReadonlyArray<TurnRecord>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function turnsOf<Ds extends AnyDefinition, T extends AppToken<Ds> & {
  readonly tag: string;
}>(run: Recorded<Ds>, token: T): ReadonlyArray<{
  readonly _tag: "Turn";
  readonly actor: {
    readonly machine: AnyDefinition extends Ds ? TokenId<T> : DefinitionOf<Ds, T>["id"];
    readonly name: string;
  };
  readonly event: keyof Parts<DefinitionOf<Ds, T>>["Events"] & string;
  readonly from: Parts<DefinitionOf<Ds, T>>["Leaves"];
  readonly to: Parts<DefinitionOf<Ds, T>>["Leaves"];
  readonly parts: ReadonlyArray<NamedPart<PathsTo<Parts<DefinitionOf<Ds, T>>["Leaves"]>>>;
  readonly steps: ReadonlyArray<StepShown>;
  readonly skipped: ReadonlyArray<string>;
  readonly members: ReadonlyArray<NamedMember<Named<DefinitionOf<Ds, T>, AnyDefinition extends Ds ? TokenId<T> : DefinitionOf<Ds, T>["id"]>>>;
}>

declare function turnsOf<Ds extends AnyDefinition, D extends Ds>(
  run: Recorded<Ds>,
  token: NoInfer<TokenOf<D>>,
  options: {
  readonly actor: ActorRef<D>;
}): ReadonlyArray<{
  readonly _tag: "Turn";
  readonly actor: {
    readonly machine: D["id"];
    readonly name: string;
  };
  readonly event: keyof Parts<D>["Events"] & string;
  readonly from: Parts<D>["Leaves"];
  readonly to: Parts<D>["Leaves"];
  readonly parts: ReadonlyArray<NamedPart<PathsTo<Parts<D>["Leaves"]>>>;
  readonly steps: ReadonlyArray<StepShown>;
  readonly skipped: ReadonlyArray<string>;
  readonly members: ReadonlyArray<NamedMember<Named<D, D["id"]>>>;
}>
```

</details>

---

### publishedOf

`function`

Every snapshot one actor published in a run, in order, its state and memory typed by its
definition.

**When to use**

To assert on each memory an actor published between two steps, which a checkpoint, a single
cut, cannot show.

**Signature**

```ts
declare function publishedOf<D extends Ds, Ds extends AnyDefinition = AnyDefinition>(
  run: Recorded<Ds>,
  ref: ActorRef<D>,
): Array<PublishedOf<D>>
```

---

### TraceView

`type`

The complete flat, sanitized view shared by `flow trace --format json` and `traceView(run)`.

**Signature**

```ts
export type TraceView<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  Full extends boolean = false,
  All extends boolean = false,
> = {
  readonly summary: TraceViewSummary;
  readonly steps: ReadonlyArray<TraceViewStep>;
  readonly checkpoints: ReadonlyArray<TraceViewCheckpoint<Names, Ds>>;
  readonly events: ReadonlyArray<TraceViewEvent<Ds, Full, All>>;
};
```

---

### TraceViewOptions

`type`

Filter and detail flags controlling how `traceView` projects a Story run.

**Signature**

```ts
export type TraceViewOptions<
  Full extends boolean = boolean,
  All extends boolean = boolean,
> = {
  readonly step?: StepRange;
  readonly actor?: string;
  readonly issues?: boolean;
  readonly all?: All;
  readonly full?: Full;
  readonly includePrivate?: boolean;
};
```

---

### TraceViewStep

`type`

One Story step header alongside its sequence, virtual clock instant and turn/issue counts.

**Signature**

```ts
export type TraceViewStep = {
  readonly step: number;
  readonly seq: number;
  readonly now: number;
  readonly tab: string;
  readonly label: string;
  readonly turnCount: number;
  readonly issueCount: number;
};
```

---

### TraceViewSummary

`type`

High-level totals for one run or partial trace.

**Signature**

```ts
export type TraceViewSummary = {
  readonly story: string;
  readonly tabs: ReadonlyArray<string>;
  readonly steps: number;
  readonly turns: number;
  readonly denials: number;
  readonly issues: number;
  readonly unknowns: number;
};
```

---

### TraceViewCheckpoint

`type`

One named checkpoint in a [`TraceView`](#traceview-1), holding full sanitized actor state and memory.

**Signature**

```ts
export type TraceViewCheckpoint<
  Names extends string = string,
  Ds extends AnyDefinition = AnyDefinition,
> = {
  readonly name: CheckpointName<Names>;
  readonly seq: number;
  readonly step: number;
  readonly now: number;
  readonly actors: {
    readonly [actor: string]: TraceViewCheckpointActor<StateName<Ds>>;
  };
};
```

---

### TraceViewCheckpointActor

`type`

One checkpoint actor snapshot in [`TraceViewCheckpoint`](#traceviewcheckpoint).

**Signature**

```ts
export type TraceViewCheckpointActor<State extends string = string> = {
  readonly state: State;
  readonly memory: JsonRecord;
};
```

---

### TraceViewEvent

`type`

One flattened, plain-JS event in a trace projection.

**Signature**

```ts
export type TraceViewEvent = {
  readonly kind: string;
  readonly step: number;
  readonly actor?: string;
  readonly summary: string;
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type TraceViewEvent<
  Ds extends AnyDefinition = AnyDefinition,
  Full extends boolean = false,
  All extends boolean = false,
> = TraceViewEventBase & ({
  readonly kind: "step";
  readonly action: string;
  readonly label: string;
} | {
  readonly kind: "request";
  readonly server: string;
  readonly endpoint: string;
  readonly status: string;
  readonly input: JsonValue;
} | {
  readonly kind: "write";
  readonly purpose: string;
  readonly status: string;
  readonly reason: string | null;
  readonly acknowledges: ReadonlyArray<string>;
  readonly keys: ReadonlyArray<string>;
  readonly removes: ReadonlyArray<string>;
} | {
  readonly kind: "task";
  readonly owner: string;
  readonly task: number;
  readonly key: string;
  readonly phase: string;
  readonly failed: boolean;
} | {
  readonly kind: "report";
  readonly owner: string;
  readonly heardBy: string;
  readonly causes: number;
} | {
  readonly kind: "turn";
  readonly actor: string;
  readonly event: string;
  readonly from: string;
  readonly to: string;
  readonly parts: ReadonlyArray<TraceViewTurnPart>;
  readonly members: ReadonlyArray<TraceViewTurnMember>;
  readonly steps: ReadonlyArray<TraceViewInstanceStep>;
  readonly skipped: ReadonlyArray<string>;
} | ({
  readonly kind: "published";
  readonly actor: string;
  readonly state: StateName<Ds>;
  readonly why: string;
  readonly diff: TraceViewDiff;
} & PublishedMemoryField<Full, All>) | ({
  readonly kind: "minted";
  readonly actor: string;
  readonly op: string;
  readonly attempt: string;
  readonly key: JsonValue;
} & AttemptIdValue<All, string>) | ({
  readonly kind: "sent";
  readonly op: string;
  readonly attempt: string;
} & AttemptIdValue<All, string>) | ({
  readonly kind: "ended";
  readonly actor: string;
  readonly op: string;
  readonly attempt: string | null;
  readonly channel: string;
  readonly reason: string;
} & AttemptIdValue<All, string | null>) | ({
  readonly kind: "delivered";
  readonly actor: string;
  readonly op: string;
  readonly attempt: string | null;
  readonly event: string;
} & AttemptIdValue<All, string | null>) | ({
  readonly kind: "parked";
  readonly op: string;
  readonly attempt: string | null;
} & AttemptIdValue<All, string | null>) | ({
  readonly kind: "unparked";
  readonly op: string;
  readonly attempt: string | null;
} & AttemptIdValue<All, string | null>) | ({
  readonly kind: "recorded";
  readonly op: string;
  readonly attempt: string | null;
  readonly why: string;
} & AttemptIdValue<All, string | null>) | {
  readonly kind: "unhandled";
  readonly actor: string;
  readonly event: string;
} | {
  readonly kind: "invalidInput";
  readonly actor: string;
  readonly op: string;
} | {
  readonly kind: "refetchDropped";
  readonly actor: string;
  readonly op: string;
} | {
  readonly kind: "invalidUpdate";
  readonly actor: string;
  readonly op: string;
} | {
  readonly kind: "invalidKey";
  readonly actor: string;
  readonly op: string;
  readonly contract: string;
  readonly field: string;
} | {
  readonly kind: "sendTargetAbsent";
  readonly actor: string;
  readonly event: string;
  readonly reason: string;
  readonly sender: string | null;
} | {
  readonly kind: "denied";
  readonly actor: string;
  readonly event: string;
  readonly reasons: ReadonlyArray<string>;
} | {
  readonly kind: "schedule";
  readonly actor: string;
  readonly schedule: string;
  readonly address: string;
  readonly action: ScheduleAction;
  readonly key: JsonValue;
  readonly reasons: ReadonlyArray<string>;
  readonly dueAt: number | null;
  readonly left: number | null;
} | ({
  readonly kind: "lane";
  readonly laneKind: string;
  readonly op: string;
  readonly attempt: string | null;
} & AttemptIdValue<All, string | null>) | {
  readonly kind: "reported";
  readonly code: string;
  readonly record: string | null;
  readonly reason: string;
} | {
  readonly kind: "issue";
  readonly code: string;
  readonly slot: string | null;
  readonly ending: TraceViewIssueEnding<All> | null;
} | {
  readonly kind: "incarnated";
  readonly actor: string;
} | {
  readonly kind: "finished";
  readonly actor: string;
} | {
  readonly kind: "runtimeDisposed";
} | {
  readonly kind: "holdForgotten";
  readonly actor: string;
  readonly op: string;
  readonly record: string;
} | {
  readonly kind: "slowWork";
  readonly work: string;
  readonly input: string;
  readonly ms: number;
  readonly budgetMs: number;
} | {
  readonly kind: "turnStorm";
  readonly actor: string;
  readonly op: string;
  readonly failures: number;
} | {
  readonly kind: "endedWithWork";
  readonly actor: string;
  readonly work: "read" | "stream";
  readonly op: string;
} | {
  readonly kind: "listRepair";
  readonly actor: string;
  readonly address: string;
  readonly keys: ReadonlyArray<string>;
} | {
  readonly kind: "exited";
  readonly actor: string;
  readonly address: string;
  readonly fragment: string;
  readonly exit: string;
} | {
  readonly kind: "called";
  readonly actor: string;
  readonly address: string;
  readonly fragment: string;
  readonly callback: string;
} | {
  readonly kind: "propsChanged";
  readonly actor: string;
  readonly props: JsonRecord;
} | {
  readonly kind: "emitted";
  readonly actor: string;
  readonly address: string;
  readonly name: string;
  readonly payload: JsonValue;
} | {
  readonly kind: "heard";
  readonly actor: string;
  readonly address: string;
  readonly name: string;
  readonly payload: JsonValue;
  readonly handler: number;
  readonly turn: number;
  readonly commit: number;
} | {
  readonly kind: "commit";
  readonly version: number;
  readonly frame: number | null;
  readonly cause: number;
  readonly nowReads: ReadonlyArray<number>;
} | {
  readonly kind: "selectorThrow";
  readonly actor: string;
  readonly selector: number;
  readonly snapshot: number;
  readonly cached: boolean;
} | {
  readonly kind: "discardedOnRelease";
  readonly actor: string;
  readonly op: string;
  readonly count: number;
} | {
  readonly kind: "deliveryDenied";
  readonly actor: string;
  readonly op: string;
  readonly event: string;
} | {
  readonly kind: "streamDown";
  readonly actor: string;
  readonly op: string;
  readonly reason: string;
} | {
  readonly kind: "streamFlagged";
  readonly flag: string;
  readonly op: string;
  readonly key: string;
} | {
  readonly kind: "entity";
  readonly code: string;
  readonly detail: string;
});
```

</details>

---

### TraceViewInstanceStep

`type`

Plain sanitized view of one instance lifecycle step during a turn.

**Signature**

```ts
export type TraceViewInstanceStep = {
  readonly kind: "start" | "end" | "freeze" | "thaw";
  readonly address: string;
  readonly reason: string | null;
};
```

---

### TraceViewIssueEnding

`type`

Plain sanitized view of the operation ending linked to an `issue` event.

**Signature**

```ts
export type TraceViewIssueEnding<All extends boolean = false> = {
  readonly op: string;
  readonly attempt: string | null;
  readonly actor: string;
} & AttemptIdValue<All, string | null>;
```

---

### TraceViewTurnMember

`type`

Plain sanitized view of one lane member scheduled by a turn.

**Signature**

```ts
export type TraceViewTurnMember = {
  readonly kind: "commit" | "retry" | "cancel";
  readonly op: string;
  readonly target: "only" | "key" | "nothing";
  readonly key: JsonValue;
};
```

---

### TraceViewTurnPart

`type`

Plain sanitized view of one executed transition part.

**Signature**

```ts
export type TraceViewTurnPart = {
  readonly at: string;
  readonly node: string;
  readonly to: string;
  readonly address: string;
  readonly why: string;
  readonly emits: ReadonlyArray<string>;
};
```

---

### TraceViewDiff

`type`

Map of changed memory field names to their previous and next sanitized values.

**Signature**

```ts
export type TraceViewDiff = {
  readonly [field: string]: TraceViewDiffEntry;
};
```

---

### TraceViewDiffEntry

`type`

One field transition in a shallow `published` memory diff.

**Signature**

```ts
export type TraceViewDiffEntry = {
  readonly from: JsonValue;
  readonly to: JsonValue;
};
```

---

### ViewableRun

`type`

Minimal structural Story run input accepted by [`traceView`](#traceview).

**Signature**

```ts
export type ViewableRun<
  Names extends string = string,
  Ds extends AnyDefinition = AnyDefinition,
> = {
  readonly trace: Trace;
  readonly checkpoints: {
    readonly [K in Names]: Cut<Ds>;
  };
};
```

---

### StepRange

`type`

One inclusive step filter passed to `traceView`: a single step index or a closed `from..to`
range.

**Signature**

```ts
export type StepRange = number | {
  readonly from: number;
  readonly to: number;
};
```

---

### EventRecord

`type`

An evidence record that names an event: a turn, a delivery, an event nothing handled, a denial
or a send whose target was absent.

**Signature**

```ts
export type EventRecord = Extract<Evidence, {
  readonly event: string;
}>;
```

---

### PublishedOf

`type`

A Published record of one definition's actor, its state and memory typed by the definition.

**Signature**

```ts
export type PublishedOf<D extends AnyDefinition> = Omit<EvidenceOf<"Published">, "actor" | "state" | "memory"> & {
  readonly actor: {
    readonly machine: D["id"];
    readonly name: string;
  };
  readonly state: Parts<D>["Leaves"];
  readonly memory: Parts<D>["Memory"];
};
```

---

### Recorded

`type`

What the selectors read: a run's evidence, in order.

**Signature**

```ts
export type Recorded<Ds extends AnyDefinition = AnyDefinition> = {
  "~app"?(app: Ds): void;
  readonly evidence: ReadonlyArray<EvidenceIn<Ds>>;
};
```

---

### JsonValue

`type`

A plain, sanitized JSON-compatible value produced at the CLI and `traceView` boundary.

**Signature**

```ts
export type JsonValue = JsonPrimitive | ReadonlyArray<JsonValue> | {
  readonly [key: string]: JsonValue;
};
```

---

### JsonPrimitive

`type`

A JSON primitive value produced at the CLI and `traceView` boundary.

**Signature**

```ts
export type JsonPrimitive = string | number | boolean | null;
```

---

### JsonRecord

`type`

A JSON object with string keys and sanitized [`JsonValue`](#jsonvalue) entries.

**Signature**

```ts
export type JsonRecord = {
  readonly [key: string]: JsonValue;
};
```

---

## Presentations & UI Playback

### definePresentation

`function`

Describes how to present one app or machine Story: each scene names one of its checkpoints.

**When to use**

To turn a Story into a demo or a walkthrough that `play` or `StoryPlayer` shows over the app's
own UI.

**Details**

A scene applies from its checkpoint's frame until the next scene. The Story is not run here.

**Gotchas**

- A scene naming a checkpoint the Story lacks throws `InvalidConfiguration` at its path.

**Signature**

```ts
declare function definePresentation<Names extends string>(
  story: Scripted<Names, Machine["definition"], unknown>,
  options: {
  readonly scenes: ReadonlyArray<Scene<NoInfer<Names>>>;
  readonly pacing?: Pacing;
}): Presentation<Names>
```

---

### play

`function`

Plays a presentation, or a recorded run, over the user's UI mounted under a frame Surface; returns
its stop.

**When to use**

To show a Story's run on the app's own screens: a demo, a walkthrough, a review of a run.

**Details**

The Story runs once, before the first frame, unless a run is given; playing, stepping and
scrubbing run no Flow work and never run it again. `mount(surface, el)` mounts the UI once under
the frame Surface in `el` and returns its unmount; a backward move mounts it again. The overlay
`[data-flow-player]` inside `root` holds the controls, named Play, Pause, Previous frame, Next
frame, Previous scene, Next scene and Restart; its `data-frame`, `data-step`, `data-scene` and
`data-mode` say where playback stands, and it is `aria-busy` while a frame settles. Each step's
report reaches `onReport`. A viewer's press runs the user's handlers and builder, sends nothing,
and moves to the Story's next frame when it matches the step.

**Signature**

```ts
declare function play<Names extends string>(
  presentation: Presentation<Names> | RecordedRun<Names>,
  options: {
  readonly root: HTMLElement;
  readonly mount: (surface: Surface, el: HTMLElement) => () => void;
  readonly mode?: "autoplay" | "interactive";
  readonly onReport?: (report: PlaybackReport) => void;
}): Playing
```

---

### StoryPlayer

`function`

The React player: `play` around the user's own screen, with the same overlay and controls.

**When to use**

In a React app's demo or docs page: give it a presentation, or a recorded run, and the screen to
show as its children.

**Details**

The children render under a frame Surface, so their handlers see `handle.presenting(e)` and
their sends are inert; no Runtime runs behind it.

**Gotchas**

- The player plays again, running the Story again, whenever the `presentation` or `run` prop's
  identity changes: define a presentation once, at module level, not inline in render.

**Signature**

```ts
declare function StoryPlayer<Names extends string>(props: ({
  readonly presentation: Presentation<Names>;
} | {
  readonly run: StoryRun<Names>;
}) & {
  readonly children?: ReactNode;
  readonly onReport?: (report: PlaybackReport) => void;
}): ReactNode
```

---

### observe

`function`

Observes a Surface's declarations and firings from now on.

**When to use**

To read what a screen declares (each Connection: actor, renderer, prop, element, what it sends)
and to hear each gesture's send (each Fired record, with its origin).

**Details**

A live Surface registers only the refs that attach after the first `observe`: attach it before
the UI mounts. A frame Surface always registers.

**Signature**

```ts
declare function observe(surface: Surface): Observed
```

---

### frameSurface

`function`

A recorded frame's Surface: the UI under it reads the frame's snapshots, starts nothing, and
its sends are inert, reaching only observers.

**When to use**

To render the app's real components from one frame of a run (`StoryFrame` wraps it), or to read
what a screen declares at that frame with `observe`.

**Details**

An actor the frame lacks reads its pre-attach snapshot and is a gap of the frame; `useNow` reads
the frame's time. After each inert send it republishes the same frame, so a controlled input
returns to the frame's value. It always registers declarations.

**Signature**

```ts
declare function frameSurface(frame: Frame): Surface
```

---

### StoryFrame

`function`

Renders an app's real components from one frame of a run, starting nothing.

**When to use**

To show what a Story's run looked like at a frame: in a component test, a story book or a player.

**Details**

It is `FlowProvider` over a frame Surface (`frameSurface`): actors the frame holds read their
snapshot there; an ensuring hook for one it lacks returns the pre-attach snapshot and is a gap;
a lookup the frame lacks returns null; `useNow` reads the frame's time; a click sends nothing.

**Signature**

```ts
declare function StoryFrame<Ds extends AnyDefinition>(
  props: StoryFrameProps<Ds>,
): ReactNode
```

---

### Presentation

`type`

One Story's presentation: the Story, its scenes and its pacing. It holds no event callbacks.

**Signature**

```ts
export type Presentation<Names extends string> = {
  readonly story: Scripted<Names, Machine["definition"], unknown>;
  readonly scenes: ReadonlyArray<Scene<Names>>;
  readonly pacing: Pacing;
};
```

---

### Playing

`type`

A played presentation: its stop removes the overlay, cancels a ghost press, unmounts the UI and
releases the frame Surface.

**Signature**

```ts
export type Playing = {
  readonly stop: () => void;
};
```

---

### Scene

`type`

One scene: a checkpoint of the presented Story, with the caption, the extra hold and the route
the player shows from it until the next scene.

**Signature**

```ts
export type Scene<Names extends string> = {
  readonly at: Names;
  readonly caption?: string;
  readonly hold?: Duration.Input;
  readonly route?: string;
};
```

---

### Pacing

`type`

How fast a presentation plays: `speed` scales both waits; `minDwell` is the least time a frame
stays shown in autoplay; `maxWait` bounds the wait for a control before a gap is reported.

**Signature**

```ts
export type Pacing = {
  readonly speed?: number;
  readonly maxWait?: Duration.Input;
  readonly minDwell?: Duration.Input;
};
```

---

### RecordedRun

`type`

A recorded run to play, with optional scenes and pacing.

**Signature**

```ts
export type RecordedRun<Names extends string> = {
  readonly run: StoryRun<Names>;
  readonly scenes?: ReadonlyArray<Scene<Names>>;
  readonly pacing?: Pacing;
};
```

---

### PlaybackReport

`type`

One step's report, joined to the trace by its step position: the codes, the expected event, what
the viewer pressed, the machine's denial reasons and the control found.

**Signature**

```ts
export type PlaybackReport = {
  readonly story: string;
  readonly step: number;
  readonly checkpoint: string | null;
  readonly codes: ReadonlyArray<PlaybackCode>;
  readonly cause?: GapCause;
  readonly expected: Tagged;
  readonly actual?: Tagged;
  readonly reasons?: ReadonlyArray<string>;
  readonly control?: {
    readonly source: Origin["source"];
    readonly name: string;
    readonly label: string | null;
  };
};
```

---

### PlaybackCode

`type`

A diagnostic code a playback report carries.

**Signature**

```ts
export type PlaybackCode =
  | "ControlFound"
  | "ControlAmbiguous"
  | "PayloadDiffers"
  | "Allowed"
  | "Denied"
  | "Mismatch"
  | "Gap"
  | "SentByCallback"
  | "PressedOther"
  | "UnlistedCallbackEvent";
```

---

### GapCause

`type`

Why a step's control was not found: none declared, or declared on an element that is hidden,
detached, inert or has no box.

**Signature**

```ts
export type GapCause =
  | "NotRendered"
  | "Hidden"
  | "Detached"
  | "Inert"
  | "ZeroBox";
```

---

### StoryFrameProps

`type`

What `StoryFrame` renders: one frame of a run, in that frame's own tab, and the app's own
components.

**Signature**

```ts
export type StoryFrameProps<Ds extends AnyDefinition = AnyDefinition> = {
  readonly frame: Frame<Ds>;
  readonly children?: ReactNode;
};
```

---

### Connection

`type`

One declared control: the actor it sends to, its renderer, its prop or callback name, its
element (none for a library callback) and what it sends.

**Signature**

```ts
export type Connection = {
  readonly actor: readonly [
    machine: string,
    name: string
  ];
  readonly source: "react" | "dom";
  readonly name: string;
  readonly target: Element | null;
  readonly sends: Sends;
};
```

---

### Fired

`type`

One gesture's send through a declaration: its actor, its Connection when registered, the event
it built (null when its builder sent nothing) and its origin.

**Signature**

```ts
export type Fired = {
  readonly actor: readonly [
    machine: string,
    name: string
  ];
  readonly connection: Connection | null;
  readonly event: Tagged | null;
  readonly origin: Origin;
};
```

---

### Observed

`type`

What a presentation reads from a Surface while it is observed: its live Connections, and each
new Connection and Fired record as it happens.

**Signature**

```ts
export type Observed = {
  readonly connections: () => ReadonlyArray<Connection>;
  readonly subscribe: (
    listener: (record: Connection | Fired) => void,
  ) => () => void;
};
```

---

### Sends

`type`

What one declared control sends: a fixed event, an event built from the gesture (`.from`), or
one of a library callback's listed events.

**Signature**

```ts
export type Sends = Data.TaggedEnum<{
  Fixed: {
    event: Tagged;
  };
  Built: {
    tag: string;
  };
  Callback: {
    tags: ReadonlyArray<string>;
  };
}>;
```

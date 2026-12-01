# Inspect

`import { ... } from "flow-state/inspect"`

Static app models, synchronous Runtime cuts, live evidence sinks, and Trace artifacts. See the [guide](/tooling/inspection-and-cli) or [API overview](/reference).

## Inspecting Runtimes & Models

### inspect

`function`

Reads a Runtime's state as a [`RuntimeCut`](#runtimecut), or an app's structure as a [`Model`](#model).

**When to use**

In development tools and tests, to read what no public snapshot shows: lane states, owed rows,
timers, uses and the lifecycle; or how an app is built, without running it.

**Details**

On a Runtime it is synchronous and passive: it reads the last committed state, starts no work,
touches no storage and emits no evidence; two reads at one point are equal. It works on a
constructed, ready, disposing or disposed Runtime. On an app it loads every lazy entry and runs
no machine code.

**Gotchas**

- A batch out is the persistence edge's, not the Runtime's state, so the cut does not show it.
- This first slice covers actors, lanes, owed endings, timers, uses, lazy entries and the
  lifecycle only; reading an app is not built.

**Signature**

```ts
declare function inspect<R, A extends App>(runtime: Runtime<R, A>): RuntimeCut<DefsOf<A>>

declare function inspect(app: App): Promise<Model>
```

### Model

`const` · `type`

An app's structure as plain readonly data: what `inspect(app)` returns.

**When to use**

In tools that read how an app is built (graphs, explanations, coverage) without running it.

**Details**

Ids are `string`: the Model is a tool's view across apps. It lists the app's entries, each
machine's Schemas by field name, states, transitions with guards (and what each reads: a state
token, an operation's lane, a port) and actions, each raise's copy states handled or skipped,
schedules with their send, arm and disarm events, placements, outcome edges, context reads,
props reactions, fragments and rules; each fragment definition the machines place, by id, read
as a machine is; the markers one reachability and producer walk derives
(`shadowed`, `unreached`, `unsourced`); every operation with its input and
idempotency; each entity domain; the static send graph; the check's warnings; and `appFingerprint`, SHA-256 of the canonical Model without it. It holds no
closure, Effect, Layer, service or live state.

**Signature**

```ts
export type Model = {
    readonly kind: "flow-state/model";
    readonly version: 1;
    readonly appId: string;
    readonly entries: ReadonlyArray<{
        readonly name: string;
        readonly id: string;
        readonly loading: "eager" | "lazy";
    }>;
    readonly machines: ReadonlyArray<{
        readonly id: string;
        readonly persisted: boolean;
        readonly memory: ReadonlyArray<{
            readonly name: string;
            readonly sensitive: boolean;
        }>;
        readonly props: ReadonlyArray<{
            readonly name: string;
            readonly sensitive: boolean;
        }>;
        readonly initial: string;
        readonly events: ReadonlyArray<{
            readonly name: string;
            readonly fields: ReadonlyArray<{
                readonly name: string;
                readonly sensitive: boolean;
            }>;
            readonly public: boolean;
        }>;
        readonly emits: ReadonlyArray<{
            readonly name: string;
            readonly fields: ReadonlyArray<{
                readonly name: string;
                readonly sensitive: boolean;
            }>;
            readonly public: boolean;
        }>;
        readonly states: ReadonlyArray<{
            readonly path: string;
            readonly parent: string | null;
            readonly default: string | null;
            readonly terminal: boolean;
            readonly markers: ReadonlyArray<string>;
        }>;
        readonly transitions: ReadonlyArray<{
            readonly from: string;
            readonly event: string;
            readonly place: string;
            readonly target: string | null;
            readonly history: boolean;
            readonly guards: ReadonlyArray<{
                readonly kind: "Check" | "Idle" | "Port" | "Retryable" | "State";
                readonly place: string;
                readonly subject: string | null;
                readonly denyCodes: ReadonlyArray<string>;
            }>;
            readonly actions: ReadonlyArray<{
                readonly kind: string;
                readonly operation: string | null;
            }>;
            readonly updatesMemory: boolean;
            readonly raises: ReadonlyArray<string>;
            readonly sends: number;
            readonly emits: ReadonlyArray<string>;
            readonly copies: ReadonlyArray<{
                readonly raise: string;
                readonly state: string;
                readonly outcome: "handled" | "skipped";
            }>;
            readonly markers: ReadonlyArray<string>;
        }>;
        readonly schedules: ReadonlyArray<{
            readonly name: string;
            readonly state: string;
            readonly send: string;
            readonly onEntry: boolean;
            readonly armOn: ReadonlyArray<string>;
            readonly disarmOn: ReadonlyArray<string>;
            readonly key: ReadonlyArray<{
                readonly name: string;
                readonly sensitive: boolean;
            }> | null;
            readonly restartOn: boolean;
            readonly pauseReasons: ReadonlyArray<string>;
        }>;
        readonly placements: ReadonlyArray<{
            readonly state: string;
            readonly operation: string;
            readonly each: boolean;
        }>;
        readonly outcomes: ReadonlyArray<{
            readonly operation: string;
            readonly outcome: string;
            readonly event: string;
        }>;
        readonly contextReads: ReadonlyArray<{
            readonly slot: string;
            readonly machine: string;
            readonly instance: string | null;
            readonly fields: ReadonlyArray<string>;
            readonly onChange: string | null;
        }>;
        readonly propReactions: ReadonlyArray<{
            readonly prop: string;
            readonly event: string;
        }>;
        readonly fragments: ReadonlyArray<{
            readonly name: string;
            readonly id: string;
            readonly at: string;
            readonly kind: "subroutine" | "trait";
            readonly each: {
                readonly of: string;
                readonly max: number | null;
            } | null;
            readonly exits: ReadonlyArray<string>;
            readonly callbacks: ReadonlyArray<string>;
            readonly guards: ReadonlyArray<string>;
            readonly emits: ReadonlyArray<string>;
            readonly operations: ReadonlyArray<string>;
        }>;
        readonly rules: {
            readonly invariants: ReadonlyArray<{
                readonly name: string;
                readonly state: string | null;
            }>;
            readonly turns: ReadonlyArray<{
                readonly name: string;
                readonly on: string | null;
            }>;
            readonly terminals: ReadonlyArray<string>;
        };
    }>;
    readonly fragments: ReadonlyArray<{
        readonly id: string;
        readonly persisted: boolean;
        readonly memory: ReadonlyArray<{
            readonly name: string;
            readonly sensitive: boolean;
        }>;
        readonly props: ReadonlyArray<{
            readonly name: string;
            readonly sensitive: boolean;
        }>;
        readonly initial: string;
        readonly events: ReadonlyArray<{
            readonly name: string;
            readonly fields: ReadonlyArray<{
                readonly name: string;
                readonly sensitive: boolean;
            }>;
            readonly public: boolean;
        }>;
        readonly emits: ReadonlyArray<{
            readonly name: string;
            readonly fields: ReadonlyArray<{
                readonly name: string;
                readonly sensitive: boolean;
            }>;
            readonly public: boolean;
        }>;
        readonly states: ReadonlyArray<{
            readonly path: string;
            readonly parent: string | null;
            readonly default: string | null;
            readonly terminal: boolean;
            readonly markers: ReadonlyArray<string>;
        }>;
        readonly transitions: ReadonlyArray<{
            readonly from: string;
            readonly event: string;
            readonly place: string;
            readonly target: string | null;
            readonly history: boolean;
            readonly guards: ReadonlyArray<{
                readonly kind: "Check" | "Idle" | "Port" | "Retryable" | "State";
                readonly place: string;
                readonly subject: string | null;
                readonly denyCodes: ReadonlyArray<string>;
            }>;
            readonly actions: ReadonlyArray<{
                readonly kind: string;
                readonly operation: string | null;
            }>;
            readonly updatesMemory: boolean;
            readonly raises: ReadonlyArray<string>;
            readonly sends: number;
            readonly emits: ReadonlyArray<string>;
            readonly copies: ReadonlyArray<{
                readonly raise: string;
                readonly state: string;
                readonly outcome: "handled" | "skipped";
            }>;
            readonly markers: ReadonlyArray<string>;
        }>;
        readonly schedules: ReadonlyArray<{
            readonly name: string;
            readonly state: string;
            readonly send: string;
            readonly onEntry: boolean;
            readonly armOn: ReadonlyArray<string>;
            readonly disarmOn: ReadonlyArray<string>;
            readonly key: ReadonlyArray<{
                readonly name: string;
                readonly sensitive: boolean;
            }> | null;
            readonly restartOn: boolean;
            readonly pauseReasons: ReadonlyArray<string>;
        }>;
        readonly placements: ReadonlyArray<{
            readonly state: string;
            readonly operation: string;
            readonly each: boolean;
        }>;
        readonly outcomes: ReadonlyArray<{
            readonly operation: string;
            readonly outcome: string;
            readonly event: string;
        }>;
        readonly contextReads: ReadonlyArray<{
            readonly slot: string;
            readonly machine: string;
            readonly instance: string | null;
            readonly fields: ReadonlyArray<string>;
            readonly onChange: string | null;
        }>;
        readonly propReactions: ReadonlyArray<{
            readonly prop: string;
            readonly event: string;
        }>;
        readonly fragments: ReadonlyArray<{
            readonly name: string;
            readonly id: string;
            readonly at: string;
            readonly kind: "subroutine" | "trait";
            readonly each: {
                readonly of: string;
                readonly max: number | null;
            } | null;
            readonly exits: ReadonlyArray<string>;
            readonly callbacks: ReadonlyArray<string>;
            readonly guards: ReadonlyArray<string>;
            readonly emits: ReadonlyArray<string>;
            readonly operations: ReadonlyArray<string>;
        }>;
        readonly rules: {
            readonly invariants: ReadonlyArray<{
                readonly name: string;
                readonly state: string | null;
            }>;
            readonly turns: ReadonlyArray<{
                readonly name: string;
                readonly on: string | null;
            }>;
            readonly terminals: ReadonlyArray<string>;
        };
    }>;
    readonly operations: ReadonlyArray<{
        readonly machine: string;
        readonly name: string;
        readonly contract: string;
        readonly verb: string;
        readonly concurrency: string;
        readonly keyFields: ReadonlyArray<string>;
        readonly inputFields: ReadonlyArray<string>;
        readonly idempotency: "attempt" | ReadonlyArray<string>;
        readonly services: ReadonlyArray<string>;
    }>;
    readonly domains: ReadonlyArray<{
        readonly id: string;
        readonly entity: string;
        readonly fields: ReadonlyArray<string>;
    }>;
    readonly sends: ReadonlyArray<{
        readonly from: string;
        readonly place: string;
        readonly event: string;
        readonly count: number;
        readonly note: string | null;
    }>;
    readonly warnings: ReadonlyArray<{
        readonly code: string;
        readonly subjects: ReadonlyArray<string>;
    }>;
    readonly appFingerprint: string;
};

declare const Model: Schema.Codec<Model>
```

### render

`function`

Prints a Model as text, its canonical JSON or Mermaid.

**When to use**

To show an app's structure to a person, a tool or a diagram renderer.

**Details**

Synchronous and deterministic: equal Models give equal text.

**Signature**

```ts
declare function render(model: Model, format: ModelFormat): string
```

### ModelFormat

`type`

The formats [`render`](#render) prints a Model in.

**Signature**

```ts
export type ModelFormat = "text" | "json" | "mermaid";
```

### RuntimeCut

`type`

One read of a Runtime's state, as plain data: every live actor's snapshot, each write lane,
each owed ending, each armed timer, the uses of each identity and the lifecycle.

**Details**

Actors are named by their stored key (machine, then name). A lane's `operation` is the
definition's operation name, `contract` its contract's id, `state` InFlight or Held (an Idle lane
is not listed), `phase` its head's phase tag, `key` its key text (none for an unkeyed operation)
and `retryCount` its head's re-sends. An owed row's `delivery` is its delivery tag. A timer's
`dueAt` is known for a schedule only. `lifecycle` is the Runtime's life: Inert, Booting, Open, Failed, Disposing, Disposed or
Stopped.
`Ds` is the Runtime's app's definitions: snapshots and operation names are theirs.

**Signature**

```ts
export type RuntimeCut<Ds extends AnyDefinition = AnyDefinition> = {
    readonly sequence: number;
    readonly now: number;
    readonly version: number;
    readonly work: ReadonlyArray<CutWork>;
    readonly actors: ReadonlyArray<{
        readonly actor: ActorKey;
        readonly snapshot: SnapshotOf<Ds>;
        readonly props: Values;
        readonly revision: number;
        readonly mailbox: number;
        readonly schedules: ReadonlyArray<CutSchedule>;
        readonly placements: ReadonlyArray<string>;
        readonly incarnations: ReadonlyArray<{
            readonly address: string;
            readonly status: "active" | "frozen";
        }>;
        readonly issues: ReadonlyArray<Diagnostic>;
        readonly uses: ReadonlyArray<Use>;
    }>;
    readonly lanes: ReadonlyArray<{
        readonly actor: ActorKey;
        readonly operation: OperationOf<Ds>;
        readonly contract: string;
        readonly state: "InFlight" | "Held";
        readonly key: Option.Option<string>;
        readonly attempt: AttemptId;
        readonly keyedBy: ReadonlyArray<KeyedByIn<Ds>>;
        readonly phase: Phase["_tag"];
        readonly retryCount: number;
    }>;
    readonly owed: ReadonlyArray<{
        readonly actor: ActorKey;
        readonly operation: OperationOf<Ds>;
        readonly attempt: Option.Option<AttemptId>;
        readonly channel: Channel;
        readonly reason: string;
        readonly delivery: Delivery["_tag"];
    }>;
    readonly timers: ReadonlyArray<{
        readonly kind: Alarm["_tag"];
        readonly actor: Option.Option<ActorKey>;
        readonly dueAt: Option.Option<number>;
    }>;
    readonly uses: ReadonlyArray<{
        readonly actor: ActorKey;
        readonly uses: ReadonlyArray<Use>;
    }>;
    readonly lazyEntries: ReadonlyArray<{
        readonly id: string;
        readonly state: "Inactive" | "Adopted";
    }>;
    readonly releasing: ReadonlyArray<{
        readonly operation: string;
        readonly key: string;
        readonly age: number;
        readonly overdue: boolean;
    }>;
    readonly resources: ReadonlyArray<{
        readonly key: string;
        readonly operation: string;
        readonly state: "Empty" | "Landed";
        readonly holds: number;
    }>;
    readonly streams: ReadonlyArray<{
        readonly operation: string;
        readonly key: string;
        readonly state: string;
        readonly drop: Option.Option<number>;
        readonly proof: Option.Option<string>;
        readonly flags: ReadonlyArray<string>;
        readonly last: Option.Option<{
            readonly value: unknown;
            readonly at: number;
        }>;
        readonly bookmark: Option.Option<unknown>;
        readonly filled: boolean;
        readonly owesMissed: boolean;
        readonly reconnects: number;
    }>;
    readonly domains: ReadonlyArray<{
        readonly entity: string;
        readonly records: number;
        readonly queued: number;
    }>;
    readonly persistence: "Persisted" | "NoPersistence" | "SecondTabNoPersistence";
    readonly lifecycle: Life["_tag"];
    readonly hydration: {
        readonly payloads: ReadonlyArray<{
            readonly id: string;
            readonly capturedAt: number;
            readonly inserted: ReadonlyArray<ActorKey>;
            readonly held: ReadonlyArray<ActorKey>;
        }>;
        readonly staged: ReadonlyArray<{
            readonly key: string;
            readonly capturedAt: number;
        }>;
    };
};
```

### CutSchedule

`type`

A schedule's timer in the cut: running with when it is due, or paused with the time it has left
and the reasons that pause it; a keyed one's key beside it.

**Signature**

```ts
export type CutSchedule = {
    readonly name: string;
    readonly status: "running";
    readonly dueAt: number;
    readonly key: Option.Option<Values>;
} | {
    readonly name: string;
    readonly status: "paused";
    readonly left: number;
    readonly pausedBy: ReadonlyArray<string>;
    readonly key: Option.Option<Values>;
};
```

### CutWork

`type`

Work the Runtime has open and what it waits for: a write's reply or its release, a read's
answer, a stream's next value, or a released call's end.

**Signature**

```ts
export type CutWork = {
    readonly kind: "write" | "read" | "stream" | "release";
    readonly operation: string;
    readonly waitsFor: "reply" | "release" | "answer" | "values" | "end";
};
```

### OperationOf

`type`

An operation name of any of the app's definitions.

**Signature**

```ts
export type OperationOf<Ds extends AnyDefinition> = Ds extends AnyDefinition ? keyof Parts<Ds>["Operations"] & string : never;
```

### PhaseTag

`type`

A write lane head's phase, as the cut's `phase` names it.

**Signature**

```ts
export type PhaseTag = Phase["_tag"];
```

## Live Inspector Sinks

### attachInspector

`function`

Attaches a callback or a bounded buffer to a Runtime's evidence.

**When to use**

In development tools and tests, to watch every Runtime decision in order.

**Details**

Each record carries the Runtime-wide sequence and is delivered on a later task, after the
publication it describes, redacted: a sensitive value is `hmac:` plus 64 hex characters. A sink
attached before `ready()` resolves sees every record from sequence 1; a later one first gets a
`Missed` record and a `Snapshot` of the cut. A callback that throws detaches itself, and its
`drain` and `dispose` reject with `InspectorSinkFailed`. A send through `handle` adds an `Origin`
record (the prop or callback, input kind and trust) ahead of its turn's evidence. Passing `{ capacity? }` returns an
[`InspectorBuffer`](#inspectorbuffer) of the newest `capacity` records, `RuntimeDefaults.inspectorCapacity` by
default.

**Gotchas**

- A callback attaches to one Runtime once; attaching it again throws `InspectorAlreadyAttached`.
- A capacity that is negative, fractional or not finite throws `InvalidInspectorCapacity`.

**Signature**

```ts
declare function attachInspector(runtime: Runtime, callback: (record: InspectorRecord) => void): InspectorAttachment

declare function attachInspector(runtime: Runtime, options: InspectorOptions): InspectorBuffer
```

### InspectorOptions

`type`

What `attachInspector` accepts beside a callback: a bounded buffer's capacity, or the default.

**Signature**

```ts
export type InspectorOptions = {
    readonly capacity?: number;
};
```

### InspectorAttachment

`type`

A callback's attachment: `drain` resolves once every record accepted when it was called is
delivered; `dispose` delivers that prefix and detaches.

**Signature**

```ts
export type InspectorAttachment = {
    readonly drain: () => Promise<void>;
    readonly dispose: () => Promise<void>;
};
```

### InspectorBuffer

`type`

A bounded buffer of a Runtime's inspector records.

**Details**

`snapshot()` returns the newest `capacity` records in sequence order; overflow drops the oldest.
`clear()` empties the window and keeps the sequence. `drain()` resolves once every record
accepted when it was called is in the window; `dispose()` does the same, then detaches.

**Signature**

```ts
export type InspectorBuffer = {
    readonly drain: () => Promise<void>;
    readonly dispose: () => Promise<void>;
    readonly snapshot: () => {
        readonly records: ReadonlyArray<InspectorRecord>;
    };
    readonly clear: () => void;
};
```

### InspectorRecord

`type`

One record an inspector sink receives: an evidence record with its Runtime-wide sequence, a
send's origin through `handle`, the
mark of what a late sink missed, the redacted cut a late sink starts from, or the diagnostic of
another sink that failed (no sequence of its own: `after` names the record whose delivery threw).

**Details**

Every value a record carries is redacted: a sensitive value is `hmac:` plus 64 hex characters.

**Signature**

```ts
export type InspectorRecord = Data.TaggedEnum<{
    Evidence: {
        sequence: number;
        evidence: DigestedEvidence;
    };
    Origin: {
        after: number;
        actor: readonly [
            machine: string,
            name: string
        ];
        event: string;
        origin: Origin;
    };
    Missed: {
        through: number;
    };
    Snapshot: {
        sequence: number;
        cut: Digested;
    };
    SinkFailed: {
        after: number;
        diagnostic: Diagnostic;
    };
}>;
```

### Digested

`type`

A value as it leaves the process: plain JSON, each sensitive value a `hmac:` digest.

**Signature**

```ts
export type Digested = {
    readonly [field: string]: JsonValue;
};
```

### DigestedEvidence

`type`

An evidence record as it leaves the process: its tag, and its fields as [`Digested`](#digested) data.

**Signature**

```ts
export type DigestedEvidence = {
    readonly _tag: Evidence["_tag"];
} & Digested;
```

## Evidence & Trace Files

### trace

`const`

Exports, imports and projects Story Traces.

**When to use**

To keep a Story run's evidence as a file, read it back, and compare or measure runs.

**Details**

`export` returns the canonical bytes of the redacted Trace; `import` validates bytes and returns
the Trace, or throws the one FlowError that refused them. Both are synchronous and need no App.
Projections read Traces and run no application code: `sections` the closed list of sections,
`summary` counts and each actor's timeline, `compare` the first fact that differs (or
`ArtifactIdentityMismatch` across apps), `coverage` what a Model declares and no Trace exercised.

**Gotchas**

- An imported Trace is for export and the projections; printing one is not supported.

**Signature**

```ts
declare const trace: TraceTools
```

### Evidence

`type`

One Runtime decision, in the order it happened.

**Details**

Each record is accepted with the publication it describes; a host attaches a sink with
`attachInspector`.

**Signature**

```ts
export type Evidence = Data.TaggedEnum<{
    Turn: {
        actor: Who;
        event: string;
        from: string;
        to: string;
        parts: ReadonlyArray<Part>;
        steps: ReadonlyArray<StepShown>;
        skipped: ReadonlyArray<string>;
        members: ReadonlyArray<Member>;
    };
    ListRepair: {
        actor: Who;
        address: string;
        keys: ReadonlyArray<string>;
    };
    Exited: {
        actor: Who;
        address: string;
        fragment: string;
        exit: string;
    };
    Called: {
        actor: Who;
        address: string;
        fragment: string;
        callback: string;
    };
    Minted: {
        operation: string;
        attempt: string;
        actor: Who;
        key: Values;
    };
    Sent: {
        operation: string;
        attempt: string;
    };
    Ended: {
        operation: string;
        attempt: Option.Option<string>;
        channel: Channel;
        reason: string;
        actor: Who;
    };
    Delivered: {
        operation: string;
        attempt: Option.Option<string>;
        event: string;
        actor: Who;
    };
    Parked: {
        operation: string;
        attempt: Option.Option<string>;
    };
    Unparked: {
        operation: string;
        attempt: Option.Option<string>;
    };
    Recorded: {
        operation: string;
        attempt: Option.Option<string>;
        why: RecordedWhy;
    };
    Unhandled: {
        actor: Who;
        event: string;
    };
    InvalidInput: {
        actor: Who;
        operation: string;
    };
    RefetchDropped: {
        actor: Who;
        operation: string;
    };
    InvalidUpdate: {
        actor: Who;
        store: Option.Option<string>;
        operation: string;
    };
    InvalidKey: {
        actor: Who;
        store: Option.Option<string>;
        operation: string;
        contract: string;
        field: string;
    };
    SendTargetAbsent: {
        actor: Who;
        event: string;
        reason: SendDrop;
        sender: Option.Option<Who>;
    };
    Denied: {
        actor: Who;
        event: string;
        reasons: ReadonlyArray<string>;
    };
    Schedule: {
        actor: Who;
        schedule: string;
        address: string;
        action: ScheduleAction;
        key: Option.Option<Values>;
        reasons: ReadonlyArray<string>;
        dueAt: Option.Option<number>;
        left: Option.Option<number>;
    };
    Lane: {
        kind: LaneFact;
        operation: string;
        attempt: Option.Option<string>;
    };
    Issue: {
        code: LiveIssueCode;
        ending: Option.Option<CleanupOf>;
        slot: Option.Option<string>;
    };
    Incarnated: {
        actor: Who;
    };
    Finished: {
        actor: Who;
    };
    RuntimeDisposed: {};
    Published: {
        actor: Who;
        incarnation: string;
        why: Why;
        state: string;
        memory: Values;
        instances: ReadonlyArray<Shown>;
    };
    Emitted: {
        actor: Who;
        address: string;
        name: string;
        payload: Values;
    };
    Heard: {
        actor: Who;
        address: string;
        name: string;
        payload: Values;
        handler: number;
        turn: number;
        commit: number;
    };
    PropsChanged: {
        actor: Who;
        props: Values;
    };
    Reported: Reported;
    HoldForgotten: {
        actor: Who;
        operation: string;
        record: string;
    };
    SlowWork: {
        work: "turn" | "capture";
        input: Input["_tag"];
        ms: number;
        budgetMs: number;
    };
    TurnStorm: {
        actor: Who;
        operation: string;
        failures: number;
    };
    EndedWithWork: {
        actor: Who;
        work: "read" | "stream";
        operation: string;
    };
    DiscardedOnRelease: {
        actor: Who;
        store: Option.Option<string>;
        operation: string;
        count: number;
    };
    DeliveryDenied: {
        actor: Who;
        operation: string;
        event: string;
    };
    StreamDown: {
        actor: Who;
        store: Option.Option<string>;
        operation: string;
        reason: string;
    };
    StreamFlagged: {
        flag: StreamFlag;
        operation: string;
        key: string;
    };
    Stale: {
        entity: string;
        key: string;
    };
    ContestedField: {
        entity: string;
        key: string;
        field: string;
    };
    HiddenOrder: {
        domain: string;
        entry: string;
        records: ReadonlyArray<string>;
    };
    VersionRequiredOnDelta: {
        entity: string;
        key: string;
    };
    PredictionFault: {
        operation: string;
        attempt: string;
        field: Option.Option<string>;
    };
    RecordHeld: {
        entity: string;
        key: string;
        attempt: string;
    };
    RepairOverdue: {
        entity: string;
        key: string;
    };
    GuardContradicted: {
        operation: string;
        attempt: string;
    };
}>;
```

### EvidenceOf

`type`

The one [`Evidence`](#evidence) variant a tag names; a misspelt tag does not compile.

**Signature**

```ts
export type EvidenceOf<T extends Evidence["_tag"]> = Extract<Evidence, {
    readonly _tag: T;
}>;
```

### LaneFact

`type`

A lane fact that is not an ending's disposition.

**Signature**

```ts
export type LaneFact = "Superseded" | "Released" | "InFlight" | "NothingToResend" | "StorageFailure" | "StorageSilent" | "CancelMissed";
```

### ReportCode

`type`

A code a boot report names.

**Signature**

```ts
export type ReportCode = {
    readonly [C in Code]: (typeof CATALOG)[C]["report"] extends true ? C : never;
}[Code];
```

### ActorKey

`type`

The text an identity is stored under, made only by `actorKey`.

**Signature**

```ts
export type ActorKey = string & Brand.Brand<"flow-state/ActorKey">;
```

### AttemptId

`type`

An Attempt's id, made by the world's mint, or decoded from a saved record by its Schema.

**Signature**

```ts
export type AttemptId = string & Brand.Brand<"flow-state/AttemptId">;
```

### Use

`type`

Who holds a use of an identity.

**Signature**

```ts
export type Use = "story" | "host" | "component" | "context" | "hydrate";
```

### Channel

`type`

The channel an ending was decided on.

**Signature**

```ts
export type Channel = "failure" | "notSent" | "success" | "unknown";
```

### TraceTools

`type`

The Trace tools: export and import, and the projections.

**Signature**

```ts
export type TraceTools = {
    readonly export: (run: Trace) => Uint8Array;
    readonly import: (bytes: Uint8Array) => Trace;
    readonly sections: (run: Trace, filters?: TraceFilters) => TraceSections;
    readonly summary: (run: Trace) => TraceSummary;
    readonly compare: (a: Trace, b: Trace) => Result.Result<TraceComparison, FlowError>;
    readonly coverage: (model: Model, runs: ReadonlyArray<Trace>) => TraceCoverage;
};
```

### TraceSections

`type`

The closed list of a Trace's sections, each the sequences of the events it holds.

**Signature**

```ts
export type TraceSections = {
    readonly [S in Section]: ReadonlyArray<number>;
};
```

### TraceSummary

`type`

A Trace's counts, per-actor timeline of sequences and outcome.

**Signature**

```ts
export type TraceSummary = {
    readonly outcome: "completed" | "failed";
    readonly counts: Readonly<Record<string, number>>;
    readonly actors: ReadonlyArray<{
        readonly actor: string;
        readonly sequences: ReadonlyArray<number>;
    }>;
};
```

### TraceFilters

`type`

What a section projection keeps: each filter is data, and an omitted one keeps everything.

**Signature**

```ts
export type TraceFilters = {
    readonly actor?: string;
    readonly attempt?: string;
    readonly read?: string;
    readonly entity?: {
        readonly key: string;
        readonly sequence: number;
    };
    readonly issuesOnly?: boolean;
};
```

### TraceComparison

`type`

The answer of comparing two Traces: equal, or the first fact that differs.

**Signature**

```ts
export type TraceComparison = Data.TaggedEnum<{
    Equal: {};
    Different: {
        fact: string;
    };
}>;
```

### TraceCoverage

`type`

What no given Trace exercised among a Model's declarations, each by its place.

**Signature**

```ts
export type TraceCoverage = {
    readonly transitions: ReadonlyArray<string>;
    readonly denyCodes: ReadonlyArray<string>;
    readonly outcomes: ReadonlyArray<string>;
    readonly schedules: ReadonlyArray<string>;
    readonly sends: ReadonlyArray<string>;
};
```

# Inspect

`import { ... } from "flow-state/inspect"`

A Runtime's evidence and its inspection cut.

## attachInspector

*const*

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
`InspectorBuffer` of the newest `capacity` records, `RuntimeDefaults.inspectorCapacity` by
default.

**Gotchas**

- A callback attaches to one Runtime once; attaching it again throws `InspectorAlreadyAttached`.
- A capacity that is negative, fractional or not finite throws `InvalidInspectorCapacity`.

## inspect

*const*

Reads a Runtime's state as a `RuntimeCut`, or an app's structure as a `Model`.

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

## Model

*const*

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

## trace

*const*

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

## render

*const*

Prints a Model as text, its canonical JSON or Mermaid.

**When to use**

To show an app's structure to a person, a tool or a diagram renderer.

**Details**

Synchronous and deterministic: equal Models give equal text.

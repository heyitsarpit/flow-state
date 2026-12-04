# Errors

`7 exports` · `import { ... } from "flow-state"`

Boundary FlowError values, structured diagnostics, codes, and safe formatting. See the [Errors](/production/errors) guide or [API overview](/reference).

---

## Errors & Diagnostics

### FlowError

`class`

Every Flow failure at a host boundary: one error with a closed code and every finding.

**Details**

`diagnostics` is never empty and `code` is its first entry's code: the failure that names the
boundary. A construction lists every violation it found, in declaration order, each with its
field path. `cause` keeps the failure Flow wraps whole, in the process only: no renderer prints
it.

**Signature**

```ts
declare class FlowError extends Data.TaggedError("FlowError")<{
  readonly code: Code;
  readonly diagnostics: readonly [Diagnostic, ...Array<Diagnostic>];
  readonly cause?: unknown;
}> {
  readonly message: string;
  readonly evidence: Option.Option<ReadonlyArray<Evidence>>;
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare class FlowError extends Data.TaggedError("FlowError")<{
  readonly code: Code;
  readonly diagnostics: readonly [
    Diagnostic,
    ...Array<Diagnostic>
  ];
  readonly cause?: unknown;
}> {
  readonly message: string
  readonly evidence: Option.Option<ReadonlyArray<{
    readonly _tag: "Called";
    readonly actor: Who;
    readonly address: string;
    readonly fragment: string;
    readonly callback: string;
  } | {
    readonly _tag: "ContestedField";
    readonly entity: string;
    readonly key: string;
    readonly field: string;
  } | {
    readonly _tag: "Delivered";
    readonly operation: string;
    readonly attempt: Option.Option<string>;
    readonly event: string;
    readonly actor: Who;
  } | {
    readonly _tag: "DeliveryDenied";
    readonly actor: Who;
    readonly operation: string;
    readonly event: string;
  } | {
    readonly _tag: "Denied";
    readonly actor: Who;
    readonly event: string;
    readonly reasons: ReadonlyArray<string>;
  } | {
    readonly _tag: "DiscardedOnRelease";
    readonly actor: Who;
    readonly store: Option.Option<string>;
    readonly operation: string;
    readonly count: number;
  } | {
    readonly _tag: "Emitted";
    readonly actor: Who;
    readonly address: string;
    readonly name: string;
    readonly payload: Values;
  } | {
    readonly _tag: "Ended";
    readonly operation: string;
    readonly attempt: Option.Option<string>;
    readonly channel: Channel;
    readonly reason: string;
    readonly actor: Who;
  } | {
    readonly _tag: "EndedWithWork";
    readonly actor: Who;
    readonly work: "read" | "stream";
    readonly operation: string;
  } | {
    readonly _tag: "Exited";
    readonly actor: Who;
    readonly address: string;
    readonly fragment: string;
    readonly exit: string;
  } | {
    readonly _tag: "Finished";
    readonly actor: Who;
  } | {
    readonly _tag: "GuardContradicted";
    readonly operation: string;
    readonly attempt: string;
  } | {
    readonly _tag: "Heard";
    readonly actor: Who;
    readonly address: string;
    readonly name: string;
    readonly payload: Values;
    readonly handler: number;
    readonly turn: number;
    readonly commit: number;
  } | {
    readonly _tag: "HiddenOrder";
    readonly domain: string;
    readonly entry: string;
    readonly records: ReadonlyArray<string>;
  } | {
    readonly _tag: "HoldForgotten";
    readonly actor: Who;
    readonly operation: string;
    readonly record: string;
  } | {
    readonly _tag: "Incarnated";
    readonly actor: Who;
  } | {
    readonly _tag: "InvalidInput";
    readonly actor: Who;
    readonly operation: string;
  } | {
    readonly _tag: "InvalidKey";
    readonly actor: Who;
    readonly store: Option.Option<string>;
    readonly operation: string;
    readonly contract: string;
    readonly field: string;
  } | {
    readonly _tag: "InvalidUpdate";
    readonly actor: Who;
    readonly store: Option.Option<string>;
    readonly operation: string;
  } | {
    readonly _tag: "Issue";
    readonly code: LiveIssueCode;
    readonly ending: Option.Option<CleanupOf>;
    readonly slot: Option.Option<string>;
  } | {
    readonly _tag: "Lane";
    readonly kind: LaneFact;
    readonly operation: string;
    readonly attempt: Option.Option<string>;
  } | {
    readonly _tag: "ListRepair";
    readonly actor: Who;
    readonly address: string;
    readonly keys: ReadonlyArray<string>;
  } | {
    readonly _tag: "Minted";
    readonly operation: string;
    readonly attempt: string;
    readonly actor: Who;
    readonly key: Values;
  } | {
    readonly _tag: "Parked";
    readonly operation: string;
    readonly attempt: Option.Option<string>;
  } | {
    readonly _tag: "PredictionFault";
    readonly operation: string;
    readonly attempt: string;
    readonly field: Option.Option<string>;
  } | {
    readonly _tag: "PropsChanged";
    readonly actor: Who;
    readonly props: Values;
  } | {
    readonly _tag: "Published";
    readonly actor: Who;
    readonly incarnation: string;
    readonly why: Why;
    readonly state: string;
    readonly memory: Values;
    readonly instances: ReadonlyArray<Shown>;
  } | {
    readonly _tag: "RecordHeld";
    readonly entity: string;
    readonly key: string;
    readonly attempt: string;
  } | {
    readonly _tag: "Recorded";
    readonly operation: string;
    readonly attempt: Option.Option<string>;
    readonly why: RecordedWhy;
  } | {
    readonly _tag: "RefetchDropped";
    readonly actor: Who;
    readonly operation: string;
  } | {
    readonly _tag: "RepairOverdue";
    readonly entity: string;
    readonly key: string;
  } | {
    readonly _tag: "Reported";
    readonly code: ReportCode;
    readonly record: Option.Option<string>;
    readonly reason: string;
  } | {
    readonly _tag: "RuntimeDisposed";
  } | {
    readonly _tag: "Schedule";
    readonly actor: Who;
    readonly schedule: string;
    readonly address: string;
    readonly action: ScheduleAction;
    readonly key: Option.Option<Values>;
    readonly reasons: ReadonlyArray<string>;
    readonly dueAt: Option.Option<number>;
    readonly left: Option.Option<number>;
  } | {
    readonly _tag: "SendTargetAbsent";
    readonly actor: Who;
    readonly event: string;
    readonly reason: SendDrop;
    readonly sender: Option.Option<Who>;
  } | {
    readonly _tag: "Sent";
    readonly operation: string;
    readonly attempt: string;
  } | {
    readonly _tag: "SlowWork";
    readonly work: "turn" | "capture";
    readonly input: Input["_tag"];
    readonly ms: number;
    readonly budgetMs: number;
  } | {
    readonly _tag: "Stale";
    readonly entity: string;
    readonly key: string;
  } | {
    readonly _tag: "StreamDown";
    readonly actor: Who;
    readonly store: Option.Option<string>;
    readonly operation: string;
    readonly reason: string;
  } | {
    readonly _tag: "StreamFlagged";
    readonly flag: StreamFlag;
    readonly operation: string;
    readonly key: string;
  } | {
    readonly _tag: "Turn";
    readonly actor: Who;
    readonly event: string;
    readonly from: string;
    readonly to: string;
    readonly parts: ReadonlyArray<Part>;
    readonly steps: ReadonlyArray<StepShown>;
    readonly skipped: ReadonlyArray<string>;
    readonly members: ReadonlyArray<Member>;
  } | {
    readonly _tag: "TurnStorm";
    readonly actor: Who;
    readonly operation: string;
    readonly failures: number;
  } | {
    readonly _tag: "Unhandled";
    readonly actor: Who;
    readonly event: string;
  } | {
    readonly _tag: "Unparked";
    readonly operation: string;
    readonly attempt: Option.Option<string>;
  } | {
    readonly _tag: "VersionRequiredOnDelta";
    readonly entity: string;
    readonly key: string;
  }>>
}
```

</details>

---

### Diagnostic

`const` · `type`

One finding Flow reports: its class, its code, where it is and what was found, with what it says
read from Flow's message table.

**Details**

`path` names the field, identity or bound (strings or finite numbers); `details` holds the safe
values its code names, narrowed by `code`. `summary` and `help` are not stored: they are read
from the code's message entry, so a Diagnostic made from its data alone reads the same. The
value is its own Schema: it encodes and decodes as data, and decoding refuses an unknown code, a
reason outside its code's closed set or a non-finite number.

**Signature**

```ts
export type Diagnostic = {
  readonly [C in Code]: DiagnosticOf<C>;
}[Code];

declare const Diagnostic: Schema.Codec<Diagnostic>
```

---

### Code

`type`

One of Flow's diagnostic codes: a key of `CATALOG`.

**Signature**

```ts
export type Code =
  | "ArtifactIdentityMismatch" | "BlockedByDependents" | "CleanupFailed"
  | "CodecMalformed" | "CodecSchemaMismatch" | "ConcurrentCapture"
  | "ConfigLoadFailed" | "ConflictingActorRef" | "ContextCycle"
  | "CorruptBookmark" | "Defect" | "DehydrateCommitInFlight"
  | "DehydratePersistentSetup" | "DehydrateUnsettled"
  | "DuplicateSession" | "EntityDiscarded" | "EntryLoadFailed"
  | "EntryMismatch" | "EvidenceUnavailable" | "FieldDropped"
  | "FillsOtherKey" | "ForeignActorRef" | "GuardDefect"
  | "HoldWithoutRecord" | "HydrateOutsideProvider"
  | "HydrationCrossRequest" | "HydrationIncompatible"
  | "HydrationMalformed" | "HydrationRejected"
  | "HydrationScopeMismatch" | "IdentityFieldOptional" | "ImpureDefault"
  | "InspectorAlreadyAttached" | "InspectorSinkFailed" | "InstanceReset"
  | "InvalidArtifactOperand" | "InvalidConfiguration" | "InvalidEvent"
  | "InvalidInspectorCapacity" | "InvalidKey"
  | "InvalidLifecycleTransition" | "InvalidStoryEvidence"
  | "InvalidTraceRecord" | "InvalidUsage" | "InvariantViolation"
  | "KeyFieldOptional" | "MissingContextProvider" | "NoDigestKey"
  | "NonDurableContextProvider" | "ObligationCarried"
  | "OldVersionActor" | "OutputFailed" | "RecordKept"
  | "RecordNotPersisted" | "RecordShapeChanged" | "RecordUndecodable"
  | "ReleaseOverdue" | "ReservedStateName" | "RestoreMissingInput"
  | "RunFailed" | "RuntimeDisposed" | "RuntimeNotReady"
  | "SchemaValidation" | "SecondTabNoPersistence" | "SelectedNoKey"
  | "ServerOnlyImport" | "SharedContract" | "StorageFailure"
  | "StorageSilent" | "TwoDefaults" | "TypeFactsUnavailable"
  | "UnboundLane" | "UnencodableValue" | "UnknownNotUncertain"
  | "UserClosure";
```

---

### Classification

`type`

What kind of failure a diagnostic reports.

**Signature**

```ts
export type Classification = "Defect" | "Failure" | "Interruption";
```

---

## Formatting

### render

`function`

Prints one Diagnostic, every unsafe character escaped.

**When to use**

To show a Diagnostic in a terminal, a log or a page: never print its fields raw.

**Details**

`text` (the default) prints the code and class, the path, the summary, the details and the help
on four lines; `terse` prints the code, the path and the summary on one line; `json` prints the
Diagnostic's encoded data with its summary and help, which decodes back to it. Every control
character, line or paragraph separator and bidirectional control in a value is printed as its
`\u` escape, so a value never adds a line or moves a cursor. A Diagnostic holds no location, so
none is printed.

**Signature**

```ts
declare function render(diagnostic: Diagnostic, format?: Format): string
```

**Example**

```ts
const lines = (error: FlowError) => error.diagnostics.map((d) => render(d, "terse"))
```

---

### renderAll

`function`

Prints every Diagnostic of a FlowError in order, and nothing of its Cause.

**When to use**

To show a FlowError: its Cause, stack and fiber ids stay in the process.

**Details**

`text` separates the Diagnostics with a blank line, `terse` prints one per line, and `json`
prints them as one array.

**Signature**

```ts
declare function renderAll(error: FlowError, format?: Format): string
```

---

### Format

`type`

How a Diagnostic is printed: `text` for people (several lines), `terse` one line each, `json`
its encoded data with its summary and help.

**Signature**

```ts
export type Format = "text" | "terse" | "json";
```

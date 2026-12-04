# Property & Sweeps

`import { ... } from "flow-state/testing"`

Seeded property testing, fault pair sweeps, rule verdict evaluation, and coverage. See the [guide](/tooling/testing-and-invariants) or [API overview](/reference).

## Property Testing & Samples

### propertyTest

`function`

Generates runs of a fixture, or of several fixtures in one Runtime, across every seed in order,
resolves with [`PropertyResult`](#propertyresult) when every seed passes, or rejects with
[`PropertyTestFailed`](#propertytestfailed) when any seed fails.

**When to use**

Over a fixture's samples, with the run rules and declared machine rules, to find sequences no
hand-written Story tried. Over several fixtures, to test shared store, network, clock, and tab
interactions.

**Details**

Runs every seed without stopping at the first failure, shrinking only the first failing seed for
each distinct primary failure key (`broken[0].rule`, `unfinished`, `inconclusive`, or
`neverBroke[0]`). Script faults reject immediately with [`StoryScriptFault`](/reference/testing-stories#storyscriptfault).

**Signature**

```ts
declare function propertyTest<const R extends string, Ds extends AnyDefinition>(fixtures: Samples<Ds> | ReadonlyArray<Samples<Ds>>, options: {
    readonly profile: Profile;
    readonly properties: ReadonlyArray<Rule<R, Ds>>;
    readonly seeds: ReadonlyArray<number>;
    readonly quietWithin?: Duration.Input;
} & NoOwnRule<R>): Promise<PropertyResult<Ds, R>>
```

### generate

`function`

Runs one drawing of a fixture's samples, or of several fixtures' in one Runtime, from a seed and
returns the run it gives.

**Signature**

```ts
declare function generate<Ds extends AnyDefinition>(fixtures: Samples<Ds> | ReadonlyArray<Samples<Ds>>, options: {
    readonly drawing: Drawing;
    readonly seed: number;
}): Generated<Ds>
```

### profileTables

`const`

What each drawing draws: a person's steps, the server's answers and the store's writes, each
by weight out of 100, and a run's length as the least and most draws.

**When to use**

Read it to check a profile's draws against its own mix; it is the mix's one source.

**Details**

The usual and stress mixes come from the fixture plan's usual and stress runs (Testing O6).
The lengths give a usual run about a hundred steps and a stress run two to three hundred, the
size of the hand-written long Stories.

**Signature**

```ts
declare const profileTables: {
    steps: Record<Drawing, Table<StepKind>>;
    answers: Record<Drawing, Table<Answer>>;
    writes: Record<Drawing, Table<Write>>;
    lengths: Record<Drawing, readonly [
        number,
        number
    ]>;
}
```

### samplesOf

`function`

Declares a fixture's samples for generated runs.

**When to use**

Once per fixture, beside its Stories, so `propertyTest`, the pair sweep and the fixture's stress
Story draw from what a person, the fake servers and their controls can do.

**Details**

`story` is the fixture's app over its fakes, with no steps, or a machine Story, whose making
step every generated run starts with and whose `props` steps are samples too; `names` are the names its code gives
that Story's setup and fixtures, and `actors` and `servers` are keyed by the names it gives them,
so a printed run reads as the fixture's own code; an actor is ensured with the providers its ref
gives, as the printed `.ensure(ref)` is. `steps` chains the steps a person takes, each one sample.
`edges` are derived from them: each send again with one field at an edge its event Schema
accepts (an empty text, zero, an empty list, `undefined`, `null` or `Option.none()`), which a
generated run draws at a low weight.
`failures` are control words after which the server's next answer is a domain failure;
`landedFailures` those after which it applies the write and still fails; `controls` the other
control words, such as a heal. `values` names events the fixture's code already holds, which a
printed run sends by that name when a sample sends that very value.

**Gotchas**

- A control word changes the server's truth; it never answers a call itself.

**Signature**

```ts
declare function samplesOf<S extends SampledStory>(options: SamplesOptions<S>): Samples<DefinitionsOf<S>>
```

### print

`function`

Prints steps as a chained `Story.app(...)` expression over a fixture's samples, to paste into the
fixture as ordinary Story code.

**Gotchas**

- A step on an actor or server the samples do not name is a script fault.

**Signature**

```ts
declare function print(samples: Samples, id: string, steps: ReadonlyArray<Step>): string
```

### PropertyTestFailed

`class`

Error rejecting [`propertyTest`](#propertytest) when any seed fails a rule, hits a turn/settle limit, or
reaches an inconclusive horizon, carrying the typed [`PropertyResult`](#propertyresult) including `evidence`.

**Signature**

```ts
declare class PropertyTestFailed<S = Scripted, R extends string = string> extends PropertyTestFailedError {
  readonly result: PropertyResult<StoryDefsOf<S>, RuleOf<R>>
  readonly message: string
  toJSON(): {
    _tag: "PropertyTestFailed";
    message: string;
    result: {
        seed: number;
        completedRuns: number;
        evidence: Array<{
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
        }>;
        failures: Array<{
            seed: number;
            rule: "inconclusive" | "unfinished" | RuleOf<R> | ToolingRule;
            breaches: ReadonlyArray<string>;
            drawn: number;
            shrinks: number;
            shrinkBoundHit: boolean;
            fixtures: ReadonlyArray<string>;
            story: string;
            steps: Array<{
                readonly _tag: "advance";
                readonly duration: Duration.Input;
                readonly suspended?: true;
            } | {
                readonly _tag: "advanceNext";
                readonly next: DeadlineMatch;
            } | {
                readonly _tag: "advanceTo";
                readonly to: number;
            } | {
                readonly _tag: "checkpoint";
                readonly name: string;
                readonly settled?: SettledOperation;
            } | {
                readonly _tag: "closeTab";
                readonly tab: Tab;
                readonly inflight: Inflight;
                readonly hide: boolean;
                readonly lostAcked?: number;
            } | {
                readonly _tag: "create";
                readonly machine: string;
                readonly input: Values;
                readonly props: Values;
                readonly remade: boolean;
            } | {
                readonly _tag: "dehydrate";
                readonly label: string;
                readonly within: Duration.Input;
            } | {
                readonly _tag: "detach";
                readonly actor: ActorId;
            } | {
                readonly _tag: "dispose";
                readonly actor: ActorId;
                readonly how: "dispose" | "forget";
            } | {
                readonly _tag: "disposeRuntime";
                readonly forget: boolean;
            } | {
                readonly _tag: "emits";
                readonly actor: ActorId;
                readonly emits: ReadonlyArray<{
                    readonly name: string;
                    readonly payload: Values;
                    readonly address: string;
                }>;
            } | {
                readonly _tag: "ensure";
                readonly actor: ActorId;
                readonly context: Wiring;
            } | {
                readonly _tag: "freeze";
                readonly tab: Tab;
            } | {
                readonly _tag: "hide";
                readonly tab: Tab;
                readonly persisted: boolean;
            } | {
                readonly _tag: "hydrate";
                readonly from: HydrateFrom;
            } | {
                readonly _tag: "inTab";
                readonly tab: Tab;
                readonly steps: ReadonlyArray<Step>;
            } | {
                readonly _tag: "openTab";
                readonly tab: Tab;
                readonly steps: ReadonlyArray<Step>;
            } | {
                readonly _tag: "props";
                readonly actor: ActorId;
                readonly patch: Values;
            } | {
                readonly _tag: "reload";
                readonly tab: Tab;
                readonly reattach: boolean;
                readonly inflight: Inflight;
                readonly hide: boolean;
                readonly lostAcked?: number;
            } | {
                readonly _tag: "render";
                readonly component: string;
                readonly transition: boolean;
            } | {
                readonly _tag: "resume";
                readonly tab: Tab;
            } | {
                readonly _tag: "send";
                readonly actor: ActorId;
                readonly event: Envelope;
            } | {
                readonly _tag: "setContext";
                readonly actor: ActorId;
                readonly context: Values;
            } | {
                readonly _tag: "show";
                readonly tab: Tab;
                readonly persisted: boolean;
            } | {
                readonly _tag: "together";
                readonly steps: ReadonlyArray<Step>;
            } | {
                readonly _tag: "world";
                readonly words: ReadonlyArray<WorldWord | StreamWord>;
            }>;
        }>;
    } | {
        seed: number;
        completedRuns: number;
    };
}
}
```

### Generated

`type`

A generated run: its steps as a Story would hold them (unused words left out), what it recorded,
what was still pending at its horizon, its offline span, each answer and write it drew outside
that span (an answer by seed, endpoint and call count, a write by the draw's digit and count),
and, for several fixtures in one Runtime, how many steps
touched two or more of them (`shared`; 0 for one fixture).

**Gotchas**

- An answer is drawn for each endpoint's next call; further calls of that endpoint within the same
  step are answered at once.

**Signature**

```ts
export type Generated<Ds extends AnyDefinition = AnyDefinition> = {
    readonly steps: ReadonlyArray<StepOf<Ds>>;
    readonly run: StoryRun<never, Ds>;
    readonly pending: ReadonlyArray<string>;
    readonly offline: Option.Option<Span>;
    readonly tally: ReadonlyMap<string, string>;
    readonly shared: number;
};
```

### Drawing

`type`

A drawing: one of the two profiles, or the pair sweep's drive, the usual profile with lost
answers and held and refused writes.

**Signature**

```ts
export type Drawing = Profile | "drive";
```

### Profile

`type`

The profiles a generated run draws with: `usual`, people on a healthy network; `stress`,
everything at once; and `mix`, several apps on one page whose work overlaps: slow and refused
store writes, answers in flight, reloads and an offline span.

**Signature**

```ts
export type Profile = "usual" | "stress" | "mix";
```

### Span

`type`

A stretch of a run's virtual time, from its start up to its end, in milliseconds, and the
indices of the steps that open and close it in the run's steps.

**Signature**

```ts
export type Span = {
    readonly from: number;
    readonly until: number;
    readonly fromStep: number;
    readonly untilStep: number;
};
```

### PropertyResult

`type`

Summary report returned when [`propertyTest`](#propertytest) completes or carried on [`PropertyTestFailed`](#propertytestfailed).

**Signature**

```ts
export type PropertyResult<Ds extends AnyDefinition = AnyDefinition, R extends string = string> = {
    readonly seed: number;
    readonly completedRuns: number;
    readonly failures: ReadonlyArray<Failure<R>>;
    readonly evidence: ReadonlyArray<EvidenceIn<Ds>>;
};
```

### Failure

`type`

A generated run that broke a property: its seed, the rule, the breaches of its shrunk run, the
number of draws it was drawn with, the shrink candidates tried (at most 1,000, the bound), the
fixtures it kept, and the shrunk run as steps and printed:
as a Story for one fixture, as steps under a comment line for several.

**Signature**

```ts
export type Failure<R extends string = string> = {
    readonly seed: number;
    readonly rule: FailureRule<R>;
    readonly breaches: ReadonlyArray<string>;
    readonly drawn: number;
    readonly shrinks: number;
    readonly shrinkBoundHit: boolean;
    readonly fixtures: ReadonlyArray<string>;
    readonly steps: ReadonlyArray<Step>;
    readonly story: string;
};
```

### FailureRule

`type`

**Signature**

```ts
export type FailureRule<R extends string = string> = [
    0
] extends [
    1 & R
] ? string : R | ToolingRule | typeof HORIZON_RULE | "unfinished";
```

### Samples

`type`

What a generated run draws its steps from: a fixture's app, the steps a person takes, its actors,
its fake servers and the control words that make them fail, each with the name the fixture gives
it, so a run prints as code to paste into the fixture.

**Signature**

```ts
export type Samples<Ds extends AnyDefinition = AnyDefinition> = {
    readonly id: string;
    readonly story: Story<never, Ds>;
    readonly setup: string;
    readonly fixtures: ReadonlyArray<string>;
    readonly steps: ReadonlyArray<StepOf<Ds>>;
    readonly edges: ReadonlyArray<StepOf<Ds>>;
    readonly actors: ReadonlyArray<{
        readonly name: string;
        readonly actor: ActorId;
        readonly context: Wiring;
    }>;
    readonly servers: ReadonlyArray<{
        readonly name: string;
        readonly server: AnyServer;
    }>;
    readonly failures: ReadonlyArray<WorldWord | StreamWord>;
    readonly landedFailures: ReadonlyArray<WorldWord | StreamWord>;
    readonly controls: ReadonlyArray<WorldWord | StreamWord>;
    readonly values: ReadonlyArray<{
        readonly name: string;
        readonly value: EventIn<Ds>;
    }>;
};
```

## Fault & Reload Sweeps

### pairSweep

`function`

Drives a fixture until a write stands in each phase, then gives it each fault, quiets the world
and applies the properties.

**When to use**

Once per fixture as the deterministic floor of a test gate: every phase a write can hold, crossed
with every fault, each driven once.

**Details**

The drive is the usual profile with lost answers and held and refused writes, from each seed in
turn until every phase in `stopAt` is found (all of `PHASES` drives every seed), so a phase that
only a loss or a held write opens is reached.
The fault is given at the first step boundary where a write of a sampled actor stands in the
phase, and only if the drive's steps replayed put it there again; a lost answer loses the write's
own call (the held call carrying its Attempt's id, when it is its endpoint's oldest), and a
storage refusal refuses the held store write that acknowledges the write when it is the oldest
held one, or else counts only when the write it refuses is issued in a step that began with the
write still in the phase. A reached cell's breaches include work still pending after the quiet
phase and a run that recorded nothing, as `propertyTest` judges them. Every cell is returned:
reached with its breaches, or unreached with why.

**Signature**

```ts
declare function pairSweep<Ds extends AnyDefinition>(samples: Samples<Ds>, options: {
    readonly properties: ReadonlyArray<Rule<string, Ds>>;
    readonly seeds: ReadonlyArray<number>;
    readonly stopAt: ReadonlyArray<Phase["_tag"]>;
    readonly depth?: number;
}): PairSwept
```

### FAULTS

`const`

The faults the pair sweep gives a write in each phase: a reload, a lost answer, a refused storage
write, the actor's disposal, forget and release, and the Runtime's disposal with its bound.

**Signature**

```ts
declare const FAULTS: readonly [
    "reload",
    "lost answer",
    "storage refusal",
    "actor disposal",
    "forget",
    "release",
    "disposal bound"
]
```

### PHASES

`const`

The phases a write's head can stand in, as the pair sweep crosses them.

**Signature**

```ts
declare const PHASES: ReadonlyArray<"Acknowledging" | "Cancelling" | "Held" | "OnWire" | "Recapturing" | "Resending" | "Unsent" | "WaitRecord" | "Withdrawing">
```

### Fault

`type`

One of the pair sweep's faults.

**Signature**

```ts
export type Fault = (typeof FAULTS)[number];
```

### Cell

`type`

One cell of the pair sweep: a phase and a fault. Reached, it holds the rules' breaches and the
run printed as a Story; unreached, why: no drive put a write in the phase, the drive replayed did
not put it there again, or the fault could not fire while a write stood there.

**Signature**

```ts
export type Cell = {
    readonly phase: Phase["_tag"];
    readonly fault: Fault;
    readonly outcome: CellOutcome | UnreachedPhaseOutcome;
};
```

### PairSwept

`type`

What a pair sweep gives: every cell, and its sequences' report.

**Signature**

```ts
export type PairSwept = {
    readonly cells: ReadonlyArray<Cell>;
    readonly sequences: Sequences;
};
```

### Sequences

`type`

What a pair sweep's sequences reached: the distinct whole-state summaries first reached at each
depth from 2, where the search saturated (no new summary) or the depth it was bounded to, the
report, the verbs its sequences crossed, the host words its alphabet draws, its two-witness checks and their
mismatches, the restores that brought back no committed cut, and every sequence that broke a
rule, printed as a Story.

**Signature**

```ts
export type Sequences = {
    readonly depths: ReadonlyArray<{
        readonly depth: number;
        readonly summaries: number;
    }>;
    readonly saturated: Option.Option<number>;
    readonly bounded: number;
    readonly report: string;
    readonly verbs: ReadonlyArray<string>;
    readonly hostWords: ReadonlyArray<string>;
    readonly witnessed: number;
    readonly mismatches: ReadonlyArray<string>;
    readonly restores: ReadonlyArray<string>;
    readonly failures: ReadonlyArray<{
        readonly verbs: ReadonlyArray<string>;
        readonly story: string;
        readonly breaches: ReadonlyArray<string>;
    }>;
};
```

## Verdicts & Rule Coverage

### verdictOf

`function`

Judges project run rules, built-in tooling rules, and declared machine/fragment rules over a
finished run, sorting breaks by step ascending then invariants-first declaration order and
resolving `expectBroken` and `off` switches.

**Details**

`verdictOf` is pure over its inputs: every rule check is isolated with `Result.try` so throws
become `RuleThrew` breaks (which never satisfy `expectBroken`), while `off` keeps a rule's check
from running (`TerminalLeft` cannot be silenced).

**Signature**

```ts
declare function verdictOf<const R extends string, Ds extends AnyDefinition, Names extends string = never, C = Cut<Ds>>(run: StoryRun<Names, Ds, C>, runRules: ReadonlyArray<Rule<R, NoInfer<Ds>>>, sw: Switch<NoInfer<R | ToolingRule>>): Verdict<R | ToolingRule>
```

### storyCompiled

`function`

Compiles every machine and placed fragment of a Story subject once, enforces per-definition
`RulesDiffer` consistency across all machines and fragments, and proves declared `terminals`
statically (memoized per compiled definition).

**Signature**

```ts
declare function storyCompiled(subject: Subject): CompiledStory
```

### buildRunIndex

`function`

Builds the O(N) [`RunIndex`](#runindex) used by project run rules from a finished run's evidence.

**Signature**

```ts
declare function buildRunIndex(run: AnyStoryRun): RunIndex
```

### ruleCoverage

`function`

Summarizes declared rule coverage across a list of finished Story runs: exercised count, total
active rules, per-placement observation counts, unseen reasons, silenced rules, and rule-free
subjects.

**When to use**

Pass the list of `StoryRun` values from a suite to check that declared machine and fragment
rules were exercised across runs and to inspect unseen states, events, or unplaced fragment
slots.

**Signature**

```ts
declare function ruleCoverage(runs: ReadonlyArray<StoryRun<never, AnyDefinition, unknown>>): RuleCoverage
```

### Horizon

`const` · `type`

Horizon reason describing why a generated run judged nothing or did not settle cleanly.

**Signature**

```ts
export type Horizon = Data.TaggedEnum<{
    Pending: {
        pending: ReadonlyArray<string>;
    };
    NoEvidence: {};
    Unshared: {};
    Arbitrary: {
        reason: string;
    };
}>;

declare const Horizon: {
  readonly Arbitrary: (args: {
    readonly reason: string;
}) => {
    readonly _tag: "Arbitrary";
    readonly reason: string;
}
  readonly NoEvidence: (args: void) => {
    readonly _tag: "NoEvidence";
}
  readonly Pending: (args: {
    readonly pending: ReadonlyArray<string>;
}) => {
    readonly _tag: "Pending";
    readonly pending: ReadonlyArray<string>;
}
  readonly Unshared: (args: void) => {
    readonly _tag: "Unshared";
}
  readonly $is: <Tag extends Horizon["_tag"]>(tag: Tag) => (u: unknown) => u is Extract<Horizon, { readonly _tag: Tag }>
  readonly $match: Data.TaggedEnum.Constructor<Horizon>["$match"]
}
```

### StoryFailed

`class`

A Story run whose [`Verdict`](#verdict) did not pass cleanly (`broken`, `neverBroke`, or `unfinished`):
rejects `story.run()` carrying both the computed `verdict` and the recorded `run` with its trace.
Its `message` and `toJSON` leave the process, so every secret the run learned is a digest in them.

**Signature**

```ts
declare class StoryFailed extends Data.TaggedError("StoryFailed")<{
    readonly verdict: Verdict;
    readonly run: StoryRun;
}> {
  readonly message: string
  toJSON(): {
    _tag: "StoryFailed";
    message: string;
    verdict: {
        neverBroke: ReadonlyArray<string>;
        unfinished: Option.Option<"Turns" | "Settle">;
        inconclusive: Option.Option<Horizon>;
        broken: Array<{
            rule: string;
            step: number;
            tab: TabOpen;
            at: string;
            summary: string;
            evidence: Array<{
                readonly _tag: "Commit";
                readonly version: number;
                readonly frame: Option.Option<number>;
                readonly cause: number;
                readonly nowReads: ReadonlyArray<number>;
            } | {
                readonly _tag: "Report";
                readonly owner: string;
                readonly parent: Option.Option<string>;
                readonly heardBy: "closer" | "parent";
                readonly causes: number;
            } | {
                readonly _tag: "Request";
                readonly input: Readonly<Record<string, unknown>>;
                readonly status: CallStatus;
                readonly server: string;
                readonly endpoint: string;
            } | {
                readonly _tag: "Runtime";
                readonly evidence: Evidence;
            } | {
                readonly _tag: "SelectorThrow";
                readonly actor: Who;
                readonly selector: number;
                readonly snapshot: number;
                readonly cached: boolean;
            } | {
                readonly _tag: "Step";
                readonly index: number;
                readonly step: Step;
            } | {
                readonly _tag: "Task";
                readonly owner: string;
                readonly task: number;
                readonly key: string;
                readonly phase: "started" | Ending<never>["_tag"];
                readonly failed: boolean;
            } | {
                readonly _tag: "Write";
                readonly purpose: Purpose;
                readonly keys: ReadonlyArray<string>;
                readonly removes: ReadonlyArray<string>;
                readonly acknowledges: ReadonlyArray<string>;
                readonly status: WriteBatchStatus["status"];
                readonly reason: Option.Option<StorageReason>;
            }>;
        }>;
    };
    storyId: string;
}
}
```

### Verdict

`type`

Final verdict computed by [`verdictOf`](#verdictof) for a finished Story run.

**Signature**

```ts
export type Verdict<R extends string = string> = {
    readonly broken: ReadonlyArray<Broken<R>>;
    readonly neverBroke: ReadonlyArray<R>;
    readonly unfinished: Option.Option<"Turns" | "Settle">;
    readonly inconclusive: Option.Option<Horizon>;
};
```

### Rule

`type`

A project run rule judged over a finished run and its [`RunIndex`](#runindex).

**Signature**

```ts
export type Rule<R extends string = string, Ds extends AnyDefinition = AnyDefinition> = {
    readonly rule: R;
    readonly broken: (run: StoryRun<never, Ds>, index: RunIndex) => ReadonlyArray<Broken<R>>;
};
```

### ToolingRule

`type`

Built-in tooling rules judged automatically by [`verdictOf`](#verdictof) over a finished Story run.

**Signature**

```ts
export type ToolingRule = "UnusedWireRule" | "CleanupLeft" | "PromisePending" | "PublicationDrift" | "RuleThrew" | "TerminalLeft";
```

### Expect

`type`

Expected failure entry passed inside `expectBroken` to narrow matching broken rules by optional
step, actor, or predicate.

**Signature**

```ts
export type Expect<R extends string = string> = {
    readonly rule: R;
    readonly step?: number;
    readonly actor?: ActorRef;
    readonly where?: (b: Broken<R>) => boolean;
};
```

### Switch

`type`

Rule switching configuration supplied to [`verdictOf`](#verdictof) or Story `.rules(...)`.

**Signature**

```ts
export type Switch<R extends string = string> = {
    readonly expectBroken: ReadonlyArray<Expect<R>>;
    readonly off: ReadonlyArray<R>;
};
```

### Broken

`type`

One broken rule reported by [`verdictOf`](#verdictof).

**Signature**

```ts
export type Broken<R extends string = string> = {
    readonly rule: R;
    readonly step: number;
    readonly tab: TabOpen;
    readonly at: string;
    readonly evidence: ReadonlyArray<TraceRecord>;
    readonly summary: string;
};
```

### RunIndex

`type`

Pre-built O(N) evidence index handed to each project run rule's `broken(run, index)`.

**Signature**

```ts
export type RunIndex = {
    readonly byActor: ReadonlyMap<string, ReadonlyArray<Evidence>>;
    readonly byKind: ReadonlyMap<Evidence["_tag"], ReadonlyArray<Evidence>>;
};
```

### CompiledStory

`type`

Static compilation record extracted by [`storyCompiled`](#storycompiled) for one Story app subject.

**Signature**

```ts
export type CompiledStory = {
    readonly machines: ReadonlyMap<string, Compiled>;
    readonly rulesById: ReadonlyMap<string, CompiledRules>;
    readonly terminalProofs: ReadonlyArray<TerminalProof>;
    readonly declared: ReadonlyArray<DeclaredRuleSlot>;
    readonly noRules: ReadonlyArray<string>;
};
```

### RuleCoverage

`type`

Aggregated declared-rule coverage across a set of [`StoryRun`](/reference/testing-stories#storyrun) values.

**Signature**

```ts
export type RuleCoverage = {
    readonly exercised: number;
    readonly total: number;
    readonly entries: ReadonlyArray<RuleCoverageEntry>;
    readonly unseen: ReadonlyArray<RuleCoverageUnseen>;
    readonly off: ReadonlyArray<string>;
    readonly noRules: ReadonlyArray<string>;
};
```

### RuleCoverageEntry

`type`

Coverage count and status for one exercised rule placement across one or more runs.

**Signature**

```ts
export type RuleCoverageEntry = {
    readonly rule: string;
    readonly at: string;
    readonly seen: number;
    readonly status: "checked" | "expected";
};
```

### RuleCoverageUnseen

`type`

Unseen rule entry naming the placement and why no check ran for it.

**Signature**

```ts
export type RuleCoverageUnseen = {
    readonly rule: string;
    readonly at: string;
    readonly reason: string;
};
```

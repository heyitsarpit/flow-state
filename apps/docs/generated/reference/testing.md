# Testing

`import { ... } from "flow-state/testing"`

Stories, fakes, the project config and the store contract.

## forkReloads

*const*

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

## Story

*const*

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

## defineConfig

*const*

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

@example
```ts
import { defineConfig } from "flow-state/testing"
import { CheckoutApp } from "./app/app.ts"

export default defineConfig({
  apps: [{ app: CheckoutApp, stories: ["features/**\/*.story.ts"] }],
})
```

## storeContract

*const*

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

## StoryFrame

*const*

Renders an app's real components from one frame of a run, starting nothing.

**When to use**

To show what a Story's run looked like at a frame: in a component test, a story book or a player.

**Details**

It is `FlowProvider` over a frame Surface (`frameSurface`): actors the frame holds read their
snapshot there; an ensuring hook for one it lacks returns the pre-attach snapshot and is a gap;
a lookup the frame lacks returns null; `useNow` reads the frame's time; a click sends nothing.

## Fake

*const*

Stands in for the world outside the app in a Story.

**When to use**

`Fake.server` once per outside system, with its truth, endpoints (`Fake.call`) and controls
(`Fake.control`); a port fake is a plain `Layer.effect` of the app's own service over it, given
to `Story.app` as a fixture. `Fake.storage` holds or refuses the run's store writes. `Fake.world`
runs a port fake outside a Story, as a contract test does.

**Details**

A handler is pure and synchronous: `handle(truth, request)` returns the next truth and an Exit of
the endpoint's own Schemas (`failure: Schema.Never` for none). Truth lives in the run and lasts across reloads. Wire words act on
an endpoint's next call (`hold`, `drop`) or its oldest held call (`release`, or `lose`, which
runs the handler as release does and loses its answer); they decide
delivery, never the answer, which is always a handler's. A call no word acts on is answered at
once. `cleanup("dies" | "fails")` arms the endpoint's next held call: interrupted, its cleanup
dies with `FakeCleanupDied` or fails with `FakeCleanupFailed`, as a request whose abort handler
throws does.

`lost` names the error a lost answer fails with, once per server: the port's own (`() => new
NoResponse()`), so a port fake passes every call through with no mapping. An endpoint's failure
Schema may be the port's error class, so the server answers with it directly. A server behind no
port names `Fake.Lost`.

```ts
const Bank = Fake.server("Bank", { truth, initial, endpoints, lost: () => new NoResponse() })
const BankFake = Layer.effect(BankApi, Effect.map(Bank, (bank) => BankApi.of({ transfer: bank.transfer })))
```

**Gotchas**

- A held call never released is never answered; only the commit's own deadline ends it.
- An endpoint or control named like a member of an Effectable (`pipe`, `asEffect`, `toJSON`,
  `toString`) shadows it.

## FakeCleanupDied

*class*

A fake call's cleanup died as the call was interrupted: the defect of `cleanup("dies")`.

## FakeCleanupFailed

*class*

A fake call's cleanup failed as the call was interrupted: the typed error of `cleanup("fails")`.

## FakeClosed

*class*

A fake call's connection closed after its server handled it, so the answer was lost: the error
`close()` gives a server that stands behind no port. A transport binding such as `Fake.http` maps it.

## FakeLost

*class*

A fake call's answer was lost: the lost error of a server that stands behind no port, such as one
that only holds truth for its controls. A server behind a port names the port's own error instead.

## FakeRefused

*class*

A fake call's connection was refused before it reached its server: the error `refuse()` gives a
server that stands behind no port. A transport binding such as `Fake.http` maps it.

## MUTATION_KINDS

*const*

The mutations of a stored text, one per item of the records' alphabet: per key, per envelope,
per shape node, per relation and per reference row. `Fake.storage.mutate(kind)` applies one to
the run's store.

## HOST_EVENTS

*const*

The one host-event alphabet: every event of a Story's world as data.

**Details**

The store words are each batch's answer (`land`, `refuse`, `release`), a held batch (`hold`), a
closed connection (`close`), a refused load, a dying open's fate (`fateAbort`, `fateLand`), and
the two dishonest words, `lostAcked` and `wipe`, under which what the store acknowledged is gone.
The page words are `hide`, `show`, the death's `pagehide` or `crash`, and `freeze` and `resume`,
which the host never hears: the hide has already run on the way to a freeze, and a frozen page
runs no task. Generated runs draw every honest word.

## AmbiguousRead

*class*

A read that could name two things, such as a checkpoint at a settlement its step reached twice.

## DuplicateFixture

*class*

Two fixtures provide one service, found before either is built.

## InvalidDuration

*class*

An advance by a negative, infinite or unparsable duration, or to an instant before now.

## Step

*const*

The step words a script writes by hand, with the matchers for `Step`.

**Details**

An actor's steps (ensure, detach, send, dispose) are written with the Story's own words, which
take only its app's refs and each ref's own events; a hand-written actor step would name any
machine and any envelope.

## StoryFakeError

*class*

A broken fake: a route, input, handler, stream or answer the fake cannot serve.

## StoryInvalidCommand

*class*

A Story word that cannot act now, such as a release with nothing held or a detach with no use.

## StoryScriptFault

*class*

A run's fault of its script, not of the app: it rejects `run()` before any verdict.

## SubjectAbsent

*class*

A step names something the run does not have: a machine the app does not run, a server, endpoint
or control outside its world, or a settlement its step never reached.

## Tab

*const*

Declares a tab of a Story by its name.

**When to use**

Once per extra page a Story opens, as a constant beside the Story: `openTab(second, build)`
opens it, `inTab(second, build)` acts on it again, and the page words take it.

**Gotchas**

- Two Tab values of one name in one Story, or a declared `Tab("main")`, are the script fault
  `DuplicateTab`: a tab is its value, and the root chain already is `main`.

## evidenceOf

*const*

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

## publishedOf

*const*

Every snapshot one actor published in a run, in order, its state and memory typed by its
definition.

**When to use**

To assert on each memory an actor published between two steps, which a checkpoint, a single
cut, cannot show.

## turnsOf

*const*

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

## generate

*const*

Runs one drawing of a fixture's samples, or of several fixtures' in one Runtime, from a seed and
returns the run it gives.

## profileTables

*const*

What each drawing draws: a person's steps, the server's answers and the store's writes, each
by weight out of 100, and a run's length as the least and most draws.

**When to use**

Read it to check a profile's draws against its own mix; it is the mix's one source.

**Details**

The usual and stress mixes come from the fixture plan's usual and stress runs (Testing O6).
The lengths give a usual run about a hundred steps and a stress run two to three hundred, the
size of the hand-written long Stories.

## propertyTest

*const*

Generates runs of a fixture, or of several fixtures in one Runtime, across every seed in order,
resolves with `PropertyResult` when every seed passes, or rejects with
`PropertyTestFailed` when any seed fails.

**When to use**

Over a fixture's samples, with the run rules and declared machine rules, to find sequences no
hand-written Story tried. Over several fixtures, to test shared store, network, clock, and tab
interactions.

**Details**

Runs every seed without stopping at the first failure, shrinking only the first failing seed for
each distinct primary failure key (`broken[0].rule`, `unfinished`, `inconclusive`, or
`neverBroke[0]`). Script faults reject immediately with `StoryScriptFault`.

## PropertyTestFailed

*class*

Error rejecting `propertyTest` when any seed fails a rule, hits a turn/settle limit, or
reaches an inconclusive horizon, carrying the typed `PropertyResult` including `evidence`.

## print

*const*

Prints steps as a chained `Story.app(...)` expression over a fixture's samples, to paste into the
fixture as ordinary Story code.

**Gotchas**

- A step on an actor or server the samples do not name is a script fault.

## samplesOf

*const*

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

## buildRunIndex

*const*

Builds the O(N) `RunIndex` used by project run rules from a finished run's evidence.

## Horizon

*const*

Constructors and matchers for `Horizon`.

## StoryFailed

*class*

A Story run whose `Verdict` did not pass cleanly (`broken`, `neverBroke`, or `unfinished`):
rejects `story.run()` carrying both the computed `verdict` and the recorded `run` with its trace.
Its `message` and `toJSON` leave the process, so every secret the run learned is a digest in them.

## storyCompiled

*const*

Compiles every machine and placed fragment of a Story subject once, enforces per-definition
`RulesDiffer` consistency across all machines and fragments, and proves declared `terminals`
statically (memoized per compiled definition).

## verdictOf

*const*

Judges project run rules, built-in tooling rules, and declared machine/fragment rules over a
finished run, sorting breaks by step ascending then invariants-first declaration order and
resolving `expectBroken` and `off` switches.

**Details**

`verdictOf` is pure over its inputs: every rule check is isolated with `Result.try` so throws
become `RuleThrew` breaks (which never satisfy `expectBroken`), while `off` keeps a rule's check
from running (`TerminalLeft` cannot be silenced).

## ruleCoverage

*const*

Summarizes declared rule coverage across a list of finished Story runs: exercised count, total
active rules, per-placement observation counts, unseen reasons, silenced rules, and rule-free
subjects.

**When to use**

Pass the list of `StoryRun` values from a suite to check that declared machine and fragment
rules were exercised across runs and to inspect unseen states, events, or unplaced fragment
slots.

## FAULTS

*const*

The faults the pair sweep gives a write in each phase: a reload, a lost answer, a refused storage
write, the actor's disposal, forget and release, and the Runtime's disposal with its bound.

## PHASES

*const*

The phases a write's head can stand in, as the pair sweep crosses them.

## pairSweep

*const*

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

## recordLiterals

*const*

Every string literal the record codecs name (channels, holds, tags, statuses): the other valid
values a literal slot of a saved record may be swapped for.

## writerDecodes

*const*

Whether a saved record's JSON decodes, strictly, by the one Shape codec of its kind that the
writer encodes with and the boot decodes with: an actor key's position, a work key's work, an
entry key's saved read entry, an entity key's saved record.

**When to use**

As a test's oracle of what the writer can emit: it is the codec itself, so it cannot accept more.

## traceView

*const*

Projects a finished Story run into the flat, sanitized plain-JS view shared with `flow trace --format json`.

**When to use**

In tests and code-mode scripts that inspect events, checkpoints or memory diffs directly in process
without CLI startup overhead.

**Details**

Strips `Flow.private` fields by default (pass `{ includePrivate: true }` to keep them), hides
routine `Task`, `Report` and `flush landed` `Write` noise unless `{ all: true }`, aliases long
attempt ids (`pay#1`), emits shallow `diff` records on `published` events by default (`{ full: true }`
adds full `memory`), and escapes terminal control and bidirectional characters.

@example
```ts
const view = traceView(run)
const issues = view.events.filter((e) => e.kind === "issue" || e.kind === "denied")
```

## frameSurface

*const*

A recorded frame's Surface: the UI under it reads the frame's snapshots, starts nothing, and
its sends are inert, reaching only observers.

**When to use**

To render the app's real components from one frame of a run (`StoryFrame` wraps it), or to read
what a screen declares at that frame with `observe`.

**Details**

An actor the frame lacks reads its pre-attach snapshot and is a gap of the frame; `useNow` reads
the frame's time. After each inert send it republishes the same frame, so a controlled input
returns to the frame's value. It always registers declarations.

## observe

*const*

Observes a Surface's declarations and firings from now on.

**When to use**

To read what a screen declares (each Connection: actor, renderer, prop, element, what it sends)
and to hear each gesture's send (each Fired record, with its origin).

**Details**

A live Surface registers only the refs that attach after the first `observe`: attach it before
the UI mounts. A frame Surface always registers.

## definePresentation

*const*

Describes how to present one app or machine Story: each scene names one of its checkpoints.

**When to use**

To turn a Story into a demo or a walkthrough that `play` or `StoryPlayer` shows over the app's
own UI.

**Details**

A scene applies from its checkpoint's frame until the next scene. The Story is not run here.

**Gotchas**

- A scene naming a checkpoint the Story lacks throws `InvalidConfiguration` at its path.

## play

*const*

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

## StoryPlayer

*const*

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

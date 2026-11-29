# Core

`import { ... } from "flow-state"`

Definitions, machines, contracts, apps and the Runtime.

## resource

*const*

Declares a resource: a server read with its key and lookup.

**When to use**

In a `*.contracts.ts` file, once per server read; a definition maps its endings with
`operations`.

## transaction

*const*

Declares a transaction: a server write with its key, concurrency and commit.

**When to use**

In a `*.contracts.ts` file, once per server write; a definition maps its endings with
`operations`.

**Details**

The commit puts `attempt.id` on the wire as the idempotency key; every send of one Attempt
carries the same id and input.

## stream

*const*

Declares a reactive stream contract (`"every"` event log or `"latest"` coalesced value).

**When to use**

Bind inside a definition's `operations` using `.outcomes(...)` and place in active states via
`O.x.subscribe(...)` or `O.x.subscribe.each(...)`.

## entity

*const*

Declares an entity: a server record type with its fields, its primary key and, optionally, the
field the server bumps on every change.

**When to use**

Once per record type, in a `*.entities.ts` file; domains name it in their reads, writes and
listens, and a Runtime keeps one confirmed copy of each record.

**Details**

`primaryKey` and `version` name fields; the version is a number, Date or bigint field outside the
key. The face carries `Record` and `Key` Schemas, `order` for list reads, `patch` and `delete`
for predictions, `delta` and `row` for pushed changes, and `get` to read a record from a
snapshot.

@example
```ts
const Card = entity({
  id: "Kanban/Card",
  fields: { id: Schema.String, title: Schema.String, revision: Schema.Number },
  primaryKey: "id",
  version: "revision",
})
const title = (card: typeof Card.Record.Type) => card.title
```

## and

*const*

All of the conditions hold.

## between

*const*

The operand lies between two bounds, both included.

## contains

*const*

The list operand contains the value.

## eq

*const*

The operands are equal.

## gt

*const*

The left operand is greater.

## gte

*const*

The left operand is greater or equal.

## isNull

*const*

The operand is null.

## lt

*const*

The left operand is less.

## lte

*const*

The left operand is less or equal.

## not

*const*

The condition does not hold.

## oneOf

*const*

The operand is one of a list.

## or

*const*

Any of the conditions holds.

## overlaps

*const*

The range operand overlaps two bounds.

## serverMatches

*const*

The server decides: the store never rules the record in or out on this term.

## domain

*const*

Declares a domain: what each of an app's operations means for its entities' records, so one
store keeps them coherent across every machine.

**When to use**

Once per area of records, in a `*.domain.ts` file; a definition binds it into `operations` with
`Domain.outcomes({ ... })`.

**Details**

A list read must read every input in its condition, pages or `ignoring`; one that does not is
refused (UncoveredReadInput).

## listen

*const*

Declares a domain listen on an `every` stream: how its items become record changes, and which
list answers it covers.

**When to use**

Inside `domain(id, { ... })`, once per stream that pushes record changes.

## read

*const*

Declares a domain read on a resource: `.one(Entity)` for one record, `.list(Entity, records)`
for a list, `.derivedFrom(Entity, fields)` for a value the server derives from records.

**When to use**

Inside `domain(id, { ... })`, once per read whose answer names records.

## write

*const*

Declares a domain write on a transaction: what its success answers with (`.one`, `.list`), what
it predicts and what it confirms.

**When to use**

Inside `domain(id, { ... })`, once per write whose success or prediction names records.

## Feed

*const*

Signal constructors, catch-up helpers, `Feed.callback`, and scoped `Feed.multiplex` adapters
for Flow streams.

## definition

*const*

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

## machine

*const*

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

## rules

*const*

Builds typed, reusable rules bound to one `Definition` or `Machine`, attachable via `.rules(shared)`.

**When to use**

Extract rule definitions shared across several machines constructed from one definition so each
machine reports identical rules without duplication (`RulesDiffer` stays satisfied).

**Gotchas**

- Attaching the resulting build to a machine of any other definition fails type checking and
  produces `RulesWrongSubject` at construction.

## subroutine

*const*

Declares a subroutine: a fragment that is a state, with its own states, entered at its default
and left by its exits.

**When to use**

For a step a host goes into and comes out of with an answer: a host places it as a state
(`{ CHALLENGE: Subroutine }`), fills its `input`, its `callbacks` and one handler per exit.

**Details**

Its face is a definition's, with `exits` and `callbacks` tokens beside `S`, `E` and `O`. An
exit is a target as a state is: a bare `exits.X` wherever a bare `S.X` works, `exits.X.from(f)`
for its payload.

## trait

*const*

Declares a trait: a fragment of memory and handlers placed on a machine's root or on a state,
one instance, or one copy per entry of a host list with `.each`.

**When to use**

For state a host repeats or several hosts share: a host places it in `traits` (`F`, `F.each`,
`F.resumable()`, `F.resetOn(Schema)`), raises its `hostEvents` and `events` with `E.slot.X`,
fills its `Flow.input` fields with `input` and hears its callbacks.

**Details**

Its face is a definition's: `M`, `S`, `E`, `O` and the `Event`, `State`, `Input` and `Memory`
Schemas, so a helper is typed with `typeof Trait.Memory.Type`; `callbacks` names its ports.

## send

*const*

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

@example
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

## Diagnostic

*const*

`Diagnostic`'s Schema and constructor.

## FlowError

*class*

Every Flow failure at a host boundary: one error with a closed code and every finding.

**Details**

`diagnostics` is never empty and `code` is its first entry's code: the failure that names the
boundary. A construction lists every violation it found, in declaration order, each with its
field path. `cause` keeps the failure Flow wraps whole, in the process only: no renderer prints
it.

## render

*const*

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

@example
```ts
const lines = (error: FlowError) => error.diagnostics.map((d) => render(d, "terse"))
```

## renderAll

*const*

Prints every Diagnostic of a FlowError in order, and nothing of its Cause.

**When to use**

To show a FlowError: its Cause, stack and fiber ids stay in the process.

**Details**

`text` separates the Diagnostics with a blank line, `terse` prints one per line, and `json`
prints them as one array.

## deny

*const*

A guard's refusal with a literal code.

**When to use**

Return it from a guard that declines: `memory.ready || deny("NotReady")`.

## Flow

*const*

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

## Outcome

*const*

How a commit classifies its ending.

**When to use**

Inside a commit, `Outcome.success(value)` turns an answer into a success, `Outcome.failure(e)`
says this send definitely did not do it, and `Outcome.unknown(e)` says it may have happened. A
plain error is a failure; a defect is unknown `Defect`.

## actorRef

*const*

Names a shared actor. Inert.

**When to use**

`actorRef(machine, value)` names a machine with `Flow.input` fields by those fields of `value`;
`actorRef(machine, "name")` names a machine with no input by a literal name.

**Details**

An actor is its machine plus its input: the input fields are encoded with their Schemas, in
field-name order, so a reorder or a field beyond the input names the same actor. The value is
checked where the ref is used: an ensure, send or dispose throws SchemaValidation naming a
field its Schema refuses.

## app

*const*

Declares an app: the closed list of machines a Runtime may run.

**When to use**

Once per application, in `app.ts`; `runtimeSetup` takes it.

**Gotchas**

- Unknown fields, two machines with one id, one machine under two keys, or two contracts with
  one id throw one `FlowError` naming every entry.
- A lazy entry `{ id, load, context? }` is not loaded: its id is checked against every other
  entry's, and a lazy machine an eager entry's wiring names is checked with the eager ones.

## check

*const*

Evaluates a public event's guards against a snapshot without mutating state or running a turn.

## GuardOutcome

*const*

Constructors and matchers for `GuardOutcome`.

## runtimeSetup

*const*

Sets up a Runtime over an app: `construct()` is synchronous and inert.

**When to use**

Once per host. `construct()` builds the Runtime; `ready()` starts it.

**Gotchas**

- A setup with an unknown or wrong-kind field, or an app `app` refuses, throws one
  `FlowError` naming each field.

## RuntimeDefaults

*const*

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

## ReadRow

*const*

Constructors and matchers for `ReadRow`.

## FeedFailure

*const*

Constructors and matchers for `FeedFailure`.

## connect

*const*

Connects a DOM declaration to its element: listens for each declared event and registers its
Connections; returns the disconnect.

## handle

*const*

The DOM `handle`, with its declare, callback, skip and presenting.

## surfaceOf

*const*

A live Runtime's Surface: its actors are the Runtime's own and their sends run.

**When to use**

To mount a raw DOM screen with `connect`, or to hand a `FlowProvider` its Runtime as a Surface;
`observe` reads its declarations from `flow-state/testing`.

**Details**

One Surface per Runtime: two calls return the same one. It registers declarations only while an
observer is attached.

---
proposal public-types-convention
status proposed 2026-11-24
description Proposes a public-types convention, a Types item per open Task and a type-level guard; asks 5 questions.
---
# Public types convention (proposed)

**Bottom line:** every public word Flow hands out is typed the way `definition` is: one generic face that keeps the
declaration's literals, tokens and Schemas derived from it, `.Type` members users type helpers from, and no public
signature looser than what the declaration knows, pinned by two-sided type tests in `tests/types/` from the
requirements commit. This proposal states that convention as eight rules (PT1 to PT8), replaces the type clause of the
Epic's Correctness line with a pointer to it plus a per-Task "Types:" item, adds one type-level guard, drafts the
"Types:" item for 21 open Tasks, and asks five questions.

**Status:** proposed. Nothing here is decided. No Epic, Task, Plan, Spec or code was changed.

**Why now:** the Fragments slice shipped `trait` and `subroutine` as `door<(config: FragmentConfig, body:
BodyFunction) => Container>` (`git show d5e8accc^:packages/flow-state-v3/src/fragment.ts`, lines 202 and 211), though
its Correctness line asked for full typing. Reviews passed it; the user caught it and the fix landed in commit
`d5e8accc`. Of the open Tasks, only T22, T76, T127, T128, T111, T30, T106 and T149 to T152 state type expectations;
the rest rely on the generic clause.

**Read first:** code:packages/flow-state-v3/src/definition.ts#Definition,
code:packages/flow-state-v3/src/derive.ts#Parts, code:packages/flow-state-v3/src/fragment-types.ts#Fragment,
code:packages/flow-state-v3/src/entry.ts#door, @spec.Types.R1, @spec.Types.R13, @spec.Types.R15, @spec.Types.I1,
@task.V3.T113, @task.V3.T144, `wiki/tasks/V3/epic.task` ("Building a Task", Correctness).

## 1. The convention

**Public types convention** [open: 2026-11-24; recommend A] (Q1). Eight rules, each drawn from how the machine types are
built today. Much of it already exists for definitions as @spec.Types.R1, @spec.Types.R13, @spec.Types.R15 and
@spec.Types.I1. The convention widens it from "a definition" to every public word: declarations (definition, trait,
subroutine, contracts, entities, streams, lazy entries), handles, Story and Fake words, CLI and inspection models.

### PT1. One generic face carries the declaration's literals

A public constructor is generic over the parts of its config, with `const` type parameters where a literal matters
(ids, event names, state names, schedule names). It returns one face type instantiated with those parameters, and the
face carries the declaration under the phantom key `Declared`
(code:packages/flow-state-v3/src/derive.ts#Declared). Today: `definition` is `door<<const States, const Ev, …,
const Id, …>(config) => Definition<States, Ev, In, M, O, Cx, Id, Sch, Tr, false, Em, Pr>>`
(code:packages/flow-state-v3/src/definition.ts#definition); `trait` and `subroutine` return `Trait<…>` and
`Subroutine<…>`, which are `Fragment<{ definition: Definition<…, true> }>`
(code:packages/flow-state-v3/src/fragment-types.ts#Trait).

### PT2. Tokens and Schemas are derived, never echoed

Every type a reader needs is computed from the face by the one derivation module: `Parts<D>` reads `[Declared]` and
`id` (`derive.ts`), and the face's `M`, `S`, `E`, `O` tokens and `Event`, `State`, `Input`, `Memory`, `Snapshot`,
`Emits`, `Props` Schemas are instantiations of `derive.ts` and `tokens.ts` types. The config itself stays off the face
(@task.V3.T113). A new declaration kind reuses `Parts` and its rows; it never writes its own `infer` patterns over
`[Declared]` and never restates a config field as a hand-written type.

### PT3. `.Type` is how users name a part

Every Schema and token on a face has `.Type`, and a helper written outside a body types itself from it, with no
hand-written shape (@task.V3.T144's rule `no-hand-typed-callback` keeps that true in fixtures). The fixtures do this 42
times today, for example code:packages/flow-state-v3/fixtures/services/shop/machines/pay.ts#withCard:

```ts
const Pay = definition({                                    // existing: definition
  id: "Shop/Pay",                                           // user-defined: "Shop/Pay"
  states: ["IDLE", "PAYING"],
  events: { PayRequested: { paymentMethodId: Schema.String } },
  memory: { intentId: Flow.input(Schema.String) },          // existing: Flow.input
});

const withCard = ({ memory, event }: {                      // user-defined: withCard
  readonly memory: typeof Pay.Memory.Type;                  // existing: Memory, .Type
  readonly event: typeof Pay.E.PayRequested.Type;           // existing: E, .Type
}) => ({ intentId: memory.intentId, paymentMethodId: event.paymentMethodId });
```

A helper that takes a body's tokens uses `Flow.BodyTokens<typeof Pay>`
(code:packages/flow-state-v3/src/derive.ts#BodyTokens).

### PT4. No public signature looser than the declaration

No exported constructor, handle method, Story or Fake word takes or returns `object` (or `Container`), `Values`,
`unknown`, `any` or an `Any*` type where the declaration knows more. Three looser forms stay, each stated where it
sits:

- **The widening default.** `Machine<D extends AnyDefinition = AnyDefinition>`, `Actor<D>`, `Snapshot<D>`,
  `Story<Names, Ds>` default to the erased definition so that a handle of one machine reads as a handle of any
  (@spec.Types.I12). Every constructor still returns the instantiated form, and a type test pins that `X<typeof D>`
  assigns to `X`.
- **The outside boundary.** A value from outside Flow's types (a slot's encoded side, a fake server's truth before
  decode) is `unknown` with a `FLOW_STATE_ALLOW_UNKNOWN` reason on the line (`tools/lint-bomb/FLOW-STATE.md`).
- **The stated widening** of @spec.Types.R3 (a schedule metadata's `output`).

### PT5. Families are typed evenly

Words that are siblings have the same face members, from one list. Definition, trait and subroutine share `M`, `S`,
`E`, `O` and the Schemas; resource, transaction and stream share input, output and key typing; `Story.app`,
`Story.machine` and `Story.fragment` type `read`, `send`, checkpoints and evidence the same way. Today
`Fragment<X>` hand-lists the keys it shows (`Pick<…, "id" | "M" | "S" | "E" | "O" | "Event" | "State" | "Input" |
"Memory">`, code:packages/flow-state-v3/src/fragment-types.ts#Fragment), so `Emits`, `Props` and `Snapshot` do not
reach a fragment, and a new face member needs a second edit.

### PT6. Erased types sit behind the face only

The implementation is written on erased types (`ErasedConfig`, `Values`, `Container`), and the typed face meets it at
the named crossing `door` (@spec.Types.R13, code:packages/flow-state-v3/src/entry.ts#door). The public signature
passed to `door` is the generic face; the erased one is only the `run` argument. The Fragments bug was a `door` whose
public signature was itself the erased one.

Before (the shipped Fragments slice):

```ts
export const trait = door<(config: FragmentConfig, body: BodyFunction) => Container>(  // existing: door
  "trait",
  (config: FragmentConfig, body: BodyFunction) => fragmentOf("trait", config, body),
);
```

After (commit `d5e8accc`, abridged to its first and last parameters):

```ts
export const trait = door<                                  // existing: door
  <const Hosted extends Events = Empty, const Id extends string = string,
   D extends AnyDefinition = TraitDefinition<Hosted, Empty, Empty, Empty, Id, Empty, Empty>,
   B extends FragmentBody<D> = FragmentBody<D>>(
    config: SharedConfig<Hosted, Empty, Empty, Empty, Empty, Id, Empty, Empty, Empty>,
    body: BodyOf<NoInfer<D>, Empty, Empty, B>,
  ) => Trait<Hosted, Empty, Empty, Empty, Id>               // existing: Trait (typed face)
>("trait", (config: FragmentConfig, body: BodyFunction) => fragmentOf("trait", config, body));
```

### PT7. Type tests are two-sided

Each claim in a "Types:" item is pinned in three ways, as `tests/types/public.test-d.ts` and `channels.test-d.ts` do:

- an exact positive: `expectTypeOf(x).toEqualTypeOf<…>()`. `not.toBeAny()` and `toExtend` are not a pin on their own
  (3 and 5 uses today, e.g. `fragments.test-d.ts:26`); each sits beside an exact pin of the same value;
- a negative: `// @ts-expect-error <Spec rule>: <why>` on a misspelt or wrong value, beside an exact positive of the
  same parameter, so the error cannot come from the type having collapsed to `never`;
- a user helper typed from `.Type` or `BodyTokens`, with no hand-written shape, used where the Task's fixture uses it.

```ts
expectTypeOf(Pay.Memory.Type).toEqualTypeOf<{ readonly intentId: string }>();  // exact positive
expectTypeOf(Pay.E.PayRequested.Type).toEqualTypeOf<{ readonly paymentMethodId: string }>();
// @ts-expect-error Machines O1: a misspelt event is a type error
void Pay.E.PayRequestd;
expectTypeOf(PayMachine).toEqualTypeOf<Machine<typeof Pay>>();  // the widening pin's typed side
expectTypeOf<Machine<typeof Pay>>().toExtend<Machine>();        // and its erased side
```

### PT8. Where type tests live, and when

In `tests/types/<area>.test-d.ts`, inside the type check (`tsconfig.json` excludes only the `pending/` folders), written
in the Task's requirements commit and never staged in `tests/pending/` or a fixture's `pending/`. How they are red
before the build is Q4.

## 2. The Correctness line

**Correctness wording** [open: 2026-11-24; recommend A] (Q2). The Epic's Correctness item, which every Task copies,
keeps its other clauses; its type clause becomes a pointer, and each Task adds one "Types:" item beside it.

Before (`wiki/tasks/V3/epic.task`, "Building a Task"):

```text
… a test runs the Story; type tests show the feature is typed fully and correctly, the way a user would expect
(two-sided pins, and no annotations needed in user code); each new runtime rule has a planted fault …
```

After:

```text
… a test runs the Story; its public types follow the public types convention (PT1 to PT8), stated in the Task's
"Types:" item: each public word the Task adds or changes, its expected type, and a user snippet that types with no
annotation, pinned two-sided in tests/types/ from the requirements commit; a Task that adds no public word says
"Types: none", with why; each new runtime rule has a planted fault …
```

Added: the per-Task "Types:" item (the form @task.V3.T127 already uses), the "Types: none" statement. Dropped: the
unspecific "typed fully and correctly, the way a user would expect" as the only type requirement.

## 3. A guard against erased public returns

**Type-level census** [open: 2026-11-24; recommend A] (Q3). One type test asserts that no function exported from
`src/index.ts` or `src/host/testing/index.ts`, nor any function one level inside an exported namespace (`Flow`,
`Fake`, `Story`, `Step`), returns a type that `object` is assignable to. Before `d5e8accc`,
`ReturnType<typeof trait>` was `Container`, which is `object`, so the test would have failed. A type test needs no
planted fault (Epic, "A new runtime rule is shown red"); it is two-sided by a planted erased namespace. Not compiled
yet: the Task that merges this proposal checks it.

```ts
import type * as Public from "../../src/index.ts";            // existing: the public entry
import type * as Testing from "../../src/host/testing/index.ts";

type Erased<NS> = {                                           // NEW: Erased (test-local)
  readonly [K in keyof NS]: NS[K] extends (...args: never) => infer R ? (object extends R ? K : never) : never;
}[keyof NS];

type ErasedIn<NS> =                                           // NEW: ErasedIn, one namespace level down
  | Erased<NS>
  | {
      readonly [K in keyof NS]: NS[K] extends (...args: never) => unknown
        ? never
        : NS[K] extends object ? `${K & string}.${Erased<NS[K]> & string}` : never;
    }[keyof NS];

expectTypeOf<ErasedIn<typeof Public>>().toEqualTypeOf<never>();
expectTypeOf<ErasedIn<typeof Testing>>().toEqualTypeOf<never>();
// @ts-expect-error a planted public function that returns `object` is named
expectTypeOf<ErasedIn<{ trait: () => object }>>().toEqualTypeOf<never>();
```

Why a type test and not a lint rule: it compares resolved types, so an alias of `object` (`Container`) cannot launder
the erasure past it (whether `Values` is caught the same way is a second plant to try), and it needs none of the
Epic's reasons for a temporary lint rule. Its limit: it checks results, not parameters. An erased parameter shows as
a body or callback that needs an annotation, which each Task's "Types:" snippet catches.

## 4. The "Types:" item per Task

**Per-Task Types items** [open: 2026-11-24; recommend A] (Q5). Each item names the Task's public surface and its
expectation; each snippet must compile with no annotation, and the names marked NEW are the Plan's, not yet built.
Names the Plan has not fixed are marked "name open". Tasks with a Types line already (T22, T76, T127, T128, T111, T30,
T106, T149 to T152) keep it; T127's is quoted as the model.

### P4

**@task.V3.T127 Declared emits at the root** (in progress; build commit `7cb48f7b`). Keeps its item: "`Def.Emits` is
a Schema derived from the declaration, the body's `emits` tokens are typed per name, `actor.onEmit({ Name })` takes a
partial handler set with each payload typed, and a user helper typed from `typeof X.Emits.Type` needs no hand-written
shape".

```ts
const greet = (signedIn: typeof Screen.Emits.SignedIn.Type) => signedIn.email;  // existing: Emits, .Type
const stop = screen.onEmit({ SignedIn: (payload) => greet(payload) });          // existing: onEmit
stop();                                                                          // () => void
```

**@task.V3.T100 Diagnostics completed.** Types: `Diagnostic` and `FlowError` keep their exported Schemas with exact
`.Type`; `code` is the catalog's literal union; `details.reason` is each code's closed reason union, narrowed by
`code`; the one store refusal is one literal; `FlowError.evidence` is typed, not `unknown`; `render` and `renderAll`
(@spec.Operations, "Construction trust") take a `Diagnostic` or `FlowError` and return `string`.

```ts
const help = (error: FlowError) =>                          // existing: FlowError
  error.diagnostics.map((d) => `${d.code}: ${render(d)}`);  // NEW: render
// d.code is the catalog union; a misspelt code compared to it is a type error
```

**@task.V3.T112 Fakes as hostile as the real thing.** Types: `Fake.storage.mutate(kind)` takes the exported
mutation alphabet's literal union; each new `Fake.server` control is typed by the server's own endpoint names, as
`controls` is today (`tests/types/fake.test-d.ts`).

```ts
const kinds = MUTATION_KINDS;                               // NEW: the alphabet as data (name open)
Fake.storage.mutate(kinds[0]);                              // NEW: mutate; kind is the union, not string
// @ts-expect-error Records T2: a kind outside the alphabet
Fake.storage.mutate("melt");
```

**@task.V3.T97 Host tests on Story and Fake.** Types: the props-patch generator word takes the actor's
`PropsPatchOf<D>` (code:packages/flow-state-v3/src/host/actor-handle.ts#LocalActor), so a sample is typed from
`typeof X.Props.Type`. The seam deletion adds no public word.

```ts
const edges: ReadonlyArray<Partial<typeof Pager.Props.Type>> = [{ size: 0 }, { total: 2 ** 53 }];  // existing: Props
Step.propsPatch(pager, edges[0]);                           // NEW: the word (name open)
```

**@task.V3.T129 Toaster.** Types: none of its own; the fixture adds no public word. It replaces "written with no
hand-written type" with the convention: its helpers read `.Type`, and its keyed schedule's key is its Schema's type in
the body and the snapshot.

```ts
const toastOf = (shown: typeof Toaster.Emits.Shown.Type) => shown.id;  // user-defined: Toaster, Shown
```

**@task.V3.T130 Menu.** Types: none of its own (fixture only). Its fragments' helpers read the fragment face
(`typeof Item.Memory.Type`, `Item.exits.Picked`), with no hand-written shape.

```ts
const labelOf = (memory: typeof MenuItem.Memory.Type) => memory.label;  // user-defined: MenuItem
```

**@task.V3.T78 Number input on props and emits.** Types: none of its own (fixture migration). The `Change` emit's
payload is exactly `{ readonly by: number }`, and its Stories' `props(values)` step takes `typeof Stepper.Props.Type`
fields.

```ts
const nudge = (change: typeof Stepper.Emits.Change.Type) => change.by;  // user-defined: Stepper, Change
```

**@task.V3.T73 Combobox, tree, token input.** Types: none of its own (fixtures only). Entries `{ id, ref, label? }`,
the `readOnly` prop and the COMPOSING trait are read through `.Type`, with no hand-written shape.

```ts
const entryLabel = (entry: typeof TokenInput.Memory.Type["entries"][number]) => entry.label ?? entry.id;
```

### P5

**@task.V3.T25 Streams.** Types: `stream({ … })` is generic over its input, output and key like `resource` and
`transaction` (PT5); `delivers` and `position` are literals (`position` a key of `output`); `O.x.subscribe.each(select)`
types `select` from memory and the session's items from `output`; `Fake.stream` is typed by the stream's output
(@plan.Operations.O4).

```ts
const feed = stream({ id: "Sync/Feed", input: { repo: Schema.String },     // NEW: stream
  output: { seq: Schema.Number, body: Schema.String }, key: ["repo"],
  delivers: "every", position: "seq", services: [], subscribe: () => Stream.empty });
// @ts-expect-error Operations O4: position names a field of output
stream({ ...config, position: "sequence" });
```

**@task.V3.T24 Entity store.** Types: `entity({ id, fields, primaryKey, version? })` takes `primaryKey` and `version`
as keys of `fields`; its face has a record Schema with `.Type`; `domain(id, entries)` types `O.Domain.entry` handles
like operation handles (@plan.EntityDomains.O1).

```ts
const Card = entity({ id: "Kanban/Card",                    // NEW: entity
  fields: { id: Schema.String, title: Schema.String }, primaryKey: "id" });
const titleOf = (card: typeof Card.Record.Type) => card.title;  // NEW: Record (name open)
```

**@task.V3.T125 Confirmed records**, **@task.V3.T126 Claims.** Types: none. Both build internal entity records; T125's
"shown by the type" is an internal exhaustiveness pin, not a public word.

**@task.V3.T27 Multi-tab.** Types: none. It builds the Web Lock, `pageshow` and two-tab Stories on existing words.

**@task.V3.T48 Lazy features.** Types: a lazy entry `{ id, load, context? }` in `app({ machines })` checks that
`load` resolves to a `Machine` whose definition id is the entry's literal `id`; a wrong id, a non-machine, a wrong
context provider or a missing `runtimeSetup` service is a type error (@plan.LazyFeatures.O1).

```ts
const shop = app({ id: "Shop", machines: [                  // existing: app
  { id: "Shop/Pay", load: () => import("./pay.ts").then((m) => m.PayMachine) },  // NEW: lazy entry
] });
// @ts-expect-error LazyFeatures O1: the loaded machine's id is not the entry's
app({ id: "Shop", machines: [{ id: "Shop/Cart", load: () => import("./pay.ts").then((m) => m.PayMachine) }] });
```

**@task.V3.T28 IndexedDB and in-memory adapters.** Types: `layerIndexedDb({ database? })` and `layerMemory` are
`Store` Layers with an exact pinned type (no `unknown` error channel), accepted by `runtimeSetup` with no cast
(@plan.Persistence.O1).

```ts
const store = layerIndexedDb({ database: "shop" });         // NEW: layerIndexedDb
expectTypeOf(store).toEqualTypeOf<Layer.Layer<Store>>();    // pinned exactly; exact form set by the build
```

**@task.V3.T49 Inspection.** Types: `inspect(app)` returns `Promise<Model>`, `Model` an exported Schema with exact
`.Type`; `trace.import` fails with `CodecMalformed` or `CodecSchemaMismatch`, typed, not `unknown`. The Model is a
tool's view across apps, so its ids are `string`: a stated widening under PT4 (@plan.Inspection.O1).

```ts
const model = await inspect(shop);                          // NEW: inspect
const names = model.machines.map((machine) => machine.id);  // ReadonlyArray<string>, exact from Model.Type
```

**@task.V3.T29 The rest of Story and Fake.** Types: `Story.app(setup, { id, runRules })` infers its definitions from
the setup, so `read`, `send`, checkpoints and evidence are typed as under `Story.machine` (PT5); the exported
`flow-state/testing` route carries the same types (@plan.Testing.O1).

```ts
const story = Story.app(setup, { id: "shop/usual", runRules: [] })  // NEW: Story.app
  .send(pay, Pay.E.PayRequested({ paymentMethodId: "pm_1" }))      // existing: send, tokens
  .checkpoint("paid");
// @ts-expect-error Testing O1: a token of a definition the setup does not hold
story.send(pay, Ledger.E.Posted({}));
```

**@task.V3.T108 Story presentation.** Types: `definePresentation(story, { scenes })` takes scene checkpoints from the
Story's literal checkpoint names; a fragment-alone Story is a type error; `<StoryPlayer>` takes a run or a
presentation (@plan.Testing.O9).

```ts
const tour = definePresentation(story, { scenes: [{ at: "paid", caption: "Paid" }] });  // NEW: definePresentation
// @ts-expect-error Testing O9: a scene names a checkpoint of that Story
definePresentation(story, { scenes: [{ at: "payed" }] });
```

**@task.V3.T114 Run verdict.** Types: `propertyTest` rejects with `PropertyTestFailed`, whose `result` carries the
Story's definitions (not `AnyDefinition`); if `verdictOf` is exported it returns the closed verdict union
(@plan.Testing.O6).

```ts
const failed = (error: PropertyTestFailed<typeof story>) => error.result.evidence;  // existing: PropertyTestFailed
```

**@task.V3.T115 Server data.** Types: `dehydrate(setup, prepare, { within })` infers `A` from the setup and returns
`Promise<Hydration<A>>`; a setup with persistence is a type error; the Story `hydrate` step takes a `Hydration` of the
Story's app (@plan.ServerRendering.O1, @plan.ServerRendering.O4).

```ts
const payload = await dehydrate(setup, (runtime) => runtime.ready, { within: "2 seconds" });  // NEW: dehydrate
// payload: Hydration<typeof shop>; <Hydrate payload={payload}> takes it with no cast       // NEW: Hydrate
```

**@task.V3.T132 Construction trust: intake.** Types: none. `intake` is internal (@spec.Operations, "Construction
trust"); its `Result<…, NonEmptyReadonlyArray<Finding>>` is pinned by its own tests.

## 5. Questions

### Q1. Where the convention lives

- **A. A convention page** `wiki/conventions/public-types.md` (`convention public-types`) holding PT1 to PT8, cited
  by the Epic line as @convention.fixtures is. @spec.Types.R1 and @spec.Types.R15 keep their definition rows and
  point to it.
- **B. @spec.Types**, with R1, R15 and I1 widened from "a definition" to every public word.
- **C. The Epic text only.**

Recommend A: a convention is what every Task already cites, and @spec.Types stays the machine Spec. The merge edits
two records (the new page, the two Spec rows) and lists them first.

Before: `Correctness: … type tests show the feature is typed fully and correctly …` (no rule to cite).
After: `Correctness: … its public types follow the public-types convention …`, linked once the page exists (NEW:
`wiki/conventions/public-types.md`).

### Q2. The Correctness wording

- **A. Pointer plus a "Types:" item** (section 2).
- **B. Keep the clause and add the item.** Two texts say the same thing.
- **C. Expand the clause inline** with PT7's three pins. Every Task carries a longer copy, and nothing names the
  Task's own words.

Recommend A: the Fragments slice had the clause and passed; what was missing was the Task's own surface, named.

### Q3. The guard

- **A. The type-level census** of section 3, in `tests/types/public.test-d.ts`.
- **B. A lint rule `typed-door`** in `tools/flow-state-lint/rules/`: a `door<Public>` whose `Public` declares no type
  parameter is flagged, unless its name is on the rule's list of internal doors (`erasedDefinition`,
  `fragmentDefinition`).
- **C. None:** the per-Task snippets carry it.

Recommend A: it resolves aliases, covers `entry`-wrapped words too, and needs no lint machinery.

B's cases, for comparison:

```ts
// must flag (B): a door whose public signature is erased
export const trait = door<(config: FragmentConfig, body: BodyFunction) => Container>("trait", run);
// must not flag (B): a generic public signature
export const machine = door<<D extends AnyDefinition>(definition: D, body: MachineBody<D>) => Machine<D>>(
  "machine",
  build,
);
```

### Q4. How a type test is red before its build

- **A. A red line inside the type check**, as T127's requirements did (`channels.test-d.ts`): `nub run check` fails
  until the build lands.
- **B. A limit pin:** the exact positive is written under `// @ts-expect-error <Task> builds <word>`
  (@spec.Types.R15, "each pin of today's limit names the row that flips it"). The check stays at zero, and once the
  word types, TypeScript reports the directive unused, so the build must delete it.

Recommend B: it keeps the repository's zero-error check, which shared checkouts rely on, and the compiler forces the
flip. Its weakness, a directive satisfied by any error, ends at the flip, where the exact positive must compile.

Before (A):

```ts
expectTypeOf(Screen.Emits.SignedIn.Type).toEqualTypeOf<{ readonly email: string }>();  // red: no Emits yet
```

After (B):

```ts
// @ts-expect-error T127 builds Emits (Changes R19); delete this line when it types
expectTypeOf(Screen.Emits.SignedIn.Type).toEqualTypeOf<{ readonly email: string }>();
```

### Q5. How the Types items land

- **A. One merge** writes section 4's items into the 21 Tasks, and the new wording into the Epic and each open
  Task's copy, in one commit.
- **B. Each requirements lead** writes its Task's item from the convention, using section 4 as a draft.

Recommend A: the scan showed that leads rely on the generic clause, and an item in the Task is what the review
checks. Each lead may still correct its item from what the build shows.

## Findings the convention implies

These are proposed for routing on acceptance, not decided:

- `Fragment<X>` hand-lists its face keys (PT5): derive one shared key list with `Definition`, so `Emits`, `Props` and
  `Snapshot` reach fragments. Proposed owner: @task.V3.T128 (fragment emits).
- `fragment-types.ts` matches `[Declared]` with its own `infer` patterns (`MemoryOfDefinition`, `InputOfDecl`,
  `SlotsOfDefinition`, `RequiredBy`) instead of `Parts` (PT2). Proposed owner: @task.V3.T128.
- `type Empty = Record<never, never>` is written in five files and `Exactly` twice identically (`tokens.ts`,
  `fragment-types.ts`), with a third shape in `contract-reads.ts`. One home in `derive.ts`; proposed owner: the
  same Task.
- `ActorRef.value: unknown` (code:packages/flow-state-v3/src/definition.ts#ActorRef) holds a value the
  definition's `Input` types. Classify it as a boundary (PT4) or type it; proposed owner: @task.V3.T29.

## Considered and dropped

- **Ban `unknown` and `object` everywhere in exported types:** the widening defaults are required (@spec.Types.I12),
  and `lint-bomb/no-unknown` and `no-object-type` already cover direct uses; the bug was an alias.
- **A compiler-API script over every export's signature:** catches parameters too, but costs a tool and a list of
  allowed widenings; the census plus the per-Task snippet covers the same failures.
- **Only re-reviewing the Fragments slice:** the gap is in every Task's acceptance, not one slice.

## Risks

- **The census misreads a legitimate result.** A public function that returns `unknown` by design would be named.
  Caught when the census first runs; such a word is listed in the test with its PT4 reason.
- **Snippets drift from built APIs.** Section 4 snippets use Plan names; the requirements lead corrects names when the
  build fixes them, keeping the expectation.
- **@task.V3.T29's `Story.app` form.** A Task comment (2026-11-16) records an array form `Story.app([setupA, setupB],
  …)` that @plan.Testing.O1 does not show. Not verified here; the T29 item above uses the Plan's single setup.

## Appendix: sidecar results

Four Haiku sidecars (effort medium) researched one angle each. `wk show` refused during this work on another agent's
diagnostic (`wiki/tasks/V3/P4.task:4669`, `UNRESOLVED_CODE_LINK`), so Tasks were read from the `.task` files.

- **(a) Machine type machinery.** Accepted: `Declared` and `Parts` derivation, `.Type` members, the hand-listed
  `Fragment` keys, the `[Declared]` re-matching, `Empty` in five files (each re-read). Changed: "`Exactly` duplicated"
  to two identical and one different (`contract-reads.ts:105`); "the type face and runtime face are declared twice" to
  the two sides of the `door` crossing, which @spec.Types.I3 keeps in step, not a second copy of type machinery.
  Rejected: `ProvidedBy` as a config echo; it is a phantom constraint for context-slot wiring.
- **(b) Erased public signatures.** Accepted: the erased branch of `Snapshot` (`host/snapshot.ts:56-70`), `Fixture`'s
  `unknown` error channel (`story.ts:36`), `AnyServer` (`fake.ts:144`), `Attempt<I = Values, K = Values>`
  (`core/compiled.ts:495`), `ActorRef.value` (`definition.ts:612`). Changed: its 102 "unwaived hits" come from import
  reachability, not exports, and are mostly widening defaults; used as candidates only. Rejected: `ErasedConfig` and
  `Container` as public leaks; `src/index.ts` exports neither.
- **(c) P4 surfaces.** Accepted: T127's existing Types item, T129 and T130 "no hand-written type", T97's props-patch
  generator word (its comment of 2026-11-24). Changed: T127 is `in_progress` but its build commit `7cb48f7b` landed;
  T100 also adds `render` and `renderAll` (@spec.Operations, "Construction trust"), which the sidecar missed.
- **(d) P5 surfaces and Plans.** Accepted: the Plan shapes for T25, T24, T48, T28, T49, T29, T108, T114 and T115
  (each re-read in its Plan). Changed: T132's surface "ambiguous" to internal (@spec.Operations names `intake`
  internal). Not used: its reading of `P5.task:765`, which it flagged as belonging to another Task.

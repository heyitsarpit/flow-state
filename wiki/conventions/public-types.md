---
convention public-types
description Every public word is typed like `definition`: one generic face, derived tokens, no looser signature, two-sided type tests.
---
# Public types

**Bottom line:** every public word Flow hands out is typed the way `definition` is: one generic face that keeps the
declaration's literals, tokens and Schemas derived from it, `.Type` members users type helpers from, and no public
signature looser than what the declaration knows, pinned by two-sided type tests in `tests/types/` from the
requirements commit. Eight rules, PT1 to PT8. Each Task states its share as a "Types:" item beside its "Correctness:"
item (@epic.V3, "Building a Task").

**When it applies:** to every public word a Task adds or changes: declarations (definition, trait, subroutine,
contracts, entities, streams, lazy entries), handles, Story and Fake words, CLI and inspection models. Much of it
exists for definitions as @spec.Types.R1, @spec.Types.R13, @spec.Types.R15 and @spec.Types.I1; this page widens it
from "a definition" to every public word.

**Why:** the Fragments slice shipped `trait` and `subroutine` as `door<(config: FragmentConfig, body: BodyFunction) =>
Container>`, though its Correctness line asked for full typing. Reviews passed it; the user caught it and the fix
landed in commit `d5e8accc`. What was missing was the Task's own surface, named, and a rule to cite.

## PT1. One generic face carries the declaration's literals [decided: user 2026-11-24]

A public constructor is generic over the parts of its config, with `const` type parameters where a literal matters
(ids, event names, state names, schedule names). It returns one face type instantiated with those parameters, and the
face carries the declaration under the phantom key `Declared`
(code:packages/flow-state-v3/src/derive.ts#Declared). Today: `definition` is `door<<const States, const Ev, …,
const Id, …>(config) => Definition<States, Ev, In, M, O, Cx, Id, Sch, Tr, false, Em, Pr>>`
(code:packages/flow-state-v3/src/definition.ts#definition); `trait` and `subroutine` return `Trait<…>` and
`Subroutine<…>`, which are `Fragment<{ definition: Definition<…, true> }>`
(code:packages/flow-state-v3/src/fragment-types.ts#Trait).

## PT2. Tokens and Schemas are derived, never echoed [decided: user 2026-11-24]

Every type a reader needs is computed from the face by the one derivation module: `Parts<D>` reads `[Declared]` and
`id` (code:packages/flow-state-v3/src/derive.ts#Parts), and the face's `M`, `S`, `E`, `O` tokens and `Event`, `State`,
`Input`, `Memory`, `Snapshot`, `Emits`, `Props` Schemas are instantiations of `derive.ts` and `tokens.ts` types. The
config itself stays off the face (@task.V3.T113). A new declaration kind reuses `Parts` and its rows; it never writes
its own `infer` patterns over `[Declared]` and never restates a config field as a hand-written type.

## PT3. `.Type` is how users name a part [decided: user 2026-11-24]

Every Schema and token on a face has `.Type`, and a helper written outside a body types itself from it, with no
hand-written shape (@task.V3.T144's rule `no-hand-typed-callback` keeps that true in fixtures). The fixtures do this
42 times today, for example code:packages/flow-state-v3/fixtures/services/shop/machines/pay.ts#withCard:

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

## PT4. No public signature looser than the declaration [decided: user 2026-11-24]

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

## PT5. Families are typed evenly [decided: user 2026-11-24]

Words that are siblings have the same face members, from one list. Definition, trait and subroutine share `M`, `S`,
`E`, `O` and the Schemas; resource, transaction and stream share input, output and key typing; `Story.app`,
`Story.machine` and `Story.fragment` type `read`, `send`, checkpoints and evidence the same way. A face never
hand-lists the keys it shows when a shared list exists, so a new face member needs one edit.

## PT6. Erased types sit behind the face only [decided: user 2026-11-24]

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

## PT7. Type tests are two-sided [decided: user 2026-11-24]

Each claim in a "Types:" item is pinned in three ways, as `tests/types/public.test-d.ts` and `channels.test-d.ts` do:

- an exact positive: `expectTypeOf(x).toEqualTypeOf<…>()`. `not.toBeAny()` and `toExtend` are not a pin on their own;
  each sits beside an exact pin of the same value;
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

## PT8. Where type tests live, and when [decided: user 2026-11-24]

In `tests/types/<area>.test-d.ts`, inside the type check, written in the Task's requirements commit and never staged
in `tests/pending/` or a fixture's `pending/`. Those folders hold red requirements: `tsconfig.json` and lint cover them
like any file, and only the default test run leaves them out (`vite.config.ts`, `pendingTests`); `FLOW_PENDING=1 vp test
run <path>` runs them.

## A red type test is a limit pin [decided: user 2026-11-29]

A type test that cannot pass before its build is written as its exact positive under
`// @ts-expect-error <Spec rule> limit: <word>` (@spec.Types.R15: each pin of today's limit names the row that flips it;
the Spec rule, never a Task id, since code names no temporary record).
`nub run check` stays at zero errors, which shared checkouts rely on. Once the word types, TypeScript reports the
directive unused, so the build must delete it, and the exact positive must then compile. The directive alone is not a
pin (any error satisfies it); the exact positive is.

```ts
// @ts-expect-error Changes R19 limit: Emits; delete this line when it types
expectTypeOf(Screen.Emits.SignedIn.Type).toEqualTypeOf<{ readonly email: string }>();
```

## Close gate: no limit pin left [decided: user 2026-11-29]

At a Task's close, `rg '@ts-expect-error .* limit:'` over the Task's pin files returns nothing. It is an absence claim, so the
Task's acceptance states it with its `rg`, as the Epic's earlier-surfacing rules require.

## The Types item

Each Task's acceptance has one "Types:" item, just above its "Correctness:" item, naming each public word the Task
adds or changes, its expected type, and a user snippet that types with no annotation, pinned two-sided under PT7. A
Task that adds no public word says "Types: none" with why. The Correctness item points here instead of restating the
type clause. A requirements lead may correct an item from what the build shows, keeping the expectation.

## The census

One type test in `tests/types/public.test-d.ts` (built by @task.V3.T152) asserts that no function exported from
`src/index.ts` or `src/host/testing/index.ts`, nor any function one namespace level inside them, returns a type that
`object` is assignable to. It compares resolved types, so an alias of `object` (`Container`) cannot launder the erasure
past it. It checks results, not parameters: an erased parameter shows as a body or callback that needs an annotation,
which each Task's "Types:" snippet catches.

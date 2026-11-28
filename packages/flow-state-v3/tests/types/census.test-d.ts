import { describe, expectTypeOf, it } from "vite-plus/test";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

// FLOW_STATE_ALLOW_UNKNOWN: type-level Values shape tested by Census
type ValuesLike = Record<string, unknown>;

type IsErasedField<F, Next extends ReadonlyArray<0>> = [unknown] extends [F]
  ? false
  : IsErasedElement<F, Next>;

type HasErasedMember<M, Next extends ReadonlyArray<0>> =
  M extends ReadonlyArray<infer Elem>
    ? IsErasedElement<Elem, Next>
    : string extends keyof M
      ? IsErasedElement<M[string], Next>
      : M extends (...args: never) => unknown
        ? false
        : Extract<keyof M, symbol> extends never
          ? // oxlint-disable-next-line lint-bomb/no-object-type -- PT4 Census recurses finite plain objects for nested erased members
            M extends object
            ? [keyof M & string] extends [never]
              ? false
              : M extends { readonly Type: unknown; readonly Encoded: unknown }
                ? false
                : true extends {
                      readonly [K in keyof M & string]: IsErasedField<M[K], Next>;
                    }[keyof M & string]
                  ? true
                  : false
            : false
          : false;

type IsErasedElement<M, Depth extends ReadonlyArray<0> = [0, 0, 0]> = [M] extends [never]
  ? false
  : M extends unknown
    ? // oxlint-disable-next-line lint-bomb/no-object-type -- PT4 Census specifically detects bare object / Container / unknown returns
      object extends M
      ? [keyof M] extends [never]
        ? Equal<M, Record<never, never>> extends true
          ? false
          : true
        : Depth extends readonly [0, ...infer Next extends ReadonlyArray<0>]
          ? HasErasedMember<M, Next>
          : false
      : ValuesLike extends M
        ? true
        : Depth extends readonly [0, ...infer Next extends ReadonlyArray<0>]
          ? HasErasedMember<M, Next>
          : false
    : false;

type IsErasedReturn<R> = [R] extends [never]
  ? false
  : // FLOW_STATE_ALLOW_UNKNOWN: true if any union or overload branch returns an erased type
    true extends (R extends unknown ? IsErasedElement<R> : false)
    ? true
    : false;

type CensusSkipKey = "pipe" | "toJSON" | "toString" | "valueOf" | "asEffect";

// Checks up to 8 call overloads so an erased earlier overload cannot hide behind a typed last one.
type AnyOverloadErased<V> = V extends {
  (...args: never): infer R1;
  (...args: never): infer R2;
  (...args: never): infer R3;
  (...args: never): infer R4;
  (...args: never): infer R5;
  (...args: never): infer R6;
  (...args: never): infer R7;
  (...args: never): infer R8;
}
  ? IsErasedReturn<R1 | R2 | R3 | R4 | R5 | R6 | R7 | R8>
  : V extends {
        (...args: never): infer R1;
        (...args: never): infer R2;
        (...args: never): infer R3;
        (...args: never): infer R4;
        (...args: never): infer R5;
        (...args: never): infer R6;
        (...args: never): infer R7;
      }
    ? IsErasedReturn<R1 | R2 | R3 | R4 | R5 | R6 | R7>
    : V extends {
          (...args: never): infer R1;
          (...args: never): infer R2;
          (...args: never): infer R3;
          (...args: never): infer R4;
          (...args: never): infer R5;
          (...args: never): infer R6;
        }
      ? IsErasedReturn<R1 | R2 | R3 | R4 | R5 | R6>
      : V extends {
            (...args: never): infer R1;
            (...args: never): infer R2;
            (...args: never): infer R3;
            (...args: never): infer R4;
            (...args: never): infer R5;
          }
        ? IsErasedReturn<R1 | R2 | R3 | R4 | R5>
        : V extends {
              (...args: never): infer R1;
              (...args: never): infer R2;
              (...args: never): infer R3;
              (...args: never): infer R4;
            }
          ? IsErasedReturn<R1 | R2 | R3 | R4>
          : V extends {
                (...args: never): infer R1;
                (...args: never): infer R2;
                (...args: never): infer R3;
              }
            ? IsErasedReturn<R1 | R2 | R3>
            : V extends {
                  (...args: never): infer R1;
                  (...args: never): infer R2;
                }
              ? IsErasedReturn<R1 | R2>
              : V extends (...args: never) => infer R
                ? IsErasedReturn<R>
                : false;

// Non-distributive check over callable unions (`(() => string) | (() => object)`).
type IsErasedCallable<V> = true extends AnyOverloadErased<V> ? true : false;

type IsAny<T> = 0 extends 1 & T ? true : false;

type Depth0Erased<NS, Ignore extends string = never, Prefix extends string = ""> = {
  readonly [K in Exclude<keyof NS, CensusSkipKey>]: `${Prefix}${K & string}` extends Ignore
    ? never
    : IsErasedCallable<NS[K]> extends true
      ? K & string
      : never;
}[Exclude<keyof NS, CensusSkipKey>];

type Depth1Erased<NS, Ignore extends string = never, Prefix extends string = ""> = {
  // oxlint-disable-next-line lint-bomb/no-object-type -- guards primitive members before keyof namespace scan
  readonly [K in Exclude<keyof NS, CensusSkipKey>]: IsAny<NS[K]> extends true
    ? never
    : // oxlint-disable-next-line lint-bomb/no-object-type -- guards primitive members before keyof namespace scan
      NS[K] extends object
      ? // FLOW_STATE_ALLOW_UNKNOWN: skips tuple/array constants while descending callable and plain namespaces
        NS[K] extends ReadonlyArray<unknown>
        ? never
        : Depth0Erased<NS[K], Ignore, `${Prefix}${K & string}.`> extends infer S
          ? [S] extends [never]
            ? never
            : `${K & string}.${S & string}`
          : never
      : never;
}[Exclude<keyof NS, CensusSkipKey>];

type Depth2Erased<NS, Ignore extends string = never, Prefix extends string = ""> = {
  // oxlint-disable-next-line lint-bomb/no-object-type -- guards primitive members before keyof namespace scan
  readonly [K in Exclude<keyof NS, CensusSkipKey>]: IsAny<NS[K]> extends true
    ? never
    : // oxlint-disable-next-line lint-bomb/no-object-type -- guards primitive members before keyof namespace scan
      NS[K] extends object
      ? // FLOW_STATE_ALLOW_UNKNOWN: skips tuple/array constants while descending two-level namespaces
        NS[K] extends ReadonlyArray<unknown>
        ? never
        : Depth1Erased<NS[K], Ignore, `${Prefix}${K & string}.`> extends infer S
          ? [S] extends [never]
            ? never
            : `${K & string}.${S & string}`
          : never
      : never;
}[Exclude<keyof NS, CensusSkipKey>];

type Depth3Erased<NS, Ignore extends string = never> = {
  // oxlint-disable-next-line lint-bomb/no-object-type -- guards primitive members before keyof namespace scan
  readonly [K in Exclude<keyof NS, CensusSkipKey>]: IsAny<NS[K]> extends true
    ? never
    : // oxlint-disable-next-line lint-bomb/no-object-type -- guards primitive members before keyof namespace scan
      NS[K] extends object
      ? // FLOW_STATE_ALLOW_UNKNOWN: skips tuple/array constants while descending three-level namespaces (e.g. Fake.Lost.Rebuild)
        NS[K] extends ReadonlyArray<unknown>
        ? never
        : Depth2Erased<NS[K], Ignore, `${K & string}.`> extends infer S
          ? [S] extends [never]
            ? never
            : `${K & string}.${S & string}`
          : never
      : never;
}[Exclude<keyof NS, CensusSkipKey>];

type ErasedIn<NS, Ignore extends string = never> =
  | Depth0Erased<NS, Ignore>
  | Depth1Erased<NS, Ignore>
  | Depth2Erased<NS, Ignore>
  | Depth3Erased<NS, Ignore>;

type SafeNS = { readonly ok: () => string };

type PipeableSafe = {
  readonly ok: (() => string) & {
    readonly pipe: <A, B>(this: A, ab: (a: A) => B) => B;
  };
};

type PipeableErasedPlant = {
  // oxlint-disable-next-line lint-bomb/no-object-type -- PT4 planted Pipeable function whose own return is object
  readonly badPipeable: (() => object) & {
    readonly pipe: <A, B>(this: A, ab: (a: A) => B) => B;
  };
};

// oxlint-disable-next-line lint-bomb/no-object-type -- PT4 planted bare object erasure test
type ObjectPlant = { readonly trait: () => object };

// oxlint-disable-next-line lint-bomb/no-object-type -- PT4 planted Container (= object) erasure test
type ContainerAlias = object;

type ContainerPlant = { readonly subroutine: () => ContainerAlias };

// FLOW_STATE_ALLOW_UNKNOWN: planted Values return tested by Census
type ValuesPlant = { readonly erase: () => Readonly<Record<string, unknown>> };

// FLOW_STATE_ALLOW_UNKNOWN: planted Values & ... return tested by Census
type ValuesIntersectPlant = {
  readonly cut: () => { readonly id: string } & Readonly<Record<string, unknown>>;
};

// FLOW_STATE_ALLOW_UNKNOWN: planted unknown[] return tested by Census
type UnknownListPlant = { readonly keyedBy: () => ReadonlyArray<unknown> };

// oxlint-disable-next-line lint-bomb/no-object-type -- PT4 planted ReadonlyArray<object> erasure test
type ArrayObjectPlant = { readonly items: () => ReadonlyArray<object> };

// FLOW_STATE_ALLOW_UNKNOWN: PT4 planted ReadonlyArray<Values> erasure test
type ArrayValuesPlant = { readonly rows: () => ReadonlyArray<Readonly<Record<string, unknown>>> };

// oxlint-disable-next-line lint-bomb/no-object-type, lint-bomb/no-unsafe-dictionary-type -- PT4 planted Record<string, object> erasure test
type RecordObjectPlant = { readonly map: () => Readonly<Record<string, object>> };

type NestedObjectPlant = {
  // FLOW_STATE_ALLOW_UNKNOWN: PT4 planted finite object containing erased Values property
  readonly nested: () => { readonly meta: { readonly raw: Readonly<Record<string, unknown>> } };
};

type CallableUnionPlant = {
  // oxlint-disable-next-line lint-bomb/no-object-type -- PT4 planted callable union erasure test
  readonly unionFn: (() => string) | (() => object);
};

type FiveOverloadPlant = {
  readonly poly: {
    // oxlint-disable-next-line lint-bomb/no-object-type -- PT4 planted >4-overload erasure test
    (a: string): object;
    (a: number): { readonly n: number };
    (a: boolean): { readonly b: boolean };
    (a: symbol): { readonly s: symbol };
    (a: bigint): { readonly g: bigint };
  };
};

type SevenOverloadPlant = {
  readonly poly7: {
    (a: string): { readonly s: string };
    (a: number): { readonly n: number };
    (a: boolean): { readonly b: boolean };
    (a: symbol): { readonly sym: symbol };
    (a: bigint): { readonly g: bigint };
    (a: "extra"): { readonly e: string };
    // oxlint-disable-next-line lint-bomb/no-object-type -- PT4 planted 7-overload erasure test
    (a: "last"): object;
  };
};

type CallableNsPlant = {
  readonly call: ((id: string) => string) & {
    // oxlint-disable-next-line lint-bomb/no-object-type -- PT4 planted property on a callable namespace
    readonly hold: () => object;
  };
};

type DeepFakePlant = {
  readonly Fake: {
    readonly storage: {
      // FLOW_STATE_ALLOW_UNKNOWN: PT4 planted depth-2 Fake.storage Values return
      readonly hold: () => Readonly<Record<string, unknown>>;
    };
  };
};

type FakeLocksPlant = {
  readonly Fake: {
    readonly locks: {
      // oxlint-disable-next-line lint-bomb/no-object-type -- PT4 planted depth-2 Fake.locks erasure test
      readonly lose: () => object;
    };
  };
};

type FakeNetworkPlant = {
  readonly Fake: {
    readonly network: {
      // FLOW_STATE_ALLOW_UNKNOWN: PT4 planted depth-2 Fake.network unknown[] erasure test
      readonly offline: () => ReadonlyArray<unknown>;
    };
  };
};

type Depth3SchemaPlant = {
  readonly Fake: {
    readonly Lost: {
      readonly Rebuild: {
        // oxlint-disable-next-line lint-bomb/no-object-type -- PT4 planted depth-3 Fake.Lost.Rebuild erasure test
        readonly bad: () => object;
      };
    };
  };
};

// PT4 reasons for third-party Effect library static members on exported Schema/Data/Effect.fn wrappers:
// 1) Schema.TaggedError / Schema.Codec static codec & phantom keys (`DecodingServices`, `EncodingServices`,
//    `Rebuild.*`, and `Schema.Top["~type.parameters"]`, typed as `any` on `Schema.Codec` for `Diagnostic`)
//    are Effect Schema internals, not Flow runtime return values.
// 2) `Step.$match`, `Horizon.$match`, `GuardOutcome.$match`, `ReadRow.$match`, and `FeedFailure.$match` are Effect `Data.TaggedEnum`'s polymorphic matcher (`<R>(...) => R`), whose `R` is unknown when unapplied.
// 3) `forkReloads` carries Effect `Effect.fn`'s pipeable trailing overloads; its actual return type is pinned safe below.
// 4) `WorldWord.control` carries heterogeneous server control inputs (`Values`) inside Testing's
//    world-word builders, `Subject.world`, `Samples`, `Step.world` and `Generated`.
type SchemaMethod =
  | "~type.parameters"
  | "DecodingServices"
  | "EncodingServices"
  | "Rebuild.~type.parameters"
  | "Rebuild.DecodingServices"
  | "Rebuild.EncodingServices"
  | "Rebuild.Rebuild.~type.parameters";

type PublicSchemaMember =
  | `Diagnostic.${SchemaMethod}`
  | "GuardOutcome.$match"
  | "ReadRow.$match"
  | "FeedFailure.$match";

type TestingWorldWordMember =
  | "Fake.locks.absent"
  | "Fake.locks.lose"
  | "Fake.storage.close"
  | "Fake.storage.refuse"
  | "Fake.storage.wipe"
  | "Step.world"
  | "Story.app"
  | "Story.machine"
  | "generate"
  | "samplesOf";

type TestingFrameworkMember =
  | `${"Fake.Lost" | "FakeLost" | "StoryFailed" | "StoryScriptFault" | "PropertyTestFailed" | "FakeCleanupDied" | "FakeCleanupFailed"}.${SchemaMethod}`
  | "Horizon.$match"
  | "Step.$match"
  | "forkReloads"
  | TestingWorldWordMember;

describe("Types PT1-PT8 Census: no public or testing export returns an erased object, Container, Values, or unknown[]", () => {
  it("neither src/index nor src/host/testing/index nor their namespaces return object, Container, Values, or unknown[]", async () => {
    const publicApi = await import("../../src/index.ts");
    const testingApi = await import("../../src/host/testing/index.ts");

    expectTypeOf<ErasedIn<SafeNS>>().toEqualTypeOf<never>();
    expectTypeOf<ErasedIn<PipeableSafe>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<PipeableErasedPlant>>().toEqualTypeOf<"badPipeable">();
    // @ts-expect-error PT4: Pipeable export whose call return is object is caught by Census
    expectTypeOf<ErasedIn<PipeableErasedPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<ObjectPlant>>().toEqualTypeOf<"trait">();
    // @ts-expect-error PT4: planted function returning bare object is caught by Census
    expectTypeOf<ErasedIn<ObjectPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<ContainerPlant>>().toEqualTypeOf<"subroutine">();
    // @ts-expect-error PT4: planted function returning Container is caught by Census
    expectTypeOf<ErasedIn<ContainerPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<ValuesPlant>>().toEqualTypeOf<"erase">();
    // @ts-expect-error PT4: planted function returning Values is caught by Census
    expectTypeOf<ErasedIn<ValuesPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<ValuesIntersectPlant>>().toEqualTypeOf<"cut">();
    // @ts-expect-error PT4: planted function returning Values & ... is caught by Census
    expectTypeOf<ErasedIn<ValuesIntersectPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<UnknownListPlant>>().toEqualTypeOf<"keyedBy">();
    // @ts-expect-error PT4: planted function returning unknown[] is caught by Census
    expectTypeOf<ErasedIn<UnknownListPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<ArrayObjectPlant>>().toEqualTypeOf<"items">();
    // @ts-expect-error PT4: planted function returning ReadonlyArray<object> is caught by Census
    expectTypeOf<ErasedIn<ArrayObjectPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<ArrayValuesPlant>>().toEqualTypeOf<"rows">();
    // @ts-expect-error PT4: planted function returning ReadonlyArray<Values> is caught by Census
    expectTypeOf<ErasedIn<ArrayValuesPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<RecordObjectPlant>>().toEqualTypeOf<"map">();
    // @ts-expect-error PT4: planted function returning Record<string, object> is caught by Census
    expectTypeOf<ErasedIn<RecordObjectPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<NestedObjectPlant>>().toEqualTypeOf<"nested">();
    // @ts-expect-error PT4: planted function returning nested finite object with Values is caught by Census
    expectTypeOf<ErasedIn<NestedObjectPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<CallableUnionPlant>>().toEqualTypeOf<"unionFn">();
    // @ts-expect-error PT4: planted union with erased callable branch is caught by Census
    expectTypeOf<ErasedIn<CallableUnionPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<FiveOverloadPlant>>().toEqualTypeOf<"poly">();
    // @ts-expect-error PT4: planted 5-overload function with erased branch is caught by Census
    expectTypeOf<ErasedIn<FiveOverloadPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<SevenOverloadPlant>>().toEqualTypeOf<"poly7">();
    // @ts-expect-error PT4: planted 7-overload function with erased branch is caught by Census
    expectTypeOf<ErasedIn<SevenOverloadPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<CallableNsPlant>>().toEqualTypeOf<"call.hold">();
    // @ts-expect-error PT4: planted property on callable namespace is caught by Census
    expectTypeOf<ErasedIn<CallableNsPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<DeepFakePlant>>().toEqualTypeOf<"Fake.storage.hold">();
    // @ts-expect-error PT4: planted two-level Fake.storage member is caught by Census
    expectTypeOf<ErasedIn<DeepFakePlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<FakeLocksPlant>>().toEqualTypeOf<"Fake.locks.lose">();
    // @ts-expect-error PT4: planted two-level Fake.locks member is caught by Census
    expectTypeOf<ErasedIn<FakeLocksPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<FakeNetworkPlant>>().toEqualTypeOf<"Fake.network.offline">();
    // @ts-expect-error PT4: planted two-level Fake.network member is caught by Census
    expectTypeOf<ErasedIn<FakeNetworkPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<Depth3SchemaPlant>>().toEqualTypeOf<"Fake.Lost.Rebuild.bad">();
    // @ts-expect-error PT4: planted depth-3 member is caught by Census
    expectTypeOf<ErasedIn<Depth3SchemaPlant>>().toEqualTypeOf<never>();

    expectTypeOf<
      IsErasedReturn<ReturnType<typeof testingApi.forkReloads>>
    >().toEqualTypeOf<false>();
    expectTypeOf<ErasedIn<typeof publicApi, PublicSchemaMember>>().toEqualTypeOf<never>();
    expectTypeOf<ErasedIn<typeof testingApi, TestingFrameworkMember>>().toEqualTypeOf<never>();

    /* oxlint-disable flow-state/paired-refusals -- limit pins: build-lifted directives over unbuilt keys, deleted with them */
    // EntityStore I16: the entity-store words, named so a census miss on one of them reads as its own.
    type EntityWordNames =
      | "entity"
      | "domain"
      | "read"
      | "write"
      | "listen"
      | "and"
      | "eq"
      | "between";

    // @ts-expect-error EntityStore builds the entity-store words; delete this line when they type
    type EntityWords = Pick<typeof publicApi, EntityWordNames>;

    // @ts-expect-error EntityStore builds domainPropertyOptions; delete this line when it types
    type EntityTesting = Pick<typeof testingApi, "domainPropertyOptions">;

    expectTypeOf<ErasedIn<EntityWords>>().toEqualTypeOf<never>();
    expectTypeOf<ErasedIn<EntityTesting>>().toEqualTypeOf<never>();
    /* oxlint-enable flow-state/paired-refusals */
  });
});

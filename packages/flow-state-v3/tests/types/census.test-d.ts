import { describe, expectTypeOf, it } from "vite-plus/test";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

// FLOW_STATE_ALLOW_UNKNOWN: type-level Values and unknown-list shapes tested by Census
type ValuesLike = Record<string, unknown>;

// FLOW_STATE_ALLOW_UNKNOWN: matches ReadonlyArray<unknown> and unknown[] return types
type UnknownList = Array<unknown>;

type HasValuesIndex<M> =
  M extends ReadonlyArray<unknown>
    ? false
    : string extends keyof M
      ? // FLOW_STATE_ALLOW_UNKNOWN: detects Values & { ... } intersections via unknown index value
        unknown extends M[string]
        ? true
        : false
      : false;

type IsErasedElement<M> = [M] extends [never]
  ? false
  : // oxlint-disable-next-line lint-bomb/no-object-type -- PT4 Census specifically detects bare object / Container / unknown returns
    object extends M
    ? Equal<M, Record<never, never>> extends true
      ? false
      : true
    : UnknownList extends M
      ? true
      : ValuesLike extends M
        ? true
        : HasValuesIndex<M>;

type IsErasedReturn<R> = [R] extends [never]
  ? false
  : // FLOW_STATE_ALLOW_UNKNOWN: true if any union or overload branch returns an erased type
    true extends (R extends unknown ? IsErasedElement<R> : false)
    ? true
    : false;

type CensusSkipKey = "pipe" | "toJSON" | "toString" | "valueOf" | "asEffect";

// Checks up to 4 call overloads so an erased earlier overload cannot hide behind a typed last one.
// FLOW_STATE_ALLOW_UNKNOWN: evaluates each overload branch before descending into namespaces
type IsErasedCallable<V> = V extends {
  (...args: never): infer R1;
  (...args: never): infer R2;
  (...args: never): infer R3;
  (...args: never): infer R4;
}
  ? IsErasedReturn<R1> extends true
    ? true
    : IsErasedReturn<R2> extends true
      ? true
      : IsErasedReturn<R3> extends true
        ? true
        : IsErasedReturn<R4>
  : V extends {
        (...args: never): infer R1;
        (...args: never): infer R2;
        (...args: never): infer R3;
      }
    ? IsErasedReturn<R1> extends true
      ? true
      : IsErasedReturn<R2> extends true
        ? true
        : IsErasedReturn<R3>
    : V extends {
          (...args: never): infer R1;
          (...args: never): infer R2;
        }
      ? IsErasedReturn<R1> extends true
        ? true
        : IsErasedReturn<R2>
      : V extends (...args: never) => infer R
        ? IsErasedReturn<R>
        : false;

type Depth0Erased<NS, Ignore extends string = never, Prefix extends string = ""> = {
  readonly [K in Exclude<keyof NS, CensusSkipKey>]: `${Prefix}${K & string}` extends Ignore
    ? never
    : IsErasedCallable<NS[K]> extends true
      ? K & string
      : never;
}[Exclude<keyof NS, CensusSkipKey>];

type Depth1Erased<NS, Ignore extends string = never, Prefix extends string = ""> = {
  // oxlint-disable-next-line lint-bomb/no-object-type -- guards primitive members before keyof namespace scan
  readonly [K in Exclude<keyof NS, CensusSkipKey>]: NS[K] extends object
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

type Depth2Erased<NS, Ignore extends string = never> = {
  // oxlint-disable-next-line lint-bomb/no-object-type -- guards primitive members before keyof namespace scan
  readonly [K in Exclude<keyof NS, CensusSkipKey>]: NS[K] extends object
    ? // FLOW_STATE_ALLOW_UNKNOWN: skips tuple/array constants while descending two-level namespaces
      NS[K] extends ReadonlyArray<unknown>
      ? never
      : Depth1Erased<NS[K], Ignore, `${K & string}.`> extends infer S
        ? [S] extends [never]
          ? never
          : `${K & string}.${S & string}`
        : never
    : never;
}[Exclude<keyof NS, CensusSkipKey>];

type ErasedIn<NS, Ignore extends string = never> =
  | Depth0Erased<NS, Ignore>
  | Depth1Erased<NS, Ignore>
  | Depth2Erased<NS, Ignore>;

type SafeNS = { readonly ok: () => string };

type PipeableSafe = {
  readonly ok: (() => string) & {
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

type OverloadPlant = {
  readonly make: {
    // oxlint-disable-next-line lint-bomb/no-object-type -- PT4 planted overload whose first signature returns object
    (id: string): object;
    (id: number): { readonly id: string };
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
      // FLOW_STATE_ALLOW_UNKNOWN: PT4 planted depth-2 Fake.* Values return
      readonly hold: () => Readonly<Record<string, unknown>>;
    };
  };
};

type SchemaMethod =
  | "DecodingServices"
  | "EncodingServices"
  | "Rebuild.DecodingServices"
  | "Rebuild.EncodingServices";

type PublicSchemaMember = `Diagnostic.${SchemaMethod}`;

type TestingFrameworkMember =
  | `${"Fake.Lost" | "FakeLost" | "StoryFailed" | "StoryTurnLimit" | "FakeCleanupDied" | "FakeCleanupFailed"}.${SchemaMethod}`
  | "Step.$match"
  | "forkReloads";

describe("Types PT1-PT8 Census: no public or testing export returns an erased object, Container, Values, or unknown[]", () => {
  it("neither src/index nor src/host/testing/index nor their namespaces return object, Container, Values, or unknown[]", async () => {
    const publicApi = await import("../../src/index.ts");
    const testingApi = await import("../../src/host/testing/index.ts");

    expectTypeOf<ErasedIn<SafeNS>>().toEqualTypeOf<never>();
    expectTypeOf<ErasedIn<PipeableSafe>>().toEqualTypeOf<never>();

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

    expectTypeOf<ErasedIn<OverloadPlant>>().toEqualTypeOf<"make">();
    // @ts-expect-error PT4: planted overloaded function with erased branch is caught by Census
    expectTypeOf<ErasedIn<OverloadPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<CallableNsPlant>>().toEqualTypeOf<"call.hold">();
    // @ts-expect-error PT4: planted property on callable namespace is caught by Census
    expectTypeOf<ErasedIn<CallableNsPlant>>().toEqualTypeOf<never>();

    expectTypeOf<ErasedIn<DeepFakePlant>>().toEqualTypeOf<"Fake.storage.hold">();
    // @ts-expect-error PT4: planted two-level namespace member is caught by Census
    expectTypeOf<ErasedIn<DeepFakePlant>>().toEqualTypeOf<never>();

    expectTypeOf<
      IsErasedReturn<ReturnType<typeof testingApi.forkReloads>>
    >().toEqualTypeOf<false>();
    expectTypeOf<ErasedIn<typeof publicApi, PublicSchemaMember>>().toEqualTypeOf<never>();
    expectTypeOf<ErasedIn<typeof testingApi, TestingFrameworkMember>>().toEqualTypeOf<never>();
  });
});

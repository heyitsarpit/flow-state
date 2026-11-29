import { Duration } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import { type Actor, RuntimeDefaults } from "../../src/index.ts";
import { dehydrate, type Hydration } from "../../src/host/server.ts";
import type { HydrationSource, Story } from "../../src/host/testing/index.ts";
import { miniCart, shop } from "../../fixtures/shop/app.ts";
import { headerServerSetup } from "../../fixtures/shop/pending/servers.ts";
import { orgServerSetup } from "../../fixtures/session/pending/servers.ts";
import { workspaceSetup } from "../../fixtures/session/app.ts";
import type { MiniCart } from "../../fixtures/shop/machines/mini-cart.ts";

// Server data's public words (Hydration R1, R11, R12; ServerRendering O1; Testing O7; PT7).
// Each `@ts-expect-error` names the rule its line breaks; beside it the correct use is asserted
// exactly. The shop header's server app is `app({ id: "shop", machines: { miniCart } })`.

type HeaderApp = NonNullable<(typeof headerServerSetup)["~app"]>;

declare const headerPayload: Hydration<HeaderApp>;

declare const checkoutPayload: Hydration<typeof shop>;

declare const headerStory: Story<"opened", typeof MiniCart>;

describe("dehydrate infers its app and refuses persistence (Hydration R1; ServerRendering O1)", () => {
  it("Hydration R1: the Plan's snippet is a Hydration of the setup's app, with no annotation", () => {
    expectTypeOf(
      dehydrate(headerServerSetup, (runtime) => runtime.ready, { within: "2 seconds" }),
    ).toEqualTypeOf<Promise<Hydration<HeaderApp>>>();
  });

  it("Hydration R1: prepare's runtime is the setup's Runtime: it ensures the header's mini cart", () => {
    void dehydrate(
      headerServerSetup,
      (runtime) => {
        expectTypeOf(runtime.ensureActor(miniCart)).toEqualTypeOf<Actor<typeof MiniCart>>();
      },
      { within: "2 seconds", inspector: (record) => expectTypeOf(record._tag).toBeString() },
    );
  });

  it("Hydration R1: a setup with persistence is a type error; a scope without persistence types", () => {
    // @ts-expect-error Hydration R1: dehydrate takes no setup with persistence
    void dehydrate(workspaceSetup, () => {}, { within: "2 seconds" });

    expectTypeOf(dehydrate(orgServerSetup, () => {}, { within: "2 seconds" })).toEqualTypeOf<
      Promise<Hydration<NonNullable<(typeof orgServerSetup)["~app"]>>>
    >();
  });

  it("Hydration R1: within is required and a Duration input", () => {
    // @ts-expect-error Hydration R1: within is required
    void dehydrate(headerServerSetup, () => {}, {});
    // @ts-expect-error Hydration R1: within is a Duration input, not a flag
    void dehydrate(headerServerSetup, () => {}, { within: true });

    expectTypeOf(
      dehydrate(headerServerSetup, () => {}, { within: Duration.seconds(2) }),
    ).toEqualTypeOf<Promise<Hydration<HeaderApp>>>();
  });

  it("ServerRendering O1: a Hydration is opaque: a plain object is not one, and one app's payload is not another's", () => {
    expectTypeOf<{ readonly app: string }>().not.toExtend<Hydration<HeaderApp>>();
    expectTypeOf(headerPayload).toEqualTypeOf<Hydration<HeaderApp>>();
    expectTypeOf<Hydration<typeof shop>>().not.toEqualTypeOf<Hydration<HeaderApp>>();
  });
});

describe("the Story words take the Story's app's payload (Hydration R12; Testing O7)", () => {
  it("Hydration R12: hydrate takes a payload of the Story's app or a source Story, and returns the Story", () => {
    expectTypeOf(headerStory.hydrate(headerPayload)).toEqualTypeOf<
      Story<"opened", typeof MiniCart>
    >();
    expectTypeOf(headerStory.dehydrate("header", { within: "1 second" })).toEqualTypeOf<
      Story<"opened", typeof MiniCart>
    >();
    expectTypeOf(headerPayload).toExtend<HydrationSource<typeof MiniCart>>();
  });

  it("Hydration R12: a payload of another app is a type error", () => {
    // @ts-expect-error Hydration R12: the shop's checkout payload is not the header's
    void headerStory.hydrate(checkoutPayload);
    // @ts-expect-error Hydration R12: a held payload is named by its label, a string
    void headerStory.hydrate(7);
    // @ts-expect-error Hydration R12: dehydrate takes its bound
    void headerStory.dehydrate("header");

    expectTypeOf(headerStory.hydrate("header")).toEqualTypeOf<Story<"opened", typeof MiniCart>>();
    expectTypeOf(headerStory.hydrate(headerPayload, "header")).toEqualTypeOf<
      Story<"opened", typeof MiniCart>
    >();
    expectTypeOf(headerStory.dehydrate("header", { within: "2 seconds" })).toEqualTypeOf<
      Story<"opened", typeof MiniCart>
    >();
  });
});

describe("the lazy-load bound (Hydration R11)", () => {
  it("Hydration R11: RuntimeDefaults.lazyLoadTimeout is a Duration", () => {
    expectTypeOf(RuntimeDefaults.lazyLoadTimeout).toEqualTypeOf<Duration.Duration>();
  });
});

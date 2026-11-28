import { Layer, Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import { layerIndexedDb, type Store, type StoreScope } from "../../src/host/persistence.ts";
import {
  type ContractRunner,
  Fake,
  type PageTransition,
  type Story,
  Tab,
  storeContract,
} from "../../src/host/testing/index.ts";
import {
  app,
  definition,
  Flow,
  machine,
  type RuntimeSetup,
  runtimeSetup,
} from "../../src/index.ts";

const Draft = definition({
  id: "types/persistence/Draft",
  persist: true,
  states: ["EDITING"],
  events: {},
  memory: { text: Flow.initial(Schema.String, "") },
});

const DraftMachine = machine(Draft, ({ S }) => ({ default: S.EDITING }));

const drafts = app({ id: "types/persistence", machines: { draft: DraftMachine } });

describe("WriteAhead R2: enabled persistence requires the Store service", () => {
  it("a persisted setup whose services do not provide the Store", () => {
    // @ts-expect-error WriteAhead R2: persistence with no Store in the services Layer is a type error
    runtimeSetup({ app: drafts, scope: "s", persistence: {} });
    // @ts-expect-error WriteAhead R2: services that provide something else are not the Store
    runtimeSetup({ app: drafts, scope: "s", persistence: {}, services: Layer.empty });

    expectTypeOf(
      runtimeSetup({ app: drafts, scope: "s", persistence: {}, services: layerIndexedDb() }),
    ).toEqualTypeOf<RuntimeSetup<never, typeof drafts>>();
  });

  it("a setup that saves nothing needs no Store", () => {
    expectTypeOf(runtimeSetup({ app: drafts })).toEqualTypeOf<RuntimeSetup<never, typeof drafts>>();
  });
});

describe("Pending D9: the store contract and the fake store as a Store Layer", () => {
  it("flow-state/testing exports storeContract(name, layer, runner), the runner's describe and it as given", () => {
    expectTypeOf(storeContract).parameters.toEqualTypeOf<
      [
        name: string,
        // FLOW_STATE_ALLOW_UNKNOWN: a store's Layer may fail with its own error while it builds.
        layer: Layer.Layer<Store, unknown, StoreScope>,
        runner: ContractRunner,
      ]
    >();
    expectTypeOf(storeContract).returns.toEqualTypeOf<void>();
    expectTypeOf({ describe, it }).toExtend<ContractRunner>();
    // @ts-expect-error a runner needs its it as well as its describe
    storeContract("no it", layerIndexedDb(), { describe });
  });

  it("Fake.storage gives the fake store as a Store Layer, for the contract", () => {
    expectTypeOf(Fake.storage.layer).toEqualTypeOf<() => Layer.Layer<Store, never, StoreScope>>();
  });
});

describe("WriteAhead R10, T5: a Story hides and shows its tab's page", () => {
  it("a Story has hide and show steps beside reload", () => {
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's own optional tab and transition
    type PageWord = {
      (transition?: PageTransition): Story<"a">;
      (tab?: Tab, transition?: PageTransition): Story<"a">;
    };

    expectTypeOf<Story<"a">["hide"]>().toEqualTypeOf<PageWord>();
    expectTypeOf<Story<"a">["show"]>().toEqualTypeOf<PageWord>();
    expectTypeOf<PageTransition>().toEqualTypeOf<{ readonly persisted: boolean }>();
  });

  it("a persisted hide or show is a bfcache navigation: pagehide or pageshow (PageTransitionEvent.persisted)", () => {
    const at = Tab("other");
    const story = {} as Story<"a">;

    expectTypeOf(story.hide({ persisted: true })).toEqualTypeOf<Story<"a">>();
    expectTypeOf(story.show(at, { persisted: true })).toEqualTypeOf<Story<"a">>();

    // @ts-expect-error WriteAhead R10: the option is named after PageTransitionEvent.persisted
    void story.hide({ bfcache: true });
    // @ts-expect-error WriteAhead R10: persisted is a boolean
    void story.show(at, { persisted: "yes" });
  });
});

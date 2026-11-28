// @effect-diagnostics unstableApiUsage:off -- Fake.http gives the HttpClient a real adapter takes
/* oxlint-disable flow-state/paired-refusals, lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- limit pins: each exact positive is its own line, which the build makes compile, and the expected option types are the public words' own optional options */
import { type Duration, type Effect, Exit, type Layer, Schema } from "effect";
import type { HttpClient } from "effect/http";
import { describe, expectTypeOf, it } from "vite-plus/test";
import type { Store, StorageFailure } from "../../src/host/persistence.ts";
import { Fake, type FakeWorld, Story, type WorldWord } from "../../src/host/testing/index.ts";
import { Tab } from "../../src/host/testing/index.ts";
import { type Actor, actorRef, app, definition, machine, runtimeSetup } from "../../src/index.ts";

// Host A's public words , each pinned two-sided under
// @convention.public-types PT7. Each exact positive that cannot type before its build is a limit
// pin: its build deletes the directive, and the positive must then compile.

const Idle = definition({ id: "types/host/Idle", states: ["A"], events: {} });
const IdleMachine = machine(Idle, ({ S }) => ({ default: S.A }));
const setup = runtimeSetup({ app: app({ id: "types/host", machines: { idle: IdleMachine } }) });

const Truth = Schema.Struct({ calls: Schema.Number });

const post = Fake.call({
  request: { key: Schema.String },
  success: Schema.Number,
  failure: Schema.Never,
  handle: (truth: typeof Truth.Type) => ({ truth, exit: Exit.succeed(truth.calls) }),
});

const Ledger = Fake.server("types/host/Ledger", {
  truth: Truth,
  initial: { calls: 0 },
  endpoints: { post },
  lost: () => new Fake.Lost(),
});

type Death = {
  readonly inflight?: "abort" | "land";
  readonly hide?: boolean;
  readonly lostAcked?: number;
};

type Reasons = "quota" | "closed" | "aborted" | "failed" | "fenced";

type Kinds =
  | "deleteKey"
  | "copyToOwner"
  | "swapKindPrefix"
  | "changeName"
  | "localName"
  | "formatPlusOne"
  | "formatZero"
  | "formatNull"
  | "formatString"
  | "formatFraction"
  | "formatAbsent"
  | "shapeChanged"
  | "shapeAbsent"
  | "extraField"
  | "deleteField"
  | "addField"
  | "nullField"
  | "swapType"
  | "emptyCollection"
  | "attemptTwice"
  | "workBesideLegacy"
  | "emptyLaneEntry"
  | "restHoldsKey"
  | "nameAbsent"
  | "leafUnreadable"
  | "machineUndeclared"
  | "machineLazy";

type Wire = { readonly at?: "request" | "response"; readonly times?: number };

type HttpLayer = Layer.Layer<HttpClient.HttpClient, never, FakeWorld>;

type Listen = (listener: () => void) => () => void;

const story = Story.app(setup, { id: "types/tabs", fixtures: [], runRules: [] });

// A tab is a value; its name is its declaration. The root chain is the default tab.
const second = Tab("second");

type TabValue = Tab;

describe("tabs are values (Host R17)", () => {
  it("each page word takes an optional Tab, none meaning the default tab", () => {
    // hide and show also take a page transition alone: two signatures.
    expectTypeOf(story.hide).toBeCallableWith(second);
    expectTypeOf(story.show).toBeCallableWith(second);
    expectTypeOf(story.freeze).parameter(0).toEqualTypeOf<TabValue | undefined>();
    expectTypeOf(story.resume).parameter(0).toEqualTypeOf<TabValue | undefined>();
    // A persisted hide or show is a bfcache navigation, firing pagehide or pageshow.
    expectTypeOf(story.hide({ persisted: true })).toEqualTypeOf<typeof story>();
    expectTypeOf(story.show(second, { persisted: true })).toEqualTypeOf<typeof story>();
    // @ts-expect-error WriteAhead R10: the option is named after PageTransitionEvent.persisted
    void story.hide({ bfcache: true });
    // closeTab and reload also take the default tab's death options alone: two signatures.
    expectTypeOf(story.closeTab).toBeCallableWith(second);
    expectTypeOf(story.closeTab).toBeCallableWith(second, { inflight: "land" });
    expectTypeOf(story.closeTab).toBeCallableWith({ inflight: "land", hide: false });
    expectTypeOf(story.reload).toBeCallableWith(second, { reattach: false });
    // @ts-expect-error Host R17: closeTab takes a Tab value, not its name
    void story.closeTab("second");
  });

  it("a scope has checkpoint, whose name the Story keeps", () => {
    expectTypeOf(story.openTab(second, (t) => t.checkpoint("seen"))).toEqualTypeOf(
      story.checkpoint("seen"),
    );
    expectTypeOf(story.inTab(second, (t) => t.checkpoint("seen"))).toEqualTypeOf(
      story.checkpoint("seen"),
    );
  });

  it("openTab and inTab take a Tab", () => {
    expectTypeOf(story.openTab).parameter(0).toEqualTypeOf<TabValue>();
    expectTypeOf(story.inTab).parameter(0).toEqualTypeOf<TabValue>();
  });

  it("a tab's name or another value is no Tab", () => {
    // @ts-expect-error Host R17: a tab is a Tab value, not its name
    void story.hide("second");
    // @ts-expect-error Host R17: a number is no Tab
    void story.freeze(42);
    // @ts-expect-error Host R17: a tab is a Tab value, not its name
    void story.openTab("second", (t: typeof story) => t);
    // @ts-expect-error Host R17: a scope opens no other tab
    void story.openTab(second, (t) => t.openTab(second, (u) => u));
    // @ts-expect-error Host R17: a scope has no page word
    void story.openTab(second, (t) => t.hide());
    // @ts-expect-error Host R17: a scope has no world word
    void story.openTab(second, (t) => t.world());
    // @ts-expect-error Host R17: a scope moves no clock
    void story.openTab(second, (t) => t.advance("1 second"));
  });

  it("closeTab takes the death's fate word, the crash and the lost acknowledgements", () => {
    expectTypeOf(story.closeTab).parameter(1).toEqualTypeOf<Death | undefined>();
  });
});

describe("Fake.storage and Fake.locks words (Persistence O1)", () => {
  it("each new word is a world word", () => {
    expectTypeOf(Fake.storage.close()).toEqualTypeOf<WorldWord>();
    expectTypeOf(Fake.storage.wipe()).toEqualTypeOf<WorldWord>();
    expectTypeOf(Fake.locks.lose).toEqualTypeOf<(tab?: TabValue) => WorldWord>();
    // @ts-expect-error Host R17: lose takes a Tab value, not a tab's name
    void Fake.locks.lose("second");
    expectTypeOf(Fake.locks.absent()).toEqualTypeOf<WorldWord>();
  });

  it("refuse takes the store's own reasons, and no other", () => {
    expectTypeOf(Fake.storage.refuse).parameter(0).toEqualTypeOf<{ reason: Reasons } | undefined>();
    // @ts-expect-error Persistence O1: "melted" is no store reason
    void Fake.storage.refuse({ reason: "melted" });
  });

  it("mutate takes the exported mutation alphabet's literal union (Records T2)", () => {
    expectTypeOf(Fake.storage.mutate).parameter(0).toEqualTypeOf<Kinds>();
    // @ts-expect-error Records T2: "melt" is no mutation of the alphabet
    void Fake.storage.mutate("melt");
  });
});

describe("the Store port's epoch (Host R16; Restore R10)", () => {
  it("Store gains clear, and fenced is a store reason", () => {
    expectTypeOf<Store["Service"]["clear"]>().toEqualTypeOf<Effect.Effect<void, StorageFailure>>();
    expectTypeOf<StorageFailure["reason"]>().toEqualTypeOf<Reasons>();
  });
});

describe("fake server words (Testing O3)", () => {
  it("late, never, duplicate, refuse and close are each an endpoint's world word", () => {
    expectTypeOf(Ledger.post.late).toEqualTypeOf<(after: Duration.Input) => WorldWord>();
    expectTypeOf(Ledger.post.never).toEqualTypeOf<() => WorldWord>();
    expectTypeOf(Ledger.post.duplicate).toEqualTypeOf<() => WorldWord>();
    expectTypeOf(Ledger.post.refuse).toEqualTypeOf<() => WorldWord>();
    expectTypeOf(Ledger.post.close).toEqualTypeOf<() => WorldWord>();
  });

  it("hold and drop take a count of calls", () => {
    expectTypeOf(Ledger.post.hold).parameter(0).toEqualTypeOf<Wire | undefined>();
    expectTypeOf(Ledger.post.drop).parameter(0).toEqualTypeOf<Wire | undefined>();
  });

  it("an idempotency key names one of the endpoint's request fields", () => {
    const keyed = {
      request: { key: Schema.String },
      success: Schema.Number,
      failure: Schema.Never,
      handle: (truth: typeof Truth.Type) => ({ truth, exit: Exit.succeed(1) }),
    };

    void Fake.call({ ...keyed, idempotencyKey: "key" });
    // @ts-expect-error Testing O3: "nope" is no request field
    void Fake.call({ ...keyed, idempotencyKey: "nope" });
  });

  it("Fake.http gives an HttpClient over a server's endpoints", () => {
    const route = { method: "POST", path: "/post", request: () => ({ key: "k" }), failure: 400 };

    expectTypeOf(Fake.http(Ledger, { post: route })).toEqualTypeOf<HttpLayer>();
    // @ts-expect-error Testing O3: "nope" is no endpoint of the server
    void Fake.http(Ledger, { nope: route });
  });
});

describe("the snapshot and subscription surface the binding reads (Host R2, R4)", () => {
  it("subscribe takes a listener and returns its unsubscribe", () => {
    const handle = setup.construct().ensureActor(actorRef(IdleMachine, "a"));

    expectTypeOf(handle).toEqualTypeOf<Actor<typeof Idle>>();
    expectTypeOf(handle.subscribe).toEqualTypeOf<Listen>();
    // @ts-expect-error Host R2: a listener takes no snapshot; it reads getSnapshot()
    handle.subscribe((snapshot: string) => snapshot);
  });
});

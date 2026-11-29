import { describe, expectTypeOf, it } from "vite-plus/test";
import { inspect } from "../../src/host/inspect.ts";
import { Story } from "../../src/host/testing/index.ts";
import {
  type Actor,
  type ActorRef,
  app,
  type LazyEntry,
  type Machine,
  runtimeSetup,
  type RuntimeSetup,
} from "../../src/index.ts";
import { acme, mainSession } from "../../fixtures/session/app.ts";
import { BillingLive } from "../../fixtures/session/adapters/billing.ts";
import { acmeBilling, Billing, BillingMachine } from "../../fixtures/session/machines/billing.ts";
import { OrgMachine } from "../../fixtures/session/machines/org.ts";
import type { BillingApi } from "../../fixtures/session/services.ts";
import { BillingFake } from "../../fixtures/session/server/layer.ts";

// Lazy entries `{ id, load, context? }` in `app({ machines })` (LazyFeatures O1, V1; Host R20;
// public types PT7). Each wrong line is refused under `@ts-expect-error`; beside it the correct use
// of the same parameter compiles and is pinned exactly, so no refusal comes from a type that
// collapsed to `never`.

const loadBilling = () =>
  import("../../fixtures/session/machines/billing.ts").then((m) => m.BillingMachine);

const workspace = app({
  id: "types/lazy/workspace",
  machines: {
    org: OrgMachine,
    billing: { id: "Workspace/Billing", load: loadBilling, context: { orgName: acme } },
  },
});

describe("LazyFeatures O1: a lazy entry is typed by the machine its loader resolves to", () => {
  it("LazyEntry is the public shape of a lazy entry", () => {
    expectTypeOf<LazyEntry>().toEqualTypeOf<{
      readonly id: string;
      readonly load: () => Promise<Machine>;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word, pinned as it is
      readonly context?: Readonly<Record<string, ActorRef>>;
    }>();
  });

  it("the entry keeps its loader's machine type, before it is adopted", () => {
    expectTypeOf(workspace.machines.billing.load).returns.toEqualTypeOf<
      Promise<typeof BillingMachine>
    >();
    expectTypeOf(workspace.machines.org).toEqualTypeOf<typeof OrgMachine>();
  });

  it("the loader's machine must have the entry's literal id", () => {
    expectTypeOf(
      app({ id: "a", machines: { billing: { id: "Workspace/Billing", load: loadBilling } } })
        .machines.billing.id,
    ).toEqualTypeOf<"Workspace/Billing">();

    // @ts-expect-error LazyFeatures O1: the loader resolves to Workspace/Billing, not Workspace/Org
    app({ id: "a", machines: { billing: { id: "Workspace/Org", load: loadBilling } } });
  });

  it("the loader must resolve to a Flow machine, as a promise", () => {
    expectTypeOf(
      app({ id: "b", machines: { billing: { id: "Workspace/Billing", load: loadBilling } } })
        .machines.billing.load,
    ).toEqualTypeOf<typeof loadBilling>();

    // @ts-expect-error LazyFeatures O1: a loader's result that is no machine
    app({ id: "b", machines: { billing: { id: "Workspace/Billing", load: async () => 42 } } });
    app({
      id: "b",
      machines: {
        // @ts-expect-error LazyFeatures O1: load is () => Promise<Machine>, never the machine itself
        billing: { id: "Workspace/Billing", load: () => BillingMachine },
      },
    });
  });

  it("the entry's context wires the loaded machine's slots to their providers' refs", () => {
    expectTypeOf(workspace.machines.billing.context).toEqualTypeOf<{
      readonly orgName: typeof acme;
    }>();

    app({
      id: "c",
      machines: {
        // @ts-expect-error LazyFeatures O1: orgName reads an org, and a session is no org
        billing: { id: "Workspace/Billing", load: loadBilling, context: { orgName: mainSession } },
      },
    });
    app({
      id: "c",
      machines: {
        // @ts-expect-error LazyFeatures O1: billing has no slot named org
        billing: { id: "Workspace/Billing", load: loadBilling, context: { org: acme } },
      },
    });
  });

  it("an entry has no services field or Layer of its own", () => {
    expectTypeOf(workspace.machines.billing.id).toEqualTypeOf<"Workspace/Billing">();
    app({
      id: "d",
      machines: {
        // @ts-expect-error LazyFeatures O1: services come from the setup, never the entry
        billing: { id: "Workspace/Billing", load: loadBilling, services: BillingLive("https://b") },
      },
    });
  });
});

describe("LazyFeatures O1: runtimeSetup requires the lazy machines' services", () => {
  it("a setup without the billing service is a type error; with it, the setup types with no annotation", () => {
    expectTypeOf(
      runtimeSetup({ app: workspace, services: BillingLive("https://billing.example") }),
    ).toEqualTypeOf<RuntimeSetup<BillingApi, typeof workspace, false>>();

    // @ts-expect-error LazyFeatures O1: billing's contract needs BillingApi though billing is lazy
    runtimeSetup({ app: workspace });
  });
});

describe("LazyFeatures O1, O2: refs of a lazy machine are refs of the app", () => {
  const setup = runtimeSetup({ app: workspace, services: BillingLive("https://billing.example") });

  it("a Runtime ensures a lazy machine's ref with no cast, and has no load of its own", () => {
    const runtime = setup.construct();

    expectTypeOf(runtime.ensureActor(acmeBilling)).toEqualTypeOf<Actor<typeof Billing>>();
    // @ts-expect-error LazyFeatures O1: there is no runtime.load; a ref already carries its code
    void runtime.load;
  });

  it("the runtime cut lists each lazy entry's state, which a cut of any app carries (Host R21)", () => {
    const runtime = setup.construct();

    expectTypeOf(inspect(runtime).lazyEntries).toEqualTypeOf<
      ReadonlyArray<{ readonly id: string; readonly state: "Inactive" | "Adopted" }>
    >();
    // @ts-expect-error Host R21: the cut names lazy entries lazyEntries, never entries
    void inspect(runtime).entries;
  });

  it("a Story ensures and sends to a lazy machine's ref with no cast", () => {
    const story = Story.app(setup, { id: "types/lazy", fixtures: [BillingFake], runRules: [] });

    expectTypeOf(story.ensure(acmeBilling)).toEqualTypeOf(story);
    expectTypeOf(story.send(acmeBilling, Billing.E.ChangePlan({ plan: "team" }))).toEqualTypeOf(
      story,
    );
  });
});

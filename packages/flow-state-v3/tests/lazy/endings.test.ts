import { Deferred, Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { inspect } from "../../src/host/inspect.ts";
import { layerIndexedDb, Store } from "../../src/host/persistence.ts";
import { Fake, Story } from "../../src/host/testing/index.ts";
import { actorRef, app, FlowError, runtimeSetup } from "../../src/index.ts";
import { runRules } from "../../fixtures/rules.ts";
import { entriesOf } from "./entries.ts";
import {
  AuditMachine,
  EditorMachine,
  Ledger,
  LedgerMachine,
  Plan,
  PlanCopy,
  PlanMachine,
  Poster,
  SavedBannerMachine,
  SavedPlan,
  SavedPlanMachine,
  Ticker,
  TickerMachine,
} from "./machines.ts";

// Lazy entries where an ending could be lost or told twice (Host R20, I35, I36, I39; Records R1,
// R2, R9, R16, I4, `install`, the precedence table's `Source.Adopt` row): an eager-held lazy
// machine over a saved record, a refused closure over dormant bytes owing an unknown, and two
// objects of one unadopted id from a listener.

const thrownCode = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof FlowError ? error.code : "not a FlowError";
  }

  return "not refused";
};

const savedPlan = actorRef(SavedPlanMachine, "main");
const savedBanner = actorRef(SavedBannerMachine, "top");

const bannerSetup = () =>
  runtimeSetup({
    app: app({
      id: "lazy-banner",
      machines: {
        banner: { machine: SavedBannerMachine, context: { tier: savedPlan } },
        plan: {
          id: "Lazy/SavedPlan",
          load: () => import("./machines.ts").then((m) => m.SavedPlanMachine),
        },
      },
    }),
    services: layerIndexedDb(),
    scope: "lazy-banner",
    persistence: { captureMs: 0 },
  });

describe("an eager-held lazy machine over a saved record (Host R20, I39; Records `install`)", () => {
  it("Host R20, I39: the Boot step binds the plan before admission, so its saved tier is restored, not left Dormant under an Adopted entry", async () => {
    const run = await Story.app(bannerSetup(), {
      id: "lazy/banner-saved-plan",
      fixtures: [],
      runRules,
    })
      .ensure(savedPlan)
      .send(savedPlan, SavedPlan.E.Set({ tier: "team" }))
      .reload({ reattach: false })
      .checkpoint("booted")
      .ensure(savedBanner)
      .ensure(savedPlan)
      .checkpoint("read")
      .run();

    expect(entriesOf(run.checkpoints.booted.inspection)["Lazy/SavedPlan"]).toBe("Adopted");
    expect(run.checkpoints.read.read(savedPlan)?.memory.tier).toBe("team");
    expect(run.checkpoints.read.read(savedBanner)?.context.tier).toBe("team");
  });
});

const ledger = actorRef(LedgerMachine, "main");
const audit = actorRef(AuditMachine, "main");

// Two opens of one ledger scope over one memory store; the first posts and its answer never
// comes, so the second boots with the ledger's head held and its unknown owed.
const ledgerApp = app({
  id: "lazy-ledger",
  machines: {
    editor: EditorMachine,
    ledger: {
      id: "Lazy/Ledger",
      load: () => import("./machines.ts").then((m) => m.LedgerMachine),
    },
    audit: {
      id: "Lazy/Audit",
      load: () => import("./machines.ts").then((m) => m.AuditMachine),
      context: { unsure: ledger },
    },
  },
});

// The ledger eager, beside a lazy plan.
const eagerLedgerApp = app({
  id: "lazy-eager-ledger",
  machines: {
    ledger: LedgerMachine,
    plan: { id: "Lazy/Plan", load: () => import("./machines.ts").then((m) => m.PlanMachine) },
  },
});

// [decided: agent builder 2026-11-28] The first open's save is awaited as the store's own write of
// the ledger's work record, not through its dispose: a dispose waits out the disposal bound (5 s)
// for the post that never answers, and a pagehide needs a document. Why: a deterministic step with
// no timer. Reverse: a dispose, once a dispose interrupts calls without the bound.
const ledgerOpens = async (opened: typeof ledgerApp | typeof eagerLedgerApp) => {
  const started = await Effect.runPromise(Deferred.make<void>());
  const saved = await Effect.runPromise(Deferred.make<void>());
  const answer = await Effect.runPromise(Deferred.make<void>());

  const store = Layer.effect(
    Store,
    Effect.map(Effect.service(Store), (inner) =>
      Store.of({
        ...inner,
        write: (batch) =>
          inner
            .write(batch)
            .pipe(
              Effect.andThen(
                batch.some((w) => w.key.startsWith("work/Lazy/Ledger/"))
                  ? Deferred.succeed(saved, undefined)
                  : Effect.void,
              ),
            ),
      }),
    ),
  ).pipe(Layer.provide(Fake.storage.layer()));

  const poster = Layer.succeed(
    Poster,
    Poster.of({
      post: () => Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(answer))),
    }),
  );

  const open = () =>
    runtimeSetup({
      app: opened,
      services: Layer.merge(store, poster),
      scope: opened.id,
      persistence: { captureMs: 0 },
    }).construct();

  const first = open();
  await Effect.runPromise(first.ready());
  first.ensureActor(ledger).send(Ledger.E.Post({ amount: 10 }));
  await Effect.runPromise(Deferred.await(started));
  await Effect.runPromise(Deferred.await(saved));

  return { open, release: () => Effect.runPromise(Deferred.succeed(answer, undefined)) };
};

describe("a refused closure over dormant bytes owing an unknown (Host R20, I35; Records R1, R2, R16)", () => {
  it("Host I35: the audit's closure is refused whole, twice: the ledger stays Inactive with no actor, and adopting the ledger alone tells its unknown once", async () => {
    const { open, release } = await ledgerOpens(ledgerApp);
    const second = open();
    await Effect.runPromise(second.ready());

    expect(thrownCode(() => second.ensureActor(audit))).toBe("InvalidConfiguration");
    expect(thrownCode(() => second.ensureActor(audit))).toBe("InvalidConfiguration");
    expect(entriesOf(inspect(second))).toMatchObject({
      "Lazy/Ledger": "Inactive",
      "Lazy/Audit": "Inactive",
    });
    expect(inspect(second).actors).toEqual([]);

    const opened = second.ensureActor(ledger);

    expect(Option.map(opened.getSnapshot(), (s) => s.memory.unsure)).toEqual(Option.some(1));
    expect(entriesOf(inspect(second))["Lazy/Ledger"]).toBe("Adopted");

    await release();
  });
});

describe("a held eager ending beside an adoption (Host R20; Records `install`, Adopt)", () => {
  it("Records install: adopting the plan adds to the World, so the eager ledger's restored held post still tells its unknown once", async () => {
    const { open, release } = await ledgerOpens(eagerLedgerApp);
    const second = open();
    await Effect.runPromise(second.ready());

    second.ensureActor(actorRef(PlanMachine, "main"));
    const opened = second.ensureActor(ledger);

    expect(entriesOf(inspect(second))["Lazy/Plan"]).toBe("Adopted");
    expect(Option.map(opened.getSnapshot(), (s) => s.memory.unsure)).toEqual(Option.some(1));

    await release();
  });
});

describe("two objects of one unadopted id from a listener (Host R20, I36: the check runs in the call)", () => {
  it("Host R20, I36: inside a listener, the module's plan adopts the Inactive id and its copy is refused EntryMismatch in that listener; one plan actor exists and takes its events", () => {
    const runtime = runtimeSetup({
      app: app({
        id: "lazy-listener",
        machines: {
          ticker: TickerMachine,
          plan: { id: "Lazy/Plan", load: () => import("./machines.ts").then((m) => m.PlanMachine) },
        },
      }),
    }).construct();

    Effect.runSync(runtime.ready());
    const ticker = runtime.ensureActor(actorRef(TickerMachine, "t"));
    const refusals: Array<string> = [];

    const stop = ticker.subscribe(() => {
      stop();
      runtime.ensureActor(actorRef(PlanMachine, "main"));
      refusals.push(thrownCode(() => runtime.ensureActor(actorRef(PlanCopy, "main"))));
    });

    ticker.send(Ticker.E.Tick());
    const plan = runtime.ensureActor(actorRef(PlanMachine, "main"));
    plan.send(Plan.E.Set({ tier: "team" }));

    expect(refusals).toEqual(["EntryMismatch"]);
    expect(entriesOf(inspect(runtime))["Lazy/Plan"]).toBe("Adopted");
    expect(
      inspect(runtime).actors.filter((a) => String(a.actor).startsWith("Lazy/Plan")),
    ).toHaveLength(1);
    expect(Option.map(plan.getSnapshot(), (s) => s.memory.tier)).toEqual(Option.some("team"));
  });
});

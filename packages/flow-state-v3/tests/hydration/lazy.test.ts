import { Duration, Effect, Formatter, Layer, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../src/index.ts";
import { inspect } from "../../src/host/inspect.ts";
import { applyHydration, Evidence, onEvidence, onReport } from "../../src/host/internals.ts";
import { dehydrate } from "../../src/host/server.ts";
import type { StoryRun } from "../../src/host/testing/index.ts";
import { BillingLive } from "../../fixtures/session/adapters/billing.ts";
import { IdentityLive } from "../../fixtures/session/adapters/identity.ts";
import { acme } from "../../fixtures/session/app.ts";
import { acmeBilling, BillingMachine } from "../../fixtures/session/machines/billing.ts";
import { OrgMachine } from "../../fixtures/session/machines/org.ts";
import { SessionMachine } from "../../fixtures/session/machines/session.ts";
import { shellServerSetup } from "../../fixtures/session/servers.ts";
import { entriesOf } from "../lazy/entries.ts";
import { names } from "./report.ts";
import * as sessionStories from "../../fixtures/session/stories/hydration.ts";

// Lazy entries in a payload: billing in the session shell (Hydration R11; LazyFeatures O4; Host
// R20).

const notAdopted = (run: StoryRun) =>
  run.evidence.filter((e) => Evidence.$is("SendTargetAbsent")(e) && e.reason === "NotAdopted");

describe("a lazy piece waits for the call that holds its machine (Hydration R11; LazyFeatures O4)", () => {
  it("LazyFeatures O4 (claim 39); Hydration R11: billing prepared on the server is in the payload, and on the client stays unopened with no actor", async () => {
    const run = await sessionStories.hydratedBilling.run();

    expect(entriesOf(run.checkpoints.hydrated.inspection)["Workspace/Billing"]).toBe("Inactive");
    expect(run.checkpoints.hydrated.read(acmeBilling)).toBeUndefined();
  });

  it("LazyFeatures O4 (claim 44); Host R20: a send to transferred, unopened billing drops NotAdopted, and no Story step loads it", async () => {
    const run = await sessionStories.hydratedBilling.run();

    expect(notAdopted(run)).toHaveLength(1);
    expect(entriesOf(run.checkpoints.dropped.inspection)["Workspace/Billing"]).toBe("Inactive");
  });

  it("Hydration R7, R11: opening billing adopts it with the server's billing", async () => {
    const { billingPage, hydratedBilling } = sessionStories;
    const server = await billingPage.run();
    const run = await hydratedBilling.run();

    expect(entriesOf(run.checkpoints.adopted.inspection)["Workspace/Billing"]).toBe("Adopted");
    expect(run.checkpoints.adopted.read(acmeBilling)?.memory.notice).toBe("NoPersistence");
    expect(run.checkpoints.adopted.read(acmeBilling)?.memory).toEqual(
      server.checkpoints.server.read(acmeBilling)?.memory,
    );
  });

  it("Hydration R7, R8, R11: a saved plan beats the server's when billing is opened after a reload", async () => {
    const run = await sessionStories.savedBillingWins.run();

    expect(run.checkpoints.adopted.read(acmeBilling)?.memory.plan).toBe("enterprise");
  });

  it("Hydration R10: billing opened with the server's org name unchanged hears no context change", async () => {
    const run = await sessionStories.hydratedBilling.run();

    expect(run.checkpoints.adopted.read(acmeBilling)?.memory.orgsSeen).toBe(0);
  });

  it("Hydration R10: billing opened under an org the client renamed hears the client's name once", async () => {
    const run = await sessionStories.clientRenameThenHydrate.run();

    expect(run.checkpoints.adopted.read(acmeBilling)?.memory.orgsSeen).toBe(1);
    expect(run.checkpoints.adopted.read(acme)?.memory.name).toBe("Acme Client");
  });

  it("Hydration R3: billing's plan change declined on the server is never sent from the client", async () => {
    const run = await sessionStories.billingChangeInFlight.run();

    expect(names(run, "DehydrateCommitInFlight")).toBe(false);
    expect(
      run.checkpoints.adopted.calls.filter(
        (c) => c.endpoint === "updatePlan" && c.tab.name !== "server",
      ),
    ).toHaveLength(0);
  });
});

// The client shell with billing's loader in the test's hands, saving nothing.
const clientWith = (load: () => Promise<typeof BillingMachine>) =>
  runtimeSetup({
    app: app({
      id: "workspace",
      machines: {
        org: OrgMachine,
        session: { machine: SessionMachine, context: { org: acme } },
        billing: { id: "Workspace/Billing", load, context: { orgName: acme } },
      },
    }),
    services: Layer.merge(
      IdentityLive("https://id.example"),
      BillingLive("https://billing.example"),
    ),
    scope: "workspace",
  }).construct();

const billingPayload = () =>
  dehydrate(
    shellServerSetup,
    (runtime) => {
      runtime.ensureActor(acmeBilling);
    },
    { within: "2 seconds" },
  );

describe("loads after ready warm and check the code, and adopt nothing (Hydration R11; LazyFeatures O4)", () => {
  it("LazyFeatures O4 (claim 42): after ready the client loads billing once, and ready never waits for it", async () => {
    const loads = { count: 0 };

    const runtime = clientWith(() => {
      loads.count += 1;

      return new Promise(() => {});
    });

    applyHydration(runtime, await billingPayload());
    await Effect.runPromise(runtime.ready());

    expect(loads.count).toBe(1);
  });

  it("Hydration R11, I7: a load that resolves adopts nothing; the first ensure does, with the transferred state", async () => {
    const runtime = clientWith(() => Promise.resolve(BillingMachine));

    applyHydration(runtime, await billingPayload());
    await Effect.runPromise(runtime.ready());
    await Effect.runPromise(Effect.sleep(Duration.millis(1)));

    expect(entriesOf(inspect(runtime))["Workspace/Billing"]).toBe("Inactive");
    runtime.ensureActor(acmeBilling);
    expect(entriesOf(inspect(runtime))["Workspace/Billing"]).toBe("Adopted");
  });

  it("LazyFeatures O4 (claim 43): a rejected load reports EntryLoadFailed, billing stays unopened, and the next ensure adopts it", async () => {
    const reported: Array<string> = [];
    const runtime = clientWith(() => Promise.reject(new Error("chunk failed")));

    onReport(runtime, (cause) => reported.push(String(cause)));
    onEvidence(runtime, (evidence) => reported.push(Formatter.formatJson(evidence)));
    applyHydration(runtime, await billingPayload());
    await Effect.runPromise(runtime.ready());
    await Effect.runPromise(Effect.sleep(Duration.millis(1)));

    expect(reported.some((r) => r.includes("EntryLoadFailed"))).toBe(true);
    expect(entriesOf(inspect(runtime))["Workspace/Billing"]).toBe("Inactive");
    runtime.ensureActor(acmeBilling);
    expect(entriesOf(inspect(runtime))["Workspace/Billing"]).toBe("Adopted");
  });

  it("LazyFeatures O4 (claim 40); Hydration R6: a payload naming an entry the client does not declare lazy is HydrationMalformed and applies nothing", async () => {
    const reported: Array<string> = [];
    const runtime = clientWith(() => Promise.resolve(BillingMachine));

    const forged = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(
      Formatter.formatJson(await billingPayload()).replaceAll(
        "Workspace/Billing",
        "Workspace/Payroll",
      ),
    );

    onReport(runtime, (cause) => reported.push(String(cause)));
    onEvidence(runtime, (evidence) => reported.push(Formatter.formatJson(evidence)));
    // @ts-expect-error Hydration R6: a forged payload is not a Hydration; the gate refuses it untyped
    applyHydration(runtime, forged);
    await Effect.runPromise(runtime.ready());

    expect(reported.some((r) => r.includes("HydrationMalformed"))).toBe(true);
    expect(inspect(runtime).actors).toEqual([]);
  });
});

// Two lockers loaded on demand, the same on server and client.
const lockerOf = (id: string) => {
  const Locker = definition({
    id,
    states: ["OPEN"],
    events: { Set: { pin: Schema.String } },
    memory: { pin: Flow.initial(Schema.String, "") },
  });

  const LockerMachine = machine(Locker, ({ S }) => ({
    default: S.OPEN,
    on: { Set: { updateMemory: ({ event }) => ({ pin: event.pin }) } },
  }));

  return {
    machine: LockerMachine,
    ref: actorRef(LockerMachine, "main"),
    set: (to: string) => Locker.E.Set({ pin: to }),
  };
};

const lockerA = lockerOf("Test/LockerA");

const lockerB = lockerOf("Test/LockerB");

const lockersSetup = () =>
  runtimeSetup({
    app: app({
      id: "test",
      machines: {
        a: { id: "Test/LockerA", load: () => Promise.resolve(lockerA.machine) },
        b: { id: "Test/LockerB", load: () => Promise.resolve(lockerB.machine) },
      },
    }),
  });

describe("adopting one lazy entry leaves the others staged (Hydration R11)", () => {
  it("Hydration R11: opening locker A, then locker B, opens B with the server's PIN", async () => {
    const payload = await dehydrate(
      lockersSetup(),
      (runtime) => {
        runtime.ensureActor(lockerA.ref).send(lockerA.set("1111"));
        runtime.ensureActor(lockerB.ref).send(lockerB.set("2222"));
      },
      { within: "2 seconds" },
    );

    const runtime = lockersSetup().construct();

    applyHydration(runtime, payload);
    await Effect.runPromise(runtime.ready());
    runtime.ensureActor(lockerA.ref);
    runtime.ensureActor(lockerB.ref);

    const pins = inspect(runtime).actors.map((a) => [a.actor, a.snapshot.memory["pin"]]);

    expect(pins).toEqual(
      expect.arrayContaining([
        ["Test/LockerA/main", "1111"],
        ["Test/LockerB/main", "2222"],
      ]),
    );
    await Effect.runPromise(Effect.sleep(Duration.millis(1)));
    await Effect.runPromise(runtime.dispose());
  });
});

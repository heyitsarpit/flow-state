import { describe, expect, it } from "vite-plus/test";
import type { RuntimeCut } from "../../../src/host/inspect.ts";
import { kitchenReadingsRoom } from "../../../fixtures/home/streams/live-readings.ts";

// Activation of hydrated actors and the stream rows' cut members, in the home dashboard
// (Hydration R3, R10, R14; ServerRendering O3, O5). The Stories' module throws until the Story
// words are built.

const home = () => import("../../../fixtures/home/pending/hydration.ts");

// The hall's schedules in a cut.
const hallSchedules = (cut: RuntimeCut) =>
  cut.actors.find((a) => a.actor.includes("hall"))?.schedules ?? [];

const paused = (cut: RuntimeCut) =>
  hallSchedules(cut).flatMap((s) => (s.status === "paused" ? [[s.name, s.left] as const] : []));

const running = (cut: RuntimeCut) =>
  hallSchedules(cut).flatMap((s) => (s.status === "running" ? [[s.name, s.dueAt] as const] : []));

describe("activation replays nothing and keeps time (Hydration R3, R10; ServerRendering O3, O5)", () => {
  it("Hydration R3, R10: a paused timer transfers its time left unchanged, and keeps it two minutes later", async () => {
    const { hallOnVacation, hydratedHall } = await home();
    const server = await hallOnVacation.run();
    const client = await hydratedHall.run();
    const left = paused(server.checkpoints.server.inspection);

    expect(left.length).toBeGreaterThan(0);
    expect(paused(client.checkpoints.hydrated.inspection)).toEqual(left);
    expect(paused(client.checkpoints.later.inspection)).toEqual(left);
  });

  it("Hydration R10: the running boost keeps its due time, nothing elapsed between capture and hydration", async () => {
    const { hallOnVacation, hydratedHall } = await home();
    const server = await hallOnVacation.run();
    const client = await hydratedHall.run();

    expect(running(server.checkpoints.server.inspection).length).toBeGreaterThan(0);
    expect(running(client.checkpoints.hydrated.inspection)).toEqual(
      running(server.checkpoints.server.inspection),
    );
  });

  it("Hydration R10, I6: activation runs no entry action again: the hall's checks and boosts are the server's", async () => {
    const { hallOnVacation, hydratedHall } = await home();
    const server = await hallOnVacation.run();
    const client = await hydratedHall.run();

    const memoryOf = (cut: RuntimeCut) =>
      cut.actors.find((a) => a.actor.includes("hall"))?.snapshot.memory;

    expect(memoryOf(client.checkpoints.hydrated.inspection)).toEqual(
      memoryOf(server.checkpoints.server.inspection),
    );
  });
});

describe("an overdue schedule fires once (Hydration R10, R12; ServerRendering O5)", () => {
  it("Hydration R10, I6: the hall's boost, overdue when its payload is applied, ends once at activation and never again", async () => {
    const run = await (await home()).overdueBoost.run();

    const boostsOf = (cut: RuntimeCut) =>
      cut.actors.find((a) => a.actor.includes("hall"))?.snapshot.memory.boosts;

    expect(boostsOf(run.checkpoints.activated.inspection)).toBe(1);
    expect(boostsOf(run.checkpoints.after.inspection)).toBe(1);
  });
});

describe("the stream rows' cut members and a hydrated latest row (Hydration R7, R14; Inspection Q12)", () => {
  it("Hydration R14: a stream row in the cut lists last, bookmark, filled, owesMissed and reconnects", async () => {
    const run = await (await home()).kitchenReadings.run();
    const row = run.checkpoints.server.inspection.streams[0];

    expect(Object.keys(row ?? {})).toEqual(
      expect.arrayContaining(["last", "bookmark", "filled", "owesMissed", "reconnects"]),
    );
  });

  it("Hydration R7: the kitchen opens with the server's last reading", async () => {
    const { hydratedReadings, kitchenReadings } = await home();
    const server = await kitchenReadings.run();
    const payload = server.payloads["readings"];

    expect(server.checkpoints.server.read(kitchenReadingsRoom)?.memory.lastCelsius).toBe(22.5);
    expect(payload).toBeDefined();

    if (payload === undefined) return;

    const run = await hydratedReadings(payload).run();

    expect(run.checkpoints.hydrated.read(kitchenReadingsRoom)?.memory.lastCelsius).toBe(22.5);
  });
});

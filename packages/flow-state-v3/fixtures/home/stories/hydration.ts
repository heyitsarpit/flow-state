// @effect-diagnostics unstableApiUsage:off -- the production adapters' port is Effect's HttpClient, as home/app.ts sets it up
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { runtimeSetup } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { SensorsHttp } from "../adapters/sensors.ts";
import { ThermostatHttp } from "../adapters/thermostat.ts";
import { hall, homeApp, homeSetup, house } from "../app.ts";
import { House } from "../machines/house.ts";
import { Room } from "../machines/room.ts";
import { SensorsFake, ThermostatFake } from "../server/layer.ts";
import { HomeReadingsSocketLive, RoomAlertsLive } from "../streams/adapters.ts";
import { nurseryPage } from "./nursery.ts";
import {
  fakeLiveReadings,
  homeLiveReadingsApp,
  homeLiveReadingsSetup,
  homeStreamFixtures,
  kitchenReadingsRoom,
  RoomWithReadings,
} from "../streams/live-readings.ts";

/**
 * The home dashboard as the server renders it, saving nothing.
 */
export const homeServerSetup = runtimeSetup({
  app: homeApp,
  services: Layer.mergeAll(
    ThermostatHttp("https://thermostat.example").pipe(Layer.provide(FetchHttpClient.layer)),
    SensorsHttp("https://sensors.example").pipe(Layer.provide(FetchHttpClient.layer)),
  ),
  scope: "home",
});

/**
 * The readings page as the server renders it, saving nothing.
 */
export const readingsServerSetup = runtimeSetup({
  app: homeLiveReadingsApp,
  services: Layer.mergeAll(
    ThermostatHttp("https://thermostat.example").pipe(Layer.provide(FetchHttpClient.layer)),
    SensorsHttp("https://sensors.example").pipe(Layer.provide(FetchHttpClient.layer)),
    HomeReadingsSocketLive("wss://sensors.example/ws"),
    RoomAlertsLive("https://sensors.example"),
  ),
  scope: "home",
});

const fixtures = [ThermostatFake, SensorsFake];

/**
 * The server renders the hall heating while the house is on vacation and a boost runs: the vacation
 * pauses the hall's checks with time left, and the boost's timer runs.
 */
export const hallOnVacation = Story.app(homeServerSetup, {
  id: "home/server-hall",
  fixtures,
  runRules,
})
  .ensure(house)
  .send(house, House.E.StartVacation({ until: 36_000_000 }))
  .ensure(hall)
  .send(hall, Room.E.Connected())
  .send(hall, Room.E.SetTarget({ celsius: 22 }))
  .send(hall, Room.E.Boost())
  .advance("1 minute")
  .checkpoint("server")
  .dehydrate("hall", { within: "2 seconds" });

/**
 * The dashboard opens on the server's hall: a paused timer keeps its time left, a running one
 * keeps its due time, and two minutes later the paused one still has it.
 */
export const hydratedHall = Story.app(homeSetup, { id: "home/hydrated-hall", fixtures, runRules })
  .hydrate(hallOnVacation, "hall")
  .ensure(hall)
  .checkpoint("hydrated")
  .advance("2 minutes")
  .checkpoint("later");

/**
 * The server renders the kitchen's readings after one arrived, as its own run: a source may not
 * set world, and the fake stream delivers only to an open session.
 */
export const kitchenReadings = Story.app(readingsServerSetup, {
  id: "home/server-kitchen-readings",
  fixtures: homeStreamFixtures,
  runRules,
})
  .ensure(kitchenReadingsRoom)
  .send(kitchenReadingsRoom, RoomWithReadings.E.Connected())
  .world(fakeLiveReadings.live({ room: "kitchen" }, { proof: "ok" }))
  .world(
    fakeLiveReadings.emit({ room: "kitchen" }, { room: "kitchen", sensor: "t-1", celsius: 22.5 }),
  )
  .checkpoint("server")
  .dehydrate("readings", { within: "2 seconds" });

/**
 * The readings page opens on the server's kitchen payload: the row shows the server's last reading
 * while the client's own session connects.
 */
export const hydratedReadings = (
  payload: Awaited<ReturnType<typeof kitchenReadings.run>>["payloads"][string],
) =>
  Story.app(homeLiveReadingsSetup, {
    id: "home/hydrated-readings",
    fixtures: homeStreamFixtures,
    runRules,
  })
    .hydrate(payload)
    .ensure(kitchenReadingsRoom)
    .checkpoint("hydrated");

/**
 * The server renders the house, then, in the same request, the hall with a boost just started.
 */
export const houseThenHall = Story.app(homeServerSetup, {
  id: "home/server-house-then-hall",
  fixtures,
  runRules,
})
  .ensure(house)
  .dehydrate("house", { within: "2 seconds" })
  .ensure(hall)
  .send(hall, Room.E.Connected())
  .send(hall, Room.E.SetTarget({ celsius: 22 }))
  .send(hall, Room.E.Boost())
  .dehydrate("hall", { within: "2 seconds" });

/**
 * The dashboard opens on the house; the hall's prefetched payload is applied 31 minutes after it
 * was captured: the 30-minute boost is overdue and ends once, at activation, never again.
 */
export const overdueBoost = Story.app(homeSetup, { id: "home/overdue-boost", fixtures, runRules })
  .hydrate(houseThenHall, "house")
  .advance("31 minutes")
  .hydrate("hall")
  .ensure(hall)
  .checkpoint("activated")
  .advance("1 minute")
  .checkpoint("after");

/**
 * The home dashboard's server-data Stories, as the manifest lists them.
 */
export const hydrationStories = {
  hallOnVacation,
  hydratedHall,
  kitchenReadings,
  houseThenHall,
  overdueBoost,
  nurseryPage,
};

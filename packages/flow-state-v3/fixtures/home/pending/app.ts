// @effect-diagnostics unstableApiUsage:off -- the production adapters' port is Effect's HttpClient, as the app's real Layer would be
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../../src/index.ts";
import { SensorsHttp } from "../adapters/sensors.ts";
import { ThermostatHttp } from "../adapters/thermostat.ts";
import { ChimeMachine } from "../machines/chime.ts";
import { HouseMachine } from "../machines/house.ts";
import { ThermometerMachine } from "../machines/thermometer.ts";
import { TripMachine } from "../machines/trip.ts";
import { RoomMachine } from "./room.ts";

/**
 * The house.
 */
export const house = actorRef(HouseMachine, "home");

/**
 * A room, named by its name, whose listed sensors are live probes while it is online.
 */
export const probedRoom = (name: string) => actorRef(RoomMachine, { room: name });

/**
 * A room's thermometer card, named by room.
 */
export const card = (room: string) => actorRef(ThermometerMachine, { room });

/**
 * The home app grown with probes: every machine of the fixture, under the id the older setups'
 * apps use.
 */
export const homeProbesApp = app({
  id: "home",
  machines: {
    house: HouseMachine,
    rooms: { machine: RoomMachine, context: { mode: house } },
    trips: TripMachine,
    chimes: ChimeMachine,
    cards: ThermometerMachine,
  },
});

/**
 * The grown app's real setup: the thermostats and the sensors over HTTP, persisted, each capture
 * written at once.
 */
export const homeProbesSetup = runtimeSetup({
  app: homeProbesApp,
  services: Layer.mergeAll(
    ThermostatHttp("https://thermostat.example").pipe(Layer.provide(FetchHttpClient.layer)),
    SensorsHttp("https://sensors.example").pipe(Layer.provide(FetchHttpClient.layer)),
    layerIndexedDb(),
  ),
  scope: "home",
  persistence: { captureMs: 0 },
});

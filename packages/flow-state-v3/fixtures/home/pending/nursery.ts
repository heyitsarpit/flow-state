import { Schema, Stream } from "effect";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  runtimeSetup,
  stream,
} from "../../../src/index.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { HomeReadingsSocket, HomeReadingsSocketLive, LiveReading } from "../streams/adapters.ts";

/**
 * The nursery's readings: the family marks them private, so the whole value is sensitive.
 */
export const nurseryReadings = stream({
  id: "Home/nurseryReadings",
  input: { room: Schema.String },
  output: LiveReading.annotate({ sensitive: true }),
  key: ["room"],
  services: [HomeReadingsSocket],
  delivers: "latest",
  subscribe: (input) =>
    Stream.service(HomeReadingsSocket).pipe(
      Stream.flatMap((hub) => hub.stream({ room: input.room })),
    ),
});

/**
 * The nursery card: it counts the readings it heard while online, and keeps none of them.
 */
export const Nursery = definition({
  id: "Home/Nursery",
  states: ["OFFLINE", "ONLINE"],
  events: { Connected: {} },
  internalEvents: { Heard: {}, Lost: {} },
  memory: { heard: Flow.initial(Schema.Number, 0) },
  operations: ({ E }) => ({
    readings: nurseryReadings.outcomes({
      value: E.Heard,
      failure: {
        ReadingsDown: E.Lost,
        Closed: E.Lost,
        Silent: E.Lost,
        Flapping: E.Lost,
        Defect: E.Lost,
        Interrupted: E.Lost,
      },
    }),
  }),
});

/**
 * The nursery card's machine: online once connected, reading the nursery while online.
 */
export const NurseryMachine = machine(Nursery, ({ S, O }) => ({
  default: S.OFFLINE,
  on: { Heard: { updateMemory: ({ memory }) => ({ heard: memory.heard + 1 }) } },
  states: {
    OFFLINE: { on: { Connected: S.ONLINE } },
    ONLINE: { activities: [O.readings.subscribe(() => ({ room: "nursery" }))] },
  },
}));

/**
 * The nursery card everyone shares.
 */
export const nursery = actorRef(NurseryMachine, "nursery");

const nurseryApp = app({ id: "home", machines: { nursery: NurseryMachine } });

/**
 * The nursery page as the server renders it, saving nothing.
 */
export const nurseryServerSetup = runtimeSetup({
  app: nurseryApp,
  services: HomeReadingsSocketLive("wss://sensors.example/ws"),
  scope: "home",
});

/**
 * Deterministic fake of the nursery's readings.
 */
export const fakeNurseryReadings = Fake.stream(nurseryReadings);

const fixtures = [fakeNurseryReadings.layer(HomeReadingsSocket)];

/**
 * The server renders the nursery after a reading arrived, as its own run: the fake stream delivers
 * only to an open session, so the reading follows the connection.
 */
export const nurseryPage = Story.app(nurseryServerSetup, {
  id: "home/server-nursery",
  fixtures,
  runRules,
})
  .ensure(nursery)
  .send(nursery, Nursery.E.Connected())
  .world(fakeNurseryReadings.live({ room: "nursery" }, { proof: "ok" }))
  .world(
    fakeNurseryReadings.emit(
      { room: "nursery" },
      { room: "nursery", sensor: "n-1", celsius: 21.5 },
    ),
  )
  .checkpoint("server")
  .dehydrate("nursery", { within: "2 seconds" });

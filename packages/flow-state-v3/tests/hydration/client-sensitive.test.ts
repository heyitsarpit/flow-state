import { Duration, Effect, Formatter, Schema, Stream } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  resource,
  runtimeSetup,
  stream,
  trait,
} from "../../src/index.ts";
import {
  HomeReadingsSocket,
  HomeReadingsSocketLive,
  LiveReading,
  RoomAlert,
} from "../../fixtures/home/streams/adapters.ts";
import { RoomWithReadingsMachine } from "../../fixtures/home/streams/live-readings.ts";
import { inspect } from "../../src/host/inspect.ts";
import {
  applyHydration,
  compiledOf,
  Evidence,
  onEvidence,
  Operation,
  sensitiveStream,
} from "../../src/host/internals.ts";
import { dehydrate } from "../../src/host/server.ts";
import { Nursery, nurseryPage, nurseryServerSetup } from "../../fixtures/home/stories/nursery.ts";

// The client tests what it has loaded, not only what the server left out (Hydration R4, R6, R11):
// a payload from a build whose Schemas marked less is refused where the client's mark a slot's
// `seen`, a stream's latest value, or a lazy machine's memory once its code loads.

const Json = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

// A payload as plain JSON, edited by a test the way an older server or a forger would write it.
const plain = (payload: unknown) => Schema.decodeUnknownSync(Json)(Formatter.formatJson(payload));

const malformed = (seen: ReadonlyArray<Evidence>) =>
  seen.filter((e) => Evidence.$is("Reported")(e) && e.code === "HydrationMalformed");

// A vault and a reader of its code, as two builds declare them: the client's marks the code.
const builds = (marked: boolean) => {
  const code = marked ? Schema.String.annotate({ sensitive: true }) : Schema.String;

  const Vault = definition({
    id: "Test/Vault",
    states: ["OPEN"],
    events: { Set: { code: Schema.String } },
    memory: { code: Flow.initial(code, "") },
  });

  const VaultMachine = machine(Vault, ({ S }) => ({
    default: S.OPEN,
    on: { Set: { updateMemory: ({ event }) => ({ code: event.code }) } },
  }));

  const vault = actorRef(VaultMachine, "main");

  const Reader = definition({
    id: "Test/Reader",
    states: ["OPEN"],
    events: {},
    memory: { opened: Flow.initial(Schema.Number, 0) },
    context: { code: Flow.context(Vault.M.code) },
  });

  const ReaderMachine = machine(Reader, ({ S }) => ({ default: S.OPEN }));

  const shown = app({
    id: "test",
    machines: { vault: VaultMachine, reader: { machine: ReaderMachine, context: { code: vault } } },
  });

  return {
    vault,
    set: (to: string) => Vault.E.Set({ code: to }),
    reader: actorRef(ReaderMachine, "main"),
    setup: runtimeSetup({ app: shown }),
  };
};

describe("a slot's seen (Hydration R4)", () => {
  it("Hydration R4: a reader whose saved seen the client's Schema marks sensitive is refused, though its vault was left out", async () => {
    const server = builds(false);
    const client = builds(true);

    const payload = plain(
      await dehydrate(
        server.setup,
        (runtime) => {
          runtime.ensureActor(server.vault).send(server.set("4321"));
          runtime.ensureActor(server.reader);
        },
        { within: "2 seconds" },
      ),
    );

    const pieces = Schema.decodeUnknownSync(
      Schema.Struct({ actors: Schema.Record(Schema.String, Schema.String) }),
    )(payload["pieces"]);

    const forged = {
      ...payload,
      pieces: {
        ...Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
          payload["pieces"],
        ),
        actors: Object.fromEntries(
          Object.entries(pieces.actors).filter(([key]) => !key.includes("Test/Vault")),
        ),
      },
    };

    const runtime = client.setup.construct();
    const seen: Array<Evidence> = [];

    onEvidence(runtime, (e) => seen.push(e));
    // @ts-expect-error Hydration R6: a payload edited by hand is no Hydration; the gate checks it untyped
    applyHydration(runtime, forged);
    await Effect.runPromise(runtime.ready());

    expect(malformed(seen)).toHaveLength(1);
    expect(inspect(runtime).actors).toEqual([]);
  });
});

// The nursery as a client build declares it whose readings are keyed by a room it marks sensitive.
const keyMarkedNursery = () => {
  const readings = stream({
    id: "Home/nurseryReadings",
    input: { room: Schema.String.annotate({ sensitive: true }) },
    output: LiveReading.annotate({ sensitive: true }),
    key: ["room"],
    services: [HomeReadingsSocket],
    delivers: "latest",
    subscribe: (input) =>
      Stream.service(HomeReadingsSocket).pipe(
        Stream.flatMap((hub) => hub.stream({ room: input.room })),
      ),
  });

  const Marked = definition({
    id: Nursery.id,
    states: ["OFFLINE", "ONLINE"],
    events: { Connected: {} },
    internalEvents: { Heard: {}, Lost: {} },
    memory: { heard: Flow.initial(Schema.Number, 0) },
    operations: ({ E }) => ({
      readings: readings.outcomes({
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

  const MarkedMachine = machine(Marked, ({ S, O }) => ({
    default: S.OFFLINE,
    on: { Heard: { updateMemory: ({ memory }) => ({ heard: memory.heard + 1 }) } },
    states: {
      OFFLINE: { on: { Connected: S.ONLINE } },
      ONLINE: { activities: [O.readings.subscribe(() => ({ room: "nursery" }))] },
    },
  }));

  return runtimeSetup({
    app: app({ id: "home", machines: { nursery: MarkedMachine } }),
    services: HomeReadingsSocketLive("wss://sensors.example/ws"),
    scope: "home",
  });
};

// Applies a nursery payload to a fresh Runtime of `setup` through the gate: its malformed reports
// and the actors it took.
// FLOW_STATE_ALLOW_UNKNOWN: the gate checks a payload untyped.
const throughGate = async (setup: typeof nurseryServerSetup, payload: unknown) => {
  const runtime = setup.construct();
  const seen: Array<Evidence> = [];

  onEvidence(runtime, (e) => seen.push(e));
  // @ts-expect-error Hydration R6: a payload edited by hand is no Hydration; the gate checks it untyped
  applyHydration(runtime, payload);
  await Effect.runPromise(runtime.ready());
  const taken = inspect(runtime).actors;
  await Effect.runPromise(runtime.dispose());

  return { malformed: malformed(seen).length, taken };
};

// A hall alarm over a positioned feed, as two builds declare it: the client's marks the sequence.
const alarmBuild = (marked: boolean) => {
  const Alert = Schema.Struct({
    ...RoomAlert.fields,
    seq: marked ? Schema.Number.annotate({ sensitive: true }) : Schema.Number,
  });

  const alerts = stream({
    id: "Test/hallAlerts",
    input: { room: Schema.String },
    output: Alert,
    key: ["room"],
    services: [HomeReadingsSocket],
    delivers: "every",
    position: "seq",
    subscribe: () => Stream.empty,
  });

  const Alarm = definition({
    id: "Test/Alarm",
    states: ["ARMED"],
    events: {},
    internalEvents: { Alerted: {}, Lost: {} },
    // The list the feed fills keeps its sequence unmarked: only the row's position is marked.
    memory: {
      alerts: Flow.initial(
        Schema.Array(Schema.Struct({ ...RoomAlert.fields, seq: Schema.Number })),
        [],
      ),
    },
    operations: ({ E }) => ({
      alerts: alerts.outcomes({
        fills: "alerts",
        value: E.Alerted,
        missed: { Unproven: E.Lost, Lost: E.Lost, Reset: E.Lost },
        failure: {
          Closed: E.Lost,
          Silent: E.Lost,
          Flapping: E.Lost,
          Defect: E.Lost,
          Interrupted: E.Lost,
        },
      }),
    }),
  });

  const AlarmMachine = machine(Alarm, ({ S }) => ({ default: S.ARMED }));

  return {
    alarm: actorRef(AlarmMachine, "hall"),
    setup: runtimeSetup({
      app: app({ id: "test", machines: { alarm: AlarmMachine } }),
      services: HomeReadingsSocketLive("wss://sensors.example/ws"),
    }),
  };
};

const Body = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

// The hall alarm's payload as an older server wrote it: a server opens no positioned feed, so
// this one states the row's position, sequence 7, as the client's own record would hold it.
const alarmPayload = async () => {
  const server = alarmBuild(false);

  const payload = plain(
    await dehydrate(
      server.setup,
      (runtime) => {
        runtime.ensureActor(server.alarm);
      },
      { within: "2 seconds" },
    ),
  );

  const pieces = Schema.decodeUnknownSync(
    Schema.Struct({ actors: Schema.Record(Schema.String, Schema.String) }),
  )(payload["pieces"]);

  const actors = Object.fromEntries(
    Object.entries(pieces.actors).map(([key, text]) => {
      const record = Schema.decodeUnknownSync(Body)(text);

      const body = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
        record["body"],
      );

      return [
        key,
        Formatter.formatJson({
          ...record,
          body: Object.fromEntries(
            Object.entries({
              ...body,
              bookmarks: { alerts: { [Formatter.formatJson({ room: "hall" })]: { at: 7 } } },
            }).toSorted(([a], [b]) => (a < b ? -1 : 1)),
          ),
        }),
      ];
    }),
  );

  return {
    ...payload,
    pieces: {
      ...Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(payload["pieces"]),
      actors,
    },
  };
};

// Applies the alarm's payload through the gate of a client build: its malformed reports and how
// many actors it took.
// FLOW_STATE_ALLOW_UNKNOWN: the gate checks a payload untyped.
const throughAlarmGate = async (marked: boolean, payload: unknown) => {
  const runtime = alarmBuild(marked).setup.construct();
  const seen: Array<Evidence> = [];

  onEvidence(runtime, (e) => seen.push(e));
  // @ts-expect-error Hydration R6: a payload edited by hand is no Hydration; the gate checks it untyped
  applyHydration(runtime, payload);
  await Effect.runPromise(runtime.ready());
  const actors = inspect(runtime).actors.length;
  await Effect.runPromise(runtime.dispose());

  return { malformed: malformed(seen).length, actors };
};

describe("a stream row's key and position, through the gate on a real payload (Hydration R4, R6)", () => {
  it("Hydration R4, R6: the nursery's real payload reaches a client whose build marks the readings' room sensitive: the gate refuses it and takes no actor", async () => {
    const run = await nurseryPage.run();

    // FLOW_STATE_ALLOW_UNKNOWN: a client build of another type takes the same payload untyped.
    const shown = await throughGate(keyMarkedNursery(), run.payloads["nursery"]);

    expect(shown).toEqual({ malformed: 1, taken: [] });
  });

  it("Hydration R4, R6: an older server's alarm row that stated its position reaches the gate: refused where the client's Schema marks the sequence, taken where it does not", async () => {
    const payload = await alarmPayload();

    expect(await throughAlarmGate(false, payload)).toEqual({ malformed: 0, actors: 1 });
    expect(await throughAlarmGate(true, payload)).toEqual({ malformed: 1, actors: 0 });
  });
});

describe("a stream's latest value (Hydration R4)", () => {
  it("Hydration R4: a nursery row carrying a latest value the client's Schema marks sensitive is refused", async () => {
    const run = await nurseryPage.run();

    // An older server's row, which kept the reading the client's Schema marks.
    const older = Formatter.formatJson(run.payloads["nursery"]).replace(
      String.raw`{\"filled\":true,\"heard\":true}`,
      String.raw`{\"filled\":true,\"heard\":true,\"last\":{\"at\":0,\"value\":{\"celsius\":21.5,\"room\":\"nursery\",\"sensor\":\"n-1\"}}}`,
    );

    expect(older).toContain("21.5");

    const runtime = nurseryServerSetup.construct();
    const seen: Array<Evidence> = [];

    onEvidence(runtime, (e) => seen.push(e));
    // @ts-expect-error Hydration R6: a payload edited by hand is no Hydration; the gate checks it untyped
    applyHydration(runtime, Schema.decodeUnknownSync(Json)(older));
    await Effect.runPromise(runtime.ready());

    expect(malformed(seen)).toHaveLength(1);
    expect(inspect(runtime).actors).toEqual([]);
    await Effect.runPromise(runtime.dispose());
  });
});

// A locker loaded on demand, as two builds declare it: the client's marks its PIN.
const lockerBuild = (marked: boolean) => {
  const pin = marked ? Schema.String.annotate({ sensitive: true }) : Schema.String;

  const Locker = definition({
    id: "Test/Locker",
    states: ["OPEN"],
    events: { Set: { pin: Schema.String } },
    memory: { pin: Flow.initial(pin, "") },
  });

  const LockerMachine = machine(Locker, ({ S }) => ({
    default: S.OPEN,
    on: { Set: { updateMemory: ({ event }) => ({ pin: event.pin }) } },
  }));

  const shown = app({
    id: "test",
    machines: { locker: { id: "Test/Locker", load: () => Promise.resolve(LockerMachine) } },
  });

  return {
    locker: actorRef(LockerMachine, "main"),
    set: (to: string) => Locker.E.Set({ pin: to }),
    setup: runtimeSetup({ app: shown }),
  };
};

describe("a lazy piece rechecked when its code loads (Hydration R4, R11)", () => {
  it("Hydration R4, R11: the locker staged from an older server is refused when the holding call adopts it, and opens fresh", async () => {
    const server = lockerBuild(false);
    const client = lockerBuild(true);

    const payload = await dehydrate(
      server.setup,
      (runtime) => {
        runtime.ensureActor(server.locker).send(server.set("1234"));
      },
      { within: "2 seconds" },
    );

    expect(Formatter.formatJson(payload)).toContain("1234");

    const runtime = client.setup.construct();
    const seen: Array<Evidence> = [];

    onEvidence(runtime, (e) => seen.push(e));
    applyHydration(runtime, payload);
    await Effect.runPromise(runtime.ready());

    expect(malformed(seen)).toHaveLength(0);

    runtime.ensureActor(client.locker);

    expect(malformed(seen)).toHaveLength(1);
    expect(Formatter.formatJson(inspect(runtime).actors)).not.toContain("1234");
    await Effect.runPromise(Effect.sleep(Duration.millis(1)));
    await Effect.runPromise(runtime.dispose());
  });
});

// A meter's readings as a build declares them: the client's marks the room the row is keyed by.
const meterOf = (marked: boolean) => {
  const readings = stream({
    id: "Test/meterReadings",
    input: { room: marked ? Schema.String.annotate({ sensitive: true }) : Schema.String },
    output: LiveReading,
    key: ["room"],
    services: [HomeReadingsSocket],
    delivers: "latest",
    subscribe: (input) =>
      Stream.service(HomeReadingsSocket).pipe(
        Stream.flatMap((hub) => hub.stream({ room: input.room })),
      ),
  });

  const Meter = definition({
    id: "Test/Meter",
    states: ["ON"],
    events: {},
    internalEvents: { Heard: {}, Lost: {} },
    memory: { heard: Flow.initial(Schema.Number, 0) },
    operations: ({ E }) => ({
      readings: readings.outcomes({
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

  return compiledOf(machine(Meter, ({ S }) => ({ default: S.ON })));
};

// What the client's test marks of a meter build's readings row.
const keyMarked = (marked: boolean) => {
  const op = meterOf(marked).operations.get("readings");

  return op !== undefined && Operation.$is("Stream")(op) && sensitiveStream(op).key;
};

// What the client's test marks of the kitchen's alerts row, its sequence marked or not.
const positionMarked = (marked: boolean) => {
  const op = compiledOf(RoomWithReadingsMachine).operations.get("roomAlerts");

  if (op === undefined || !Operation.$is("Stream")(op)) return undefined;

  const seq = marked ? Schema.Number.annotate({ sensitive: true }) : Schema.Number;
  const output = Schema.toCodecJson(Schema.Struct({ ...RoomAlert.fields, seq }));

  return sensitiveStream({ ...op, outputJson: output }).at;
};

describe("a stream row's key and position (Hydration R4)", () => {
  it("Hydration R4: the client refuses a row under a stream key its Schema marks sensitive", () => {
    expect([keyMarked(false), keyMarked(true)]).toEqual([false, true]);
  });

  it("Hydration R4: the client refuses a row's position its Schema marks sensitive", () => {
    expect([positionMarked(false), positionMarked(true)]).toEqual([false, true]);
  });
});

// A shelf of stock read through a resource, as a build declares it: the client's marks the count.
const shelfOf = (marked: boolean) => {
  const stock = resource({
    id: "Test/stock",
    input: { shelf: Schema.String },
    output: Schema.Struct({
      count: marked ? Schema.Number.annotate({ sensitive: true }) : Schema.Number,
    }),
    key: ["shelf"],
    services: [],
    staleTime: "10 seconds",
    gcTime: "1 minute",
    lookup: () => Effect.succeed({ count: 7 }),
  });

  const Shelf = definition({
    id: "Test/Shelf",
    states: ["SHOWN"],
    events: {},
    internalEvents: { Read: { count: Schema.Number }, Unread: {} },
    memory: { count: Flow.initial(Schema.Number, 0) },
    operations: ({ E }) => ({
      stock: stock.outcomes({
        value: E.Read.from((v) => ({ count: v.count })),
        failure: { Defect: E.Unread, Interrupted: E.Unread },
      }),
    }),
  });

  const ShelfMachine = machine(Shelf, ({ S, O }) => ({
    default: S.SHOWN,
    states: { SHOWN: { activities: [O.stock.subscribe(() => ({ shelf: "a" }))] } },
  }));

  return {
    shelf: actorRef(ShelfMachine, "a"),
    setup: runtimeSetup({ app: app({ id: "test", machines: { shelf: ShelfMachine } }) }),
  };
};

describe("a resource entry (Hydration R4)", () => {
  it("Hydration R4: an entry whose data the client's Schema marks sensitive is refused", async () => {
    const server = shelfOf(false);
    const client = shelfOf(true);

    const payload = await dehydrate(
      server.setup,
      (runtime) => {
        runtime.ensureActor(server.shelf);
      },
      { within: "2 seconds" },
    );

    expect(Formatter.formatJson(payload)).toContain("Test/stock");

    const runtime = client.setup.construct();
    const seen: Array<Evidence> = [];

    onEvidence(runtime, (e) => seen.push(e));
    applyHydration(runtime, payload);
    await Effect.runPromise(runtime.ready());

    expect(malformed(seen)).toHaveLength(1);
    expect(inspect(runtime).resources).toEqual([]);
    await Effect.runPromise(runtime.dispose());
  });
});

// A notebook placing a pad, as a build declares it: the client's marks the pad's note.
const notebookOf = (marked: boolean) => {
  const Pad = trait(
    {
      id: "Test/Pad",
      hostEvents: { Typed: { text: Schema.String } },
      memory: {
        note: Flow.initial(
          marked ? Schema.String.annotate({ sensitive: true }) : Schema.String,
          "",
        ),
      },
    },
    () => ({ on: { Typed: { updateMemory: ({ event }) => ({ note: event.text }) } } }),
  );

  const Notebook = definition({
    id: "Test/Notebook",
    states: [{ OPEN: Flow.state({}, { traits: { pad: Pad } }) }],
    events: { Type: { text: Schema.String } },
    memory: { pages: Flow.initial(Schema.Number, 1) },
  });

  const NotebookMachine = machine(Notebook, ({ S, E }) => ({
    default: S.OPEN,
    states: {
      OPEN: {
        traits: { pad: {} },
        on: { Type: { raise: [E.pad.Typed.from(({ event }) => ({ text: event.text }))] } },
      },
    },
  }));

  return {
    notebook: actorRef(NotebookMachine, "main"),
    type: (text: string) => Notebook.E.Type({ text }),
    setup: runtimeSetup({ app: app({ id: "test", machines: { notebook: NotebookMachine } }) }),
  };
};

describe("a fragment's memory (Hydration R4)", () => {
  it("Hydration R4: a notebook whose pad's note the client's Schema marks sensitive is refused", async () => {
    const server = notebookOf(false);
    const client = notebookOf(true);

    const payload = await dehydrate(
      server.setup,
      (runtime) => {
        runtime.ensureActor(server.notebook).send(server.type("door code 1234"));
      },
      { within: "2 seconds" },
    );

    expect(Formatter.formatJson(payload)).toContain("door code 1234");

    const runtime = client.setup.construct();
    const seen: Array<Evidence> = [];

    onEvidence(runtime, (e) => seen.push(e));
    applyHydration(runtime, payload);
    await Effect.runPromise(runtime.ready());

    expect(malformed(seen)).toHaveLength(1);
    expect(inspect(runtime).actors).toEqual([]);
    await Effect.runPromise(runtime.dispose());
  });
});

import { Duration, Effect, Formatter, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../src/index.ts";
import { inspect } from "../../src/host/inspect.ts";
import { applyHydration, Evidence, onEvidence } from "../../src/host/internals.ts";
import { dehydrate } from "../../src/host/server.ts";
import { nurseryPage, nurseryServerSetup } from "../../fixtures/home/stories/nursery.ts";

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

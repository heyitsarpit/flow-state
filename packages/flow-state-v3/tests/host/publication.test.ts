import { Deferred, Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { mainSession, wallAvatar, wallBadge, workspaceGrown } from "../../fixtures/session/app.ts";
import { Badge } from "../../fixtures/session/machines/badge.ts";
import { Session } from "../../fixtures/session/machines/session.ts";
import { IdentityFake, WorkspaceFake } from "../../fixtures/session/server/layer.ts";
import * as Internals from "../../src/host/internals.ts";
import { Fake } from "../../src/host/testing/index.ts";
import { runtimeSetup } from "../../src/index.ts";

// The publication (Host R1 to R4, R15; I1 to I7, I24): a reader sees only published worlds, read
// from the memo; a snapshot listener is told once per publication and only when its actor's
// snapshot changed; stop and dispose tell every reader once. Read through the handles the React
// binding reads: `getSnapshot` and `subscribe`.

// The workspace in memory; persisted, its sign-in is written ahead, so it reaches the avatars.
const services = Layer.provide(
  Layer.mergeAll(IdentityFake, WorkspaceFake, Fake.storage.layer()),
  Fake.world,
);

const workspace = (persisted: boolean) =>
  persisted
    ? runtimeSetup({
        app: workspaceGrown,
        services,
        scope: "workspace",
        persistence: { captureMs: 0 },
      }).construct()
    : runtimeSetup({ app: workspaceGrown, services }).construct();

const ready = async (persisted = false) => {
  const runtime = workspace(persisted);
  await Effect.runPromise(runtime.ready());

  return runtime;
};

// Lets the driver's tasks run: a send is served in a later task.
const settleTask = Effect.sleep("1 millis");
const settle = () => Effect.runPromise(settleTask);

// Resolves once `done` holds, checked after each host task; fails after 10 seconds on the
// Effect clock, however many tasks ran.
const until = (done: () => boolean) =>
  Effect.runPromise(
    Effect.repeat(Effect.andThen(settleTask, Effect.sync(done)), { until: (held) => held }).pipe(
      Effect.timeout("10 seconds"),
    ),
  );

describe("getSnapshot reads the memo (Host R2, I2)", () => {
  it("Host I2: two reads with no publication between return the same object", async () => {
    const runtime = await ready();
    const badge = runtime.ensureActor(wallBadge(0));

    expect(badge.getSnapshot()).toBe(badge.getSnapshot());
  });

  it("Host R2: a turn on one actor gives it a new snapshot and leaves another's the same object", async () => {
    const runtime = await ready();
    const pinged = runtime.ensureActor(wallBadge(0));
    const other = runtime.ensureActor(wallBadge(1));
    await settle();
    const [before, otherBefore] = [pinged.getSnapshot(), other.getSnapshot()];
    pinged.send(Badge.E.Ping());
    await settle();

    expect(pinged.getSnapshot()).not.toBe(before);
    expect(other.getSnapshot()).toBe(otherBefore);
  });
});

describe("snapshot listeners (Host R2, I3)", () => {
  it("Host I3: a listener of the changed actor is told once per publication; another actor's listener is not told", async () => {
    const runtime = await ready();
    const pinged = runtime.ensureActor(wallBadge(0));
    const other = runtime.ensureActor(wallBadge(1));
    await settle();
    const told = { pinged: 0, other: 0 };
    pinged.subscribe(() => void (told.pinged += 1));
    other.subscribe(() => void (told.other += 1));
    pinged.send(Badge.E.Ping());
    await settle();

    expect(told).toEqual({ pinged: 1, other: 0 });
  });

  it("Host I3: a turn that leaves the snapshot equal tells no listener", async () => {
    const runtime = await ready();
    const session = runtime.ensureActor(mainSession);
    await settle();
    let told = 0;
    session.subscribe(() => void (told += 1));
    session.send(Session.E.GiveUp());
    await settle();

    expect(told).toBe(0);
  });

  it("Host R1 (T6's fan-out over the session's avatars, the app's widest provider): a sign-in heard by 150 avatars tells the first and last avatars' listeners once each, when every avatar's snapshot is already new", async () => {
    const runtime = await ready(true);
    const avatars = Array.from({ length: 150 }, (_, n) => runtime.ensureActor(wallAvatar(n)));
    const session = runtime.ensureActor(mainSession);

    // Every avatar started and its restore published before the listeners are added: the wait
    // ends when the driver is idle, no write is out and every avatar shows a snapshot, checked
    // each host task and bounded by time, never by a count of tasks.
    const read = () => avatars.map((a) => a.getSnapshot());

    await until(
      () =>
        Internals.driverIdle(runtime) &&
        runtime.unsettledWrites().length === 0 &&
        read().every(Option.isSome),
    );

    const before = read();
    const seen: Array<number> = [];
    const told = Effect.runSync(Deferred.make<void>());

    // The first avatar and the last: a publication with mail owed would tell the first early.
    for (const avatar of [avatars[0], avatars[149]])
      avatar?.subscribe(() => {
        seen.push(avatars.filter((a, n) => a.getSnapshot() === before[n]).length);

        if (seen.length >= 2) Effect.runSync(Deferred.succeed(told, undefined));
      });
    session.send(Session.E.SignIn({ user: "ada" }));

    // Both listeners' tells are the event waited on, bounded by time.
    await Effect.runPromise(Effect.timeout(Deferred.await(told), "10 seconds"));

    expect(seen).toEqual([0, 0]);
  });
});

describe("the end of a Runtime and of an actor (Host R4, I5, R15, I24)", () => {
  it("Host R4: a stopped listener is not told again; the other listener of the actor still is", async () => {
    const runtime = await ready();
    const badge = runtime.ensureActor(wallBadge(0));
    await settle();
    const told = { stopped: 0, kept: 0 };
    const stop = badge.subscribe(() => void (told.stopped += 1));
    badge.subscribe(() => void (told.kept += 1));
    stop();
    stop();
    runtime.disposeActor(wallBadge(0));
    await settle();

    expect(told).toEqual({ stopped: 0, kept: 1 });
  });

  it("Host I5: dispose tells every listener exactly once, and none again", async () => {
    const runtime = await ready();
    const badges = [runtime.ensureActor(wallBadge(0)), runtime.ensureActor(wallBadge(1))];
    await settle();
    const told = [0, 0];

    for (const [n, b] of badges.entries()) b.subscribe(() => void (told[n] = (told[n] ?? 0) + 1));
    await Effect.runPromise(runtime.dispose());
    await settle();

    expect(told).toEqual([1, 1]);
    expect(Option.map(badges[0]?.getSnapshot() ?? Option.none(), (s) => s.lifecycle)).toEqual(
      Option.some("disposed"),
    );
  });

  it("Host I5: a listener that throws at dispose is reported once, as the page reports an error, and dispose ends, once and again", async () => {
    // The page's own reportError, recorded: the report never reaches the test runner as uncaught.
    const reported: Array<string> = [];

    Object.defineProperty(globalThis, "reportError", {
      value: (error: Error) => void reported.push(error.message),
      configurable: true,
    });

    const runtime = await ready();
    const badges = [runtime.ensureActor(wallBadge(0)), runtime.ensureActor(wallBadge(1))];
    await settle();
    let told = 0;
    badges[0]?.subscribe(() => {
      throw new Error("a listener's own bug");
    });
    badges[1]?.subscribe(() => void (told += 1));

    const ended = await Effect.runPromise(
      Effect.exit(Effect.andThen(runtime.dispose(), runtime.dispose())).pipe(
        Effect.timeoutOption("2 seconds"),
      ),
    );

    expect(Option.map(ended, (exit) => exit._tag)).toEqual(Option.some("Success"));
    expect(told).toBe(1);
    Reflect.deleteProperty(globalThis, "reportError");

    expect(reported).toHaveLength(1);
    expect(reported[0]).toContain("subscribe");
  });

  it("Host R4: subscribe after the final publication never calls its listener", async () => {
    const runtime = await ready();
    const badge = runtime.ensureActor(wallBadge(0));
    await Effect.runPromise(runtime.dispose());
    let told = 0;
    badge.subscribe(() => void (told += 1));
    await settle();

    expect(told).toBe(0);
  });

  it("Host R4, R15: a disposed actor tells its listener once, and its snapshot then reads disposed, never none", async () => {
    const runtime = await ready();
    const badge = runtime.ensureActor(wallBadge(0));
    await settle();
    let told = 0;
    badge.subscribe(() => void (told += 1));
    runtime.disposeActor(wallBadge(0));
    await settle();

    expect(told).toBe(1);
    expect(Option.map(badge.getSnapshot(), (s) => s.lifecycle)).toEqual(Option.some("disposed"));
  });
});

describe("emits are delivered after the publication that holds their turn (Host R3, I4)", () => {
  it("Host I4: when the pager's PageChanged listener runs, the snapshot listener of that publication has run and getSnapshot shows the page the emit names", async () => {
    const { searchPaged } = await import("../../fixtures/search/paged-app.ts");
    const { PagerMachine, Pager } = await import("../../fixtures/search/machines/pager.ts");
    const { SearchFake } = await import("../../fixtures/search/server/layer.ts");

    const runtime = runtimeSetup({
      app: searchPaged,
      services: Layer.provide(SearchFake, Fake.world),
    }).construct();

    await Effect.runPromise(runtime.ready());
    const pager = runtime.createActor(PagerMachine, { input: {}, props: { total: 95, size: 20 } });
    await settle();
    const order: Array<string> = [];

    pager.subscribe(() => void order.push("snapshot"));
    pager.onEmit({
      PageChanged: ({ page }) =>
        void order.push(
          `emit ${String(page)} read ${String(Option.map(pager.getSnapshot(), (s) => s.memory.page).pipe(Option.getOrElse(() => -1)))}`,
        ),
    });
    pager.send(Pager.E.Go({ page: 4 }));
    await settle();

    expect(order).toEqual(["snapshot", "emit 4 read 4"]);
  });
});

describe("an emit is delivered even when no snapshot changed (Host R3)", () => {
  it("Host R3: the pager's Announce emits PageChanged once and changes no snapshot, so its emit listener runs and no snapshot listener does", async () => {
    const { searchPaged } = await import("../../fixtures/search/paged-app.ts");
    const { PagerMachine, Pager } = await import("../../fixtures/search/machines/pager.ts");
    const { SearchFake } = await import("../../fixtures/search/server/layer.ts");

    const runtime = runtimeSetup({
      app: searchPaged,
      services: Layer.provide(SearchFake, Fake.world),
    }).construct();

    await Effect.runPromise(runtime.ready());
    const pager = runtime.createActor(PagerMachine, { input: {}, props: { total: 95, size: 20 } });
    pager.send(Pager.E.Go({ page: 2 }));
    await settle();
    const before = pager.getSnapshot();
    const emits: Array<number> = [];
    const told = { snapshot: 0, emits };

    pager.subscribe(() => void (told.snapshot += 1));
    pager.onEmit({ PageChanged: ({ page }) => void told.emits.push(page) });
    pager.send(Pager.E.Announce());
    await settle();

    expect(told).toEqual({ snapshot: 0, emits: [2] });
    expect(pager.getSnapshot()).toBe(before);
  });
});

import {
  type Cause,
  Deferred,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Queue,
  Result,
  Schema,
} from "effect";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../fixtures/rules.ts";
import { attachInspector } from "../../src/host/inspect.ts";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorKey, encodeCanonical, Store, Evidence } from "../../src/host/internals.ts";
import { Fake, Story } from "../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Feed,
  Flow,
  machine,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";

const Item = Schema.Struct({ seq: Schema.Number, value: Schema.String });
const LatestItem = Schema.Struct({ v: Schema.String });

const EnvelopeMeta = Schema.fromJsonString(
  Schema.Struct({
    format: Schema.Number,
    shape: Schema.optionalKey(Schema.String),
    body: Schema.Record(Schema.String, Schema.Unknown),
  }),
);

const decodeEnvelope = Schema.decodeUnknownSync(EnvelopeMeta);

const recordOf = (value: unknown) => {
  if (Predicate.isObject(value)) return value;

  const empty: { readonly [x: string]: unknown } = {};

  return empty;
};

const actorStorageKey = (machine: string, name: string) => `actor/${actorKey({ machine, name })}`;

describe("Streams R11, R12, I7: FORMAT = 8 bookmark persistence, CorruptBookmark, UnencodableValue, and latest heard", () => {
  it("Streams R11, I7: keys bookmarks by [operation][keyText], suppresses unchanged post-reload latest via heard while delivering changed values, isolates CorruptBookmark on every only, and emits UnencodableValue without withholding actor", async () => {
    const { stream } = await import("../../src/index.ts");

    const feed = stream({
      id: "Persist/Feed",
      input: { streamId: Schema.String },
      output: Item,
      key: ["streamId"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => {
        throw new Error("Story uses Fake.stream");
      },
      catchUp: () => {
        throw new Error("Story uses Fake.stream");
      },
    });

    const latestFeed = stream({
      id: "Persist/Latest",
      input: { slot: Schema.String },
      output: LatestItem,
      key: ["slot"],
      services: [],
      delivers: "latest",
      subscribe: () => {
        throw new Error("Story uses Fake.stream");
      },
    });

    const Def = definition({
      id: "Persist/TwoOps",
      persist: true,
      states: ["READY"],
      events: { SetSeq: { at: Schema.Number } },
      internalEvents: {
        GotA: { seq: Schema.Number },
        GotB: { seq: Schema.Number },
        LatestVal: { v: Schema.String },
        GapA: { kind: Schema.String },
        GapB: { kind: Schema.String },
        Err: {},
      },
      memory: {
        seqA: Flow.initial(Schema.Array(Schema.Number), []),
        seqB: Flow.initial(Schema.Array(Schema.Number), []),
        gapsA: Flow.initial(Schema.Array(Schema.String), []),
        gapsB: Flow.initial(Schema.Array(Schema.String), []),
        latestSeen: Flow.initial(Schema.Number, 0),
        latestValue: Flow.initial(Schema.String, ""),
        untouchedNote: Flow.initial(Schema.String, "keep-me"),
      },
      operations: ({ E }) => ({
        opA: feed.outcomes({
          fills: "seqA",
          value: E.GotA.from((i) => ({ seq: i.seq })),
          missed: {
            Unproven: E.GapA.from(() => ({ kind: "Unproven" })),
            Lost: E.GapA.from(() => ({ kind: "Lost" })),
            Reset: E.GapA.from(() => ({ kind: "Reset" })),
          },
          failure: {
            Closed: E.Err,
            Silent: E.Err,
            Flapping: E.Err,
            Defect: E.Err,
            Interrupted: E.Err,
          },
        }),
        opB: feed.outcomes({
          fills: "seqB",
          value: E.GotB.from((i) => ({ seq: i.seq })),
          missed: {
            Unproven: E.GapB.from(() => ({ kind: "Unproven" })),
            Lost: E.GapB.from(() => ({ kind: "Lost" })),
            Reset: E.GapB.from(() => ({ kind: "Reset" })),
          },
          failure: {
            Closed: E.Err,
            Silent: E.Err,
            Flapping: E.Err,
            Defect: E.Err,
            Interrupted: E.Err,
          },
        }),
        latestSlot: latestFeed.outcomes({
          value: E.LatestVal.from((i) => ({ v: i.v })),
          failure: {
            Closed: Flow.ignore,
            Silent: Flow.ignore,
            Flapping: Flow.ignore,
            Defect: Flow.ignore,
            Interrupted: Flow.ignore,
          },
        }),
      }),
    });

    const M = machine(Def, ({ S, O }) => ({
      default: S.READY,
      states: {
        READY: {
          activities: [
            O.opA.subscribe(() => ({ streamId: "shared-key" })),
            O.opB.subscribe(() => ({ streamId: "shared-key" })),
            O.latestSlot.subscribe(() => ({ slot: "s1" })),
          ],
        },
      },
      on: {
        GotA: { updateMemory: ({ event, memory }) => ({ seqA: [...memory.seqA, event.seq] }) },
        GotB: { updateMemory: ({ event, memory }) => ({ seqB: [...memory.seqB, event.seq] }) },
        GapA: { updateMemory: ({ event, memory }) => ({ gapsA: [...memory.gapsA, event.kind] }) },
        GapB: { updateMemory: ({ event, memory }) => ({ gapsB: [...memory.gapsB, event.kind] }) },
        LatestVal: {
          updateMemory: ({ event, memory }) => ({
            latestSeen: memory.latestSeen + 1,
            latestValue: event.v,
          }),
        },
        SetSeq: {
          actions: [
            O.opA.bookmark(({ event }) => ({ key: { streamId: "shared-key" }, at: event.at })),
          ],
        },
        Err: {},
      },
    }));

    const fakeEvery = Fake.stream(feed);
    const fakeLatest = Fake.stream(latestFeed);
    const ref = actorRef(M, "a");

    const baseSetup = runtimeSetup({
      app: app({ id: "bookmark-persist", machines: { m: M } }),
      services: layerIndexedDb(),
      scope: "bookmark-persist",
      persistence: { captureMs: 0 },
    });

    const run1 = await Story.app(baseSetup, {
      id: "streams/bookmark-keys-and-latest-heard",
      fixtures: [fakeEvery.layer(), fakeLatest.layer()],
      runRules,
    })
      .ensure(ref)
      .world(fakeEvery.live({ streamId: "shared-key" }, { proof: "ok" }))
      .world(fakeLatest.live({ slot: "s1" }, { proof: "ok" }))
      .world(fakeEvery.emit({ streamId: "shared-key" }, { seq: 10, value: "ten" }))
      .world(fakeLatest.emit({ slot: "s1" }, { v: "stable" }))
      .checkpoint("before-reload")
      .reload()
      .world(fakeLatest.live({ slot: "s1" }, { proof: "ok" }))
      .world(fakeLatest.emit({ slot: "s1" }, { v: "stable" }))
      .checkpoint("unchanged-suppressed")
      .world(fakeLatest.emit({ slot: "s1" }, { v: "changed" }))
      .checkpoint("changed-delivered")
      .run();

    expect(run1.checkpoints["unchanged-suppressed"].read(ref)?.memory.latestSeen).toBe(1);
    expect(run1.checkpoints["changed-delivered"].read(ref)?.memory.latestSeen).toBe(2);
    expect(run1.checkpoints["changed-delivered"].read(ref)?.memory.latestValue).toBe("changed");

    const storedText = run1.checkpoints["before-reload"].records.stored.get(
      actorStorageKey(Def.id, "a"),
    );

    expect(storedText).toBeDefined();
    const parsed = decodeEnvelope(storedText!);

    expect(parsed.format).toBe(9);

    const canonicalSharedKey = '{"streamId":"shared-key"}';
    const bookmarks = parsed.body["bookmarks"];

    expect(Predicate.isObject(bookmarks)).toBe(true);

    const bookmarksRecord: Record<string, unknown> = Predicate.isObject(bookmarks)
      ? { ...bookmarks }
      : {};

    const opABookmarks = Predicate.isObject(bookmarksRecord["opA"])
      ? { ...bookmarksRecord["opA"] }
      : {};

    const opBBookmarks = Predicate.isObject(bookmarksRecord["opB"])
      ? { ...bookmarksRecord["opB"] }
      : {};

    expect(opABookmarks[canonicalSharedKey]).toBeDefined();
    expect(opBBookmarks[canonicalSharedKey]).toBeDefined();

    opABookmarks[canonicalSharedKey] = { at: "CORRUPT_STRING", filled: true };
    bookmarksRecord["opA"] = opABookmarks;

    const corruptedBody = { ...parsed.body, bookmarks: bookmarksRecord };

    const corruptedPayload = Result.getOrThrow(
      encodeCanonical(
        parsed.shape === undefined
          ? { format: 9, body: corruptedBody }
          : { format: 9, shape: parsed.shape, body: corruptedBody },
      ),
    );

    const run2 = await Story.app(baseSetup, {
      id: "streams/corrupt-and-unencodable-bookmarks",
      fixtures: [fakeEvery.layer(), fakeLatest.layer()],
      runRules,
    })
      .world(Fake.storage.put(actorStorageKey(Def.id, "a"), corruptedPayload))
      .reload({ reattach: false })
      .ensure(ref)
      .world(fakeEvery.live({ streamId: "shared-key" }, { proof: "ok" }))
      .checkpoint("after-corrupt-boot")
      .send(ref, Def.E.SetSeq({ at: Number.NaN }))
      .checkpoint("after-unencodable-nan")
      .reload()
      .run();

    expect(
      run2.evidence.some((e) => Evidence.$is("Reported")(e) && e.code === "CorruptBookmark"),
    ).toBe(true);
    expect(run2.checkpoints["after-corrupt-boot"].read(ref)?.memory.gapsA).toContain("Reset");
    expect(run2.checkpoints["after-corrupt-boot"].read(ref)?.memory.gapsB).toEqual([]);
    expect(
      run2.evidence.some((e) => Evidence.$is("Reported")(e) && e.code === "UnencodableValue"),
    ).toBe(true);

    const afterNanStored = run2.checkpoints["after-unencodable-nan"].records.stored.get(
      actorStorageKey(Def.id, "a"),
    );

    expect(afterNanStored).toBeDefined();
    const afterNanEnv = decodeEnvelope(afterNanStored!);

    expect(afterNanEnv.body["memory"]).toEqual(
      expect.objectContaining({ untouchedNote: "keep-me" }),
    );

    const rawAfterNanBookmarks = afterNanEnv.body["bookmarks"];
    const afterNanBookmarks = recordOf(rawAfterNanBookmarks);
    const opAAfter = recordOf(afterNanBookmarks["opA"]);
    const opBAfter = recordOf(afterNanBookmarks["opB"]);
    const entryA = recordOf(opAAfter[canonicalSharedKey]);

    expect(Predicate.isObject(rawAfterNanBookmarks)).toBe(true);
    expect(opBAfter[canonicalSharedKey]).toBeDefined();
    expect(entryA["at"]).toBeUndefined();

    expect(run2.end.read(ref)?.memory.untouchedNote).toBe("keep-me");
    expect(Feed).toBeDefined();
    expect(Store).toBeDefined();
  });

  it("Streams R11, I7: format 7 stored records without bookmarks load cleanly on FORMAT = 8 boot and upgrade on persist", async () => {
    const { stream } = await import("../../src/index.ts");

    const feed = stream({
      id: "Persist/LegacyFormatFeed",
      input: { id: Schema.String },
      output: Item,
      key: ["id"],
      services: [],
      delivers: "latest",
      subscribe: () => {
        throw new Error("Story uses Fake.stream");
      },
    });

    const Def = definition({
      id: "Persist/LegacyCompat",
      persist: true,
      states: ["READY"],
      events: {},
      internalEvents: { Got: { v: Schema.String } },
      memory: { label: Flow.initial(Schema.String, "initial") },
      operations: ({ E }) => ({
        feed: feed.outcomes({
          value: E.Got.from((i) => ({ v: i.value })),
          failure: {
            Closed: Flow.ignore,
            Silent: Flow.ignore,
            Flapping: Flow.ignore,
            Defect: Flow.ignore,
            Interrupted: Flow.ignore,
          },
        }),
      }),
    });

    const M = machine(Def, ({ S, O }) => ({
      default: S.READY,
      states: { READY: { activities: [O.feed.subscribe(() => ({ id: "k1" }))] } },
      on: { Got: { updateMemory: ({ event }) => ({ label: event.v }) } },
    }));

    const ref = actorRef(M, "legacy");
    const fake = Fake.stream(feed);

    const legacyRecord = Result.getOrThrow(
      encodeCanonical({
        format: 7,
        body: {
          state: "READY",
          memory: { label: "from-v7" },
          schedules: {},
          slots: {},
          graph: {},
          instances: {},
        },
      }),
    );

    const run = await Story.app(
      runtimeSetup({
        app: app({ id: "legacy-format", machines: { m: M } }),
        services: layerIndexedDb(),
        scope: "legacy-format",
        persistence: { captureMs: 0 },
      }),
      { id: "streams/format-7-compat", fixtures: [fake.layer()], runRules },
    )
      .world(Fake.storage.put(actorStorageKey(Def.id, "legacy"), legacyRecord))
      .ensure(ref)
      .world(fake.live({ id: "k1" }, { proof: "ok" }))
      .world(fake.emit({ id: "k1" }, { seq: 1, value: "upgraded" }))
      .checkpoint("after")
      .run();

    expect(run.checkpoints["after"].read(ref)?.memory.label).toBe("upgraded");
    expect(run.end.read(ref)?.memory.label).toBe("upgraded");
    const endRaw = run.end.records.stored.get(actorStorageKey(Def.id, "legacy"));

    expect(endRaw).toBeDefined();
    expect(decodeEnvelope(endRaw!).format).toBe(9);
  });
});

describe("Streams R13, R16, I11: isWriteRow exclusion and Entity Store StoreListen gap/batch seam", () => {
  it("Streams R13, I11: stream rows are excluded from write handles and unsettled writes while sharing the same key", async () => {
    const { stream } = await import("../../src/index.ts");

    const opStream = stream({
      id: "Rows/StreamOp",
      input: { id: Schema.String },
      output: Item,
      key: ["id"],
      services: [],
      delivers: "latest",
      subscribe: () => {
        throw new Error("Story uses Fake.stream");
      },
    });

    const opWrite = transaction({
      id: "Rows/WriteOp",
      input: { id: Schema.String },
      key: ["id"],
      concurrency: "reject",
      services: [],
      commit: () => Effect.never,
    });

    const Def = definition({
      id: "Rows/MixedHost",
      states: ["READY"],
      events: { FireWrite: {} },
      internalEvents: { StreamVal: {}, WriteOk: {}, WriteUnsure: Flow.uncertain({}) },
      memory: {},
      operations: ({ E }) => ({
        opStream: opStream.outcomes({
          value: E.StreamVal,
          failure: {
            Closed: Flow.ignore,
            Silent: Flow.ignore,
            Flapping: Flow.ignore,
            Defect: Flow.ignore,
            Interrupted: Flow.ignore,
          },
        }),
        opWrite: opWrite.outcomes({
          success: E.WriteOk,
          failure: {},
          unknown: E.WriteUnsure,
        }),
      }),
    });

    const M = machine(Def, ({ S, O }) => ({
      default: S.READY,
      states: { READY: { activities: [O.opStream.subscribe(() => ({ id: "shared" }))] } },
      on: {
        FireWrite: { actions: [O.opWrite.commit(() => ({ id: "shared" }))] },
        StreamVal: {},
        WriteOk: {},
        WriteUnsure: {},
      },
    }));

    const fake = Fake.stream(opStream);
    const ref = actorRef(M, "mix");

    const run = await Story.app(
      runtimeSetup({ app: app({ id: "is-write-row", machines: { m: M } }) }),
      {
        id: "streams/is-write-row-exclusion",
        fixtures: [fake.layer()],
        runRules,
      },
    )
      .ensure(ref)
      .world(fake.live({ id: "shared" }, { proof: "ok" }))
      .checkpoint("stream-only")
      .send(ref, Def.E.FireWrite())
      .run();

    const streamOnlySnap = run.checkpoints["stream-only"].read(ref)!;

    expect(Option.isSome(Def.O.opStream.get(streamOnlySnap.operations, { id: "shared" }))).toBe(
      true,
    );
    expect(Def.O.opWrite.get(streamOnlySnap.operations, { id: "shared" })).toEqual(Option.none());
    expect(run.checkpoints["stream-only"].unsettled).toEqual([]);
    expect(Option.isSome(Def.O.opWrite.get(run.end.read(ref)!.operations, { id: "shared" }))).toBe(
      true,
    );
  });

  it("Streams R16, I11: StoreListen uses StreamTarget.StoreListen, persists NO bookmark, delivers tagged Entity.delta/row frames to onBatch, drops missing-version deltas with Evidence.InvalidUpdate, and calls onGap on Unproven and release", async () => {
    const { stream } = await import("../../src/index.ts");
    const Internals = await import("../../src/host/internals.ts");

    const EntityDelta = Schema.TaggedStruct("Entity.delta", {
      entityId: Schema.String,
      version: Schema.optionalKey(Schema.Number),
      name: Schema.String,
    });

    const EntityRow = Schema.TaggedStruct("Entity.row", {
      entityId: Schema.String,
      version: Schema.Number,
      name: Schema.String,
    });

    const EntityDelete = Schema.TaggedStruct("Entity.delete", {
      entityId: Schema.String,
      version: Schema.optionalKey(Schema.Number),
    });

    const StoreListenFrame = Schema.Union([EntityDelta, EntityRow, EntityDelete]);

    type Frame = typeof StoreListenFrame.Type;

    const queueReady = Deferred.makeUnsafe<Queue.Queue<Frame | Feed.Signal, Cause.Done>>();

    const deltaStream = stream({
      id: "Entity/Deltas",
      input: { scope: Schema.String },
      output: StoreListenFrame,
      key: ["scope"],
      services: [],
      delivers: "every",
      subscribe: () =>
        Feed.callback<Frame | Feed.Signal>((q) => {
          Deferred.doneUnsafe(queueReady, Exit.succeed(q));

          return Effect.void;
        }),
    });

    const DummyDef = definition({
      id: "Entity/StoreHost",
      persist: true,
      states: ["READY"],
      events: {},
    });

    const DummyMachine = machine(DummyDef, ({ S }) => ({
      default: S.READY,
      states: { READY: {} },
    }));

    const storeKeys = new Map<string, string>();

    const storeLayer = Layer.succeed(
      Store,
      Store.of({
        load: Effect.succeed(storeKeys),
        write: (batch) =>
          Effect.sync(() => {
            for (const { key, value } of batch) {
              if (Option.isSome(value)) storeKeys.set(key, value.value);
              else storeKeys.delete(key);
            }
          }),
        clear: Effect.sync(() => {
          storeKeys.clear();
        }),
      }),
    );

    const runtime = runtimeSetup({
      app: app({ id: "store-listen-host", machines: { d: DummyMachine } }),
      services: Layer.merge(layerIndexedDb(), storeLayer),
      scope: "store-listen-host",
      persistence: { captureMs: 0 },
    }).construct();

    const evidenceSeen: Array<unknown> = [];
    const inspector = attachInspector(runtime, (ev) => void evidenceSeen.push(ev));

    try {
      await Effect.runPromise(runtime.ready());

      const deliveredBatches: Array<ReadonlyArray<Frame>> = [];
      const gaps: Array<string> = [];
      const firstBatchArrived = Deferred.makeUnsafe<void>();
      const secondBatchArrived = Deferred.makeUnsafe<void>();

      const target = Internals.StreamTarget.StoreListen({
        listenerId: "entity-listener-1",
        scopeKey: "main",
      });

      const handle = Internals.openStoreListen(runtime, {
        target,
        stream: deltaStream,
        input: { scope: "main" },
        onBatch: (batch) => {
          deliveredBatches.push(Schema.decodeUnknownSync(Schema.Array(StoreListenFrame))(batch));
          const count = deliveredBatches.flat().length;

          if (count >= 2) Deferred.doneUnsafe(firstBatchArrived, Exit.void);

          if (count >= 3) Deferred.doneUnsafe(secondBatchArrived, Exit.void);
        },
        onGap: (reason: string) => {
          gaps.push(reason);
        },
      });

      const activeQueue = await Effect.runPromise(Deferred.await(queueReady));

      Queue.offerUnsafe(activeQueue, Feed.live({ proof: "ok" }));
      Queue.offerUnsafe(activeQueue, EntityDelta.make({ entityId: "e1", version: 1, name: "Ada" }));
      Queue.offerUnsafe(activeQueue, EntityDelta.make({ entityId: "e2", name: "MissingVersion" }));
      Queue.offerUnsafe(activeQueue, EntityRow.make({ entityId: "e3", version: 2, name: "Grace" }));

      await Effect.runPromise(Deferred.await(firstBatchArrived));

      Queue.offerUnsafe(activeQueue, EntityDelete.make({ entityId: "e1", version: 2 }));
      await Effect.runPromise(Deferred.await(secondBatchArrived));

      Queue.offerUnsafe(activeQueue, Feed.live({}));
      await Effect.runPromise(Effect.yieldNow);

      expect(deliveredBatches.length).toBeGreaterThanOrEqual(2);
      expect(deliveredBatches.flat().map((d) => [d._tag, d.entityId])).toEqual([
        ["Entity.delta", "e1"],
        ["Entity.row", "e3"],
        ["Entity.delete", "e1"],
      ]);
      expect(evidenceSeen.some((ev) => Predicate.isTagged(ev, "InvalidUpdate"))).toBe(true);
      expect(gaps).toContain("Unproven");
      expect([...storeKeys.keys()]).toEqual([]);

      await Effect.runPromise(handle.stop());
      expect(gaps.length).toBeGreaterThanOrEqual(2);
    } finally {
      inspector.dispose();
      await Effect.runPromise(runtime.dispose());
    }
  });
});

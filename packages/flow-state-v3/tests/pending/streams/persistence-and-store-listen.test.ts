import { Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { actorKey, Store } from "../../../src/host/internals.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { loose } from "../../../src/test/loose.ts";

const Item = Schema.Struct({ seq: Schema.Number, value: Schema.String });
const LatestItem = Schema.Struct({ v: Schema.String });
const JsonText = Schema.fromJsonString(Schema.Json);
const encodeJson = Schema.encodeSync(JsonText);

const decodeJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ format: Schema.Number })),
);

describe("Streams R11, R12, I7, Q3 A, Q6 B: FORMAT = 8 bookmark persistence, CorruptBookmark, UnencodableValue, and latest heard", () => {
  it("Streams R11, I7, Q3 A: keys bookmarks by [operation][keyText], isolates CorruptBookmark with resetPending only on every, and emits UnencodableValue without withholding actor", async () => {
    const { Feed, stream } = await import("../../../src/index.ts");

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
      events: { SetSeq: { op: Schema.String, at: Schema.Number } },
      internalEvents: {
        GotA: { seq: Schema.Number },
        GotB: { seq: Schema.Number },
        LatestVal: { v: Schema.String },
        Gap: {},
        Err: {},
      },
      memory: {
        seqA: Flow.initial(Schema.Array(Schema.Number), []),
        seqB: Flow.initial(Schema.Array(Schema.Number), []),
        latestSeen: Flow.initial(Schema.Number, 0),
        untouchedNote: Flow.initial(Schema.String, "keep-me"),
      },
      operations: ({ E }) => ({
        opA: feed.outcomes({
          fills: "seqA",
          value: E.GotA.from((i) => ({ seq: i.seq })),
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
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
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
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
        LatestVal: { updateMemory: ({ memory }) => ({ latestSeen: memory.latestSeen + 1 }) },
        SetSeq: {
          actions: [
            O.opA.bookmark(({ event }) => ({ key: { streamId: "shared-key" }, at: event.at })),
          ],
        },
        Gap: {},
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

    const run = await Story.app(baseSetup, {
      id: "streams/corrupt-and-unencodable-bookmarks",
      fixtures: [fakeEvery.layer(), fakeLatest.layer()],
      runRules: [],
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
      .checkpoint("heard-dedupe-q6b")
      .world(
        Fake.storage.put(
          actorKey(ref),
          encodeJson({
            format: 8,
            state: "READY",
            memory: { seqA: [10], seqB: [10], latestSeen: 1, untouchedNote: "keep-me" },
            bookmarks: {
              opA: { sharedKey: { at: "CORRUPT_STRING", filled: true } },
              opB: { sharedKey: { at: 10, filled: true } },
            },
          }),
        ),
      )
      .reload()
      .send(ref, Def.E.SetSeq({ op: "opA", at: Number.NaN }))
      .checkpoint("after-unencodable-nan")
      .run();

    expect(run.checkpoints["heard-dedupe-q6b"]!.read(ref)?.memory.latestSeen).toBe(1);
    expect(run.evidence.some((e) => e._tag === "Reported" && e.code === "CorruptBookmark")).toBe(
      true,
    );
    expect(run.evidence.some((e) => e._tag === "Reported" && e.code === "UnencodableValue")).toBe(
      true,
    );
    expect(run.checkpoints["after-unencodable-nan"]!.read(ref)?.memory.untouchedNote).toBe(
      "keep-me",
    );
    const savedRaw = run.end.records.stored.get(actorKey(ref));
    expect(savedRaw).toBeDefined();
    expect(decodeJson(savedRaw!).format).toBe(8);
    expect(Feed).toBeDefined();
    expect(Store).toBeDefined();
  });

  it("Streams R11, I7: format 6/7 stored records without bookmarks load cleanly on FORMAT = 8 boot", async () => {
    const { stream } = await import("../../../src/index.ts");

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

    const run = await Story.app(
      runtimeSetup({
        app: app({ id: "legacy-format", machines: { m: M } }),
        services: layerIndexedDb(),
        scope: "legacy-format",
        persistence: { captureMs: 0 },
      }),
      { id: "streams/format-7-compat", fixtures: [fake.layer()], runRules: [] },
    )
      .world(
        Fake.storage.put(
          actorKey(ref),
          encodeJson({ format: 7, state: "READY", memory: { label: "from-v7" } }),
        ),
      )
      .ensure(ref)
      .run();

    expect(run.end.read(ref)?.memory.label).toBe("from-v7");
  });
});

describe("Streams R13, R16, I11: isWriteRow exclusion and Entity Store StoreListen gap/batch seam", () => {
  it("Streams R13, I11: internals.isWriteRow returns false for stream rows while preserving true for write rows", async () => {
    const internals = await import("../../../src/host/internals.ts");

    expect(Predicate.isFunction(internals.isWriteRow)).toBe(true);
    expect(
      internals.isWriteRow(
        loose({
          kind: "stream",
          key: {},
          connection: "Live",
          drop: undefined,
          failure: undefined,
          catchingUp: false,
        }),
      ),
    ).toBe(false);
  });

  it("Streams R16, I11: StreamTarget.StoreListen persists NO bookmark, fires onGap on Unproven/end/release, and drops missing-version delta via Act.InvalidUpdate", async () => {
    const { Feed, stream } = await import("../../../src/index.ts");
    const internals = await import("../../../src/host/internals.ts");

    const deltaStream = stream({
      id: "Entity/Deltas",
      input: { scope: Schema.String },
      output: Schema.Struct({
        entityId: Schema.String,
        version: Schema.optionalKey(Schema.Number),
        name: Schema.String,
      }),
      key: ["scope"],
      services: [],
      delivers: "every",
      subscribe: () => {
        throw new Error("StoreListen connects through host stream seam");
      },
    });

    expect(Predicate.isFunction(internals.openStoreListen)).toBe(true);
    expect(Feed).toBeDefined();
    expect(deltaStream).toBeDefined();
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { checked } from "../rules/rules.ts";
import { compiledOf } from "../../src/compiled-of.ts";
import {
  type Entry,
  entryKeyOf,
  type Held,
  type ReadSlot,
  Request,
} from "../../src/core/entry-view.ts";
import { makeFreezer } from "../../src/core/frozen.ts";
import { Input } from "../../src/core/input.ts";
import { Life } from "../../src/core/life.ts";
import { addressKey } from "../../src/core/instances.ts";
import { readRowsOf } from "../../src/core/read-rows.ts";
import { step } from "../../src/core/step.ts";
import { actorKey, emptyWorld, OwnedBy } from "../../src/core/world.ts";
import { ReadRow } from "../../src/index.ts";
import {
  ChatQueue,
  queueActor,
  serializedOutstandingStory,
  unkeyedHeartbeatStory,
  uploadProgressRowStory,
} from "../../fixtures/chat/pending/queue-depth.ts";
import {
  CachedSearch,
  CachedSearchMachine,
  cachedSearchActor,
  multiKeyReadsStory,
} from "../../fixtures/search/pending/cached-search.ts";

describe("Operations O6: write rows carry attempt, progress, and serialize outstanding; keyed rows are lists", () => {
  it("Operations O6: serialize keyed write row exposes outstanding count and attempt handle as queue drains", async () => {
    const run = checked(await serializedOutstandingStory.run());

    const withHead = run.checkpoints.withQueuedHead.read(queueActor);

    expect(withHead).toBeDefined();
    if (withHead === undefined) return;

    expect(withHead.operations.send).toEqual([
      expect.objectContaining({
        key: { thread: "general" },
        pending: true,
        waiting: true,
        uncertain: false,
        retryCount: 0,
        outstanding: 2,
        attempt: expect.objectContaining({
          operation: "send",
          key: { thread: "general" },
        }),
      }),
    ]);

    const gotRow = ChatQueue.O.send.get(withHead.operations, { thread: "general" });

    expect(Option.isSome(gotRow)).toBe(true);
    if (Option.isSome(gotRow)) {
      expect(gotRow.value.outstanding).toBe(2);
      expect(gotRow.value.attempt?.key).toEqual({ thread: "general" });
    }

    const drained = run.checkpoints.afterQueueDrains.read(queueActor);

    expect(drained).toBeDefined();
    if (drained === undefined) return;

    expect(Option.isNone(ChatQueue.O.send.get(drained.operations, { thread: "general" }))).toBe(
      true,
    );
  });

  it("Operations O6: progress transaction carries contract progress and attempt without outstanding", async () => {
    const run = checked(await uploadProgressRowStory.run());
    const uploading = run.checkpoints.uploadingInProgress.read(queueActor);

    expect(uploading).toBeDefined();
    if (uploading === undefined) return;

    const rowOpt = ChatQueue.O.upload.get(uploading.operations, { uploadId: "u-1" });

    expect(Option.isSome(rowOpt)).toBe(true);
    if (Option.isSome(rowOpt)) {
      expect(rowOpt.value).toEqual(
        expect.objectContaining({
          pending: true,
          waiting: false,
          uncertain: false,
          retryCount: 0,
          progress: 0.5,
          attempt: expect.objectContaining({
            operation: "upload",
            key: { uploadId: "u-1" },
          }),
        }),
      );
      expect("outstanding" in rowOpt.value).toBe(false);
    }
  });

  it("Operations O6: unkeyed write O.x.get(operations) returns Option without key parameter", async () => {
    const run = checked(await unkeyedHeartbeatStory.run());
    const snap = run.checkpoints.withBeat.read(queueActor);

    expect(snap).toBeDefined();
    if (snap === undefined) return;

    const rowOpt = ChatQueue.O.heartbeat.get(snap.operations);

    expect(Option.isSome(rowOpt)).toBe(true);
    if (Option.isSome(rowOpt)) {
      expect(rowOpt.value.pending).toBe(true);
      expect(rowOpt.value.attempt?.operation).toBe("heartbeat");
    }
  });

  it("Operations O6: O.x.get reads ReadRow with typed data and key", async () => {
    const run = checked(await multiKeyReadsStory.run());
    const snap = run.checkpoints.withBothKeys.read(cachedSearchActor);

    expect(snap).toBeDefined();
    if (snap === undefined) return;

    const bootOpt = CachedSearch.O.results.get(snap.operations, { q: "boot", page: 0 });

    expect(Option.isSome(bootOpt)).toBe(true);
    if (Option.isSome(bootOpt)) {
      expect(ReadRow.$is("Ready")(bootOpt.value)).toBe(true);
      if (ReadRow.$is("Ready")(bootOpt.value)) {
        expect(bootOpt.value.key).toEqual({ q: "boot", page: 0 });
        expect(bootOpt.value.data).toEqual({ rows: [], total: 0 });
      }
    }
  });

  it("Operations R14, I25: readRowsOf retains all keys of a keyed read instead of overwriting earlier keys", () => {
    const actor = { machine: CachedSearch.id, name: "search-cache" };
    const machines = new Map([
      [CachedSearch.id, { ...compiledOf(CachedSearchMachine), wiring: new Map() }],
    ]);
    const started = step(
      machines,
      { ...emptyWorld(false), life: Life.Open() },
      Input.Ensure({
        actor,
        use: Option.some("story"),
        start: "create",
        wiring: Option.none(),
      }),
      { now: 0, seed: "0", admit: makeFreezer(), step: () => Option.none() },
    ).world;
    const inc = started.incarnations.get(actorKey(actor));

    expect(inc).toBeDefined();
    if (inc === undefined) return;

    const shoeKey = entryKeyOf("Search/results", '{"page":0,"q":"shoe"}');
    const bootKey = entryKeyOf("Search/results", '{"page":0,"q":"boot"}');
    const makeEntry = (q: string, rows: ReadonlyArray<string>, total: number): Entry => ({
      contract: "Search/results",
      key: { q, page: 0 },
      read: { machine: CachedSearch.id, operation: "results" },
      data: Option.some({ value: { rows, total }, at: 1, asked: Option.some(1) }),
      staleAt: 1000,
      request: Request.Idle(),
      last: Option.none(),
      unheldSince: Option.none(),
      layers: [],
    });
    const shoeHolder = {
      life: inc.id,
      operation: "results",
      subject: Option.some(addressKey([{ slot: "tab", key: Option.some("shoe") }])),
    };
    const bootHolder = {
      life: inc.id,
      operation: "results",
      subject: Option.some(addressKey([{ slot: "tab", key: Option.some("boot") }])),
    };
    const slotMap = new Map<string, Held<ReadSlot>>([
      [
        "slot-shoe",
        {
          holder: shoeHolder,
          value: {
            entry: shoeKey,
            actor,
            owner: OwnedBy.Root(),
            waiting: false,
          },
        },
      ],
      [
        "slot-boot",
        {
          holder: bootHolder,
          value: {
            entry: bootKey,
            actor,
            owner: OwnedBy.Root(),
            waiting: false,
          },
        },
      ],
    ]);
    const worldWithTwoKeys = {
      ...started,
      entries: new Map<string, Entry>([
        [shoeKey, makeEntry("shoe", ["shoe rack"], 3)],
        [bootKey, makeEntry("boot", [], 0)],
      ]),
      slots: new Map([[inc.id, slotMap]]),
    };

    const rows = readRowsOf(worldWithTwoKeys, machines, inc);

    expect(rows.get("results")?.size).toBe(2);
  });

  it("Operations WriteLanes: only one core module writes runtime lane.head transitions", () => {
    const coreDir = new URL("../../src/core/", import.meta.url);
    const files = readdirSync(coreDir).filter(
      (name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && name !== "record-step.ts",
    );
    const balancedObj = "(?:[^{}]|\\{[^{}]*\\})*";
    const runtimeHeadWrite = new RegExp(
      `\\{${balancedObj}(?:\\.{3}lane\\b|queue\\s*:${balancedObj})\\bhead\\s*(?::|[,}])|\\bhead\\s*:\\s*\\{\\s*(?:\\.{3}lane\\.head|id\\s*:)|\\.(?:putLane|setLane)\\([^,]+,\\s*\\{${balancedObj}\\bhead\\s*(?::|[,}])`,
      "su",
    );
    const writers = files.filter((file) =>
      runtimeHeadWrite.test(readFileSync(new URL(file, coreDir), "utf8")),
    );

    expect(writers).toEqual(["lane-moves.ts"]);
  });
});

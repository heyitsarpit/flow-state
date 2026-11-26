import { readdirSync, readFileSync } from "node:fs";
import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { checked } from "../rules/rules.ts";
import {
  ChatQueue,
  queueActor,
  serializedOutstandingStory,
  unkeyedHeartbeatStory,
  uploadProgressRowStory,
} from "../../fixtures/chat/pending/queue-depth.ts";
import { ReadRow } from "../../src/index.ts";
import {
  CachedSearch,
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

    const getHeartbeat = ChatQueue.O.heartbeat.get as unknown as (
      ops: typeof snap.operations,
    ) => Option.Option<{
      readonly pending: boolean;
      readonly attempt?: { readonly operation: string };
    }>;

    const rowOpt = getHeartbeat(snap.operations);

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

    const alphaOpt = CachedSearch.O.results.get(snap.operations, { q: "shoe", page: 0 });

    expect(Option.isSome(alphaOpt)).toBe(true);
    if (Option.isSome(alphaOpt)) {
      expect(ReadRow.$is("Ready")(alphaOpt.value)).toBe(true);
      if (ReadRow.$is("Ready")(alphaOpt.value)) {
        expect(alphaOpt.value.key).toEqual({ q: "shoe", page: 0 });
        expect(alphaOpt.value.data).toEqual({
          rows: ["shoe rack", "shoes, running"],
          total: 3,
        });
      }
    }
  });

  it("Operations R14, I25: readRowsOf retains all keys of a keyed read instead of overwriting earlier keys", async () => {
    const run = checked(await multiKeyReadsStory.run());
    const snap = run.checkpoints.withBothKeys.read(cachedSearchActor);

    expect(snap).toBeDefined();
    if (snap === undefined) return;

    const rawOps = snap.operations as unknown;
    const count =
      rawOps instanceof Map
        ? ((rawOps as ReadonlyMap<string, ReadonlyMap<string, unknown>>).get("results")?.size ?? 0)
        : (snap.operations.results as ReadonlyArray<unknown>).length;

    expect(count).toBe(2);
  });

  it("Operations WriteLanes: only one core module writes lane.head transitions", () => {
    const coreDir = new URL("../../src/core/", import.meta.url);
    const files = readdirSync(coreDir).filter(
      (name) => name.endsWith(".ts") && !name.endsWith(".test.ts"),
    );
    const writers = files.filter((file) => {
      const content = readFileSync(new URL(file, coreDir), "utf8");

      return (
        /head\s*:/u.test(content) &&
        (/\{[^}]*\.{3}lane[^}]*head\s*:/su.test(content) || /\.head\s*=/u.test(content))
      );
    });

    expect(writers.length).toBe(1);
  });
});

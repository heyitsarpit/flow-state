import { Evidence } from "../../src/host/internals.ts";
import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { isDeleted } from "./views.ts";

// Stream-fed records (EntityStore R10, I13, T9; `ListenTable`; Streams R16). Expected results are
// those rows: a listen entry needs `delivers: "every"`; a delta without its version is dropped alone
// with VersionRequiredOnDelta; a mapper throw drops the batch; a row's omitted field is absent; a
// frame applies in the step it lands, positioned there; a failure is an End gap and a close a Release
// gap; an unversioned frame differing from an unechoed write is doubted until a read or an echo.

describe("listen frames (EntityStore R10, I13, ListenTable)", () => {
  it("EntityStore R10: listen over a stream that delivers only the latest value is refused (ListenRequiresEvery)", async () => {
    const { listen, domain, stream } = await import("../../src/index.ts");
    const { Schema, Stream } = await import("effect");

    const latest = stream({
      id: "Ledger/latest",
      input: {},
      output: Schema.Struct({ id: Schema.String, balance: Schema.Number, version: Schema.Number }),
      key: [],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.empty,
    });

    expect(() =>
      domain("Latest", {
        // @ts-expect-error EntityStore R10: ListenRequiresEvery, also refused at runtime
        feed: listen(latest),
      }),
    ).toThrow(/ListenRequiresEvery/u);
  });

  it("EntityStore R10, I13: a delta whose version is missing is dropped alone with VersionRequiredOnDelta and an InvalidUpdate that names the store; the next frame applies", async () => {
    const { ledgerStory, teller, Teller, Account, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/delta-missing-version")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(fakeFeed.emit({ branch: "north" }, { kind: "account", seq: 2, id: "a", balance: 999 }))
      .checkpoint("dropped")
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 3, id: "a", balance: 120, version: 3 },
        ),
      )
      .checkpoint("applied")
      .run();

    expect(run.checkpoints.dropped.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 100 }),
    );
    expect(run.evidence.filter((e) => Evidence.$is("VersionRequiredOnDelta")(e))).toHaveLength(1);
    const { Option } = await import("effect");

    expect(run.evidence.filter((e) => Evidence.$is("InvalidUpdate")(e))).toEqual([
      expect.objectContaining({ store: Option.some("Ledger:feed") }),
    ]);
    expect(run.checkpoints.applied.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 120, version: 3 }),
    );
  });

  it("ListenTable (absent record, row): a whole row for a record the store does not hold installs it unheld, so an older lookup cannot install an older value; an omitted optional field is absent", async () => {
    const { ledgerStory, teller, Teller, Tag, fakeFeed, LedgerServer } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/row-absent")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(LedgerServer.tag.hold())
      .send(teller("t1"), Teller.E.LookTag({ id: "t" }))
      .world(fakeFeed.emit({ branch: "north" }, { kind: "tag", seq: 2, id: "t", label: "gold" }))
      .world(LedgerServer.tag.release())
      .checkpoint("after")
      .run();

    expect(run.checkpoints.after.entity(Tag, { id: "t" })).toEqual(
      expect.objectContaining({ label: "gold", note: undefined, missing: new Set() }),
    );
  });

  it("ListenTable (in the landing step, the Spec's case): an unversioned frame landing before a read was asked loses to that read, never applied after it", async () => {
    const { ledgerStory, teller, Teller, Tag, fakeFeed, LedgerServer } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/frame-positioned")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(LedgerServer.setLabel({ id: "t", label: "C" }))
      .world(fakeFeed.emit({ branch: "north" }, { kind: "tag", seq: 2, id: "t", label: "B" }))
      .send(teller("t1"), Teller.E.LookTag({ id: "t" }))
      .checkpoint("read-landed")
      .run();

    expect(run.checkpoints["read-landed"].entity(Tag, { id: "t" })).toEqual(
      expect.objectContaining({ label: "C" }),
    );
  });

  it("ListenTable (unversioned, unechoed): a frame differing from an unechoed write is doubted, not applied, and schedules one confirming read; an equal frame clears the doubt", async () => {
    const { ledgerStory, teller, Teller, Tag, fakeFeed, LedgerServer } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/unechoed-doubt")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .send(teller("t1"), Teller.E.LookTag({ id: "t" }))
      .world(LedgerServer.relabel.hold(), LedgerServer.tag.hold())
      .send(teller("t1"), Teller.E.Relabel({ tag: "t", label: "gold" }))
      .world(fakeFeed.emit({ branch: "north" }, { kind: "tag", seq: 2, id: "t", label: "silver" }))
      .checkpoint("doubted")
      .world(fakeFeed.emit({ branch: "north" }, { kind: "tag", seq: 3, id: "t", label: "gold" }))
      .checkpoint("echoed")
      .run();

    expect(run.checkpoints.doubted.entity(Tag, { id: "t" })).toEqual(
      expect.objectContaining({ label: "gold" }),
    );
    expect(run.checkpoints.doubted.read(LedgerServer.tag)).toHaveLength(2);
    expect(run.checkpoints.echoed.entity(Tag, { id: "t" })).toEqual(
      expect.objectContaining({ label: "gold", unconfirmed: new Set() }),
    );
  });

  it("ListenTable (unversioned, unechoed, released): a released unknown relabel drops its count; the entry clears once the given-up mark's read lands", async () => {
    const { ledgerStory, teller, Teller, Tag, fakeFeed, LedgerServer } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/unechoed-released")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .send(teller("t1"), Teller.E.LookTag({ id: "t" }))
      .world(LedgerServer.relabel.drop())
      .send(teller("t1"), Teller.E.Relabel({ tag: "t", label: "gold" }))
      .checkpoint("released")
      .world(fakeFeed.emit({ branch: "north" }, { kind: "tag", seq: 4, id: "t", label: "bronze" }))
      .checkpoint("later-frame")
      .run();

    expect(run.checkpoints["later-frame"].entity(Tag, { id: "t" })).toEqual(
      expect.objectContaining({ label: "bronze" }),
    );
  });

  it("ListenTable (absent, delete): a versioned delete frame for a record the store does not hold leaves a tombstone at its version", async () => {
    const { ledgerStory, teller, Teller, Account, fakeFeed, LedgerServer } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/delete-absent")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "south", min: 0 }))
      .world(fakeFeed.live({ branch: "south" }, { proof: "ok" }))
      .world(LedgerServer.account.hold())
      .send(teller("t1"), Teller.E.Look({ id: "c" }))
      .world(fakeFeed.emit({ branch: "south" }, { kind: "closed", seq: 9, id: "c", version: 9 }))
      .world(LedgerServer.account.release())
      .checkpoint("after")
      .run();

    expect(isDeleted(run.checkpoints.after.entity(Account, { id: "c" }))).toBe(true);
  });

  it("ListenTable (gap): an Unproven gap marks covered non-key fields unconfirmed until a read asked after it lands; frames during the gap do not clear it", async () => {
    const { unconfirmedOf, ledgerStory, teller, Teller, Account, fakeFeed, LedgerServer } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/unproven-gap")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(fakeFeed.down({ branch: "north" }, "drop"))
      .advance("1 second")
      .world(LedgerServer.branch.hold())
      .world(fakeFeed.live({ branch: "north" }, { restartAt: 7 }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 8, id: "b", balance: 51, version: 8 },
        ),
      )
      .checkpoint("gap-open")
      .send(teller("t1"), Teller.E.Look({ id: "b" }))
      .checkpoint("read-after")
      .run();

    expect(
      unconfirmedOf(
        Option.fromUndefinedOr(run.checkpoints["gap-open"].entity(Account, { id: "b" })),
      ),
    ).toContain("balance");
    expect(run.checkpoints["read-after"].entity(Account, { id: "b" })).toEqual(
      expect.objectContaining({ unconfirmed: new Set() }),
    );
  });

  it("ListenTable (session failure is End, close is Release): a failed session marks nothing, refetches covered answers with subscribers and marks the rest stale", async () => {
    const { ledgerStory, teller, Teller, Account, fakeFeed, LedgerServer, Silent } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/failure-is-end")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .checkpoint("live")
      .world(fakeFeed.fail({ branch: "north" }, new Silent()))
      .checkpoint("failed")
      .run();

    expect(run.checkpoints.failed.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ unconfirmed: new Set() }),
    );
    expect(run.checkpoints.failed.read(LedgerServer.branch).length).toBe(
      run.checkpoints.live.read(LedgerServer.branch).length + 1,
    );
  });

  it("EntityStore R10, I13: a mapper that throws drops the whole batch with InvalidUpdate and a Defect, and the session goes on", async () => {
    const { ledgerStory, teller, Teller, Account, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/mapper-throws")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 2, id: "", balance: 1, version: 2 },
        ),
      )
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 3, id: "a", balance: 130, version: 3 },
        ),
      )
      .checkpoint("after")
      .run();

    expect(run.checkpoints.after.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 130 }),
    );
    expect(run.evidence.some((e) => Evidence.$is("InvalidUpdate")(e))).toBe(true);
    expect(run.evidence.some((e) => Evidence.$is("Issue")(e) && e.code === "Defect")).toBe(true);
  });

  it("EntityStore R10, Streams R16, wrong ending: a listen keeps no saved position, so a reload never resumes it from a stale one; its frames apply after the reload", async () => {
    const { ledgerStory, teller, Teller, Account, fakeFeed } = await import("./ledger.ts");
    const { Schema } = await import("effect");

    const run = await ledgerStory("ledger/listen-saves-no-position")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 7, id: "a", balance: 130, version: 7 },
        ),
      )
      .checkpoint("saved")
      .reload()
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 8, id: "a", balance: 140, version: 8 },
        ),
      )
      .checkpoint("after")
      .run();

    const saved = [...run.checkpoints.saved.records.stored]
      .filter(([key]) => key.startsWith("actor/") && key.includes("Ledger/Teller"))
      .map(([, text]) =>
        Schema.decodeUnknownSync(
          Schema.fromJsonString(
            Schema.Struct({ body: Schema.Record(Schema.String, Schema.Unknown) }),
          ),
        )(text),
      );

    expect(saved).toHaveLength(1);
    expect(saved[0]?.body["bookmarks"]).toBeUndefined();
    expect(run.checkpoints.saved.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 130, version: 7 }),
    );
    expect(run.checkpoints.after.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 140, version: 8 }),
    );
  });

  it("EntityStore R10, I13, ListenTable (batch): a transfer frame's two balances apply together as one batch", async () => {
    const { ledgerStory, teller, Teller, Account, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/transfer-batch-applies")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          {
            kind: "transfer",
            seq: 2,
            from: "a",
            fromBalance: 70,
            to: "b",
            toBalance: 80,
            cents: 30,
            version: 2,
          },
        ),
      )
      .checkpoint("after")
      .run();

    expect(run.checkpoints.after.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 70, version: 2 }),
    );
    expect(run.checkpoints.after.entity(Account, { id: "b" })).toEqual(
      expect.objectContaining({ balance: 80, version: 2 }),
    );
    expect(run.evidence.some((e) => Evidence.$is("InvalidUpdate")(e))).toBe(false);
  });

  it("EntityStore R10, I13, ListenTable (batch), wrong ending: a frame naming an entity the listen does not list refuses its whole batch, so neither balance beside it moves", async () => {
    const { ledgerStory, teller, Teller, Account, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/unlisted-entity-drops-batch")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          {
            kind: "transfer",
            seq: 2,
            from: "a",
            fromBalance: 70,
            to: "b",
            toBalance: 80,
            cents: 30,
            version: 2,
            memo: "rent",
          },
        ),
      )
      .checkpoint("refused")
      .run();

    expect(run.checkpoints.refused.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 100, version: 1 }),
    );
    expect(run.checkpoints.refused.entity(Account, { id: "b" })).toEqual(
      expect.objectContaining({ balance: 50, version: 1 }),
    );
    expect(run.evidence.filter((e) => Evidence.$is("InvalidUpdate")(e))).toHaveLength(1);
    expect(run.evidence.some((e) => Evidence.$is("Issue")(e) && e.code === "Defect")).toBe(true);
  });

  it("EntityStore R10, I13, ListenTable (batch), wrong ending: a frame the listen cannot carry refuses its whole batch, so the sender's balance in the same batch never moves", async () => {
    const { ledgerStory, teller, Teller, Account, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/refused-frame-drops-batch")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "transfer", seq: 2, from: "a", fromBalance: 70, to: "b", cents: 30, version: 2 },
        ),
      )
      .checkpoint("refused")
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 3, id: "a", balance: 130, version: 3 },
        ),
      )
      .checkpoint("next")
      .run();

    expect(run.checkpoints.refused.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 100, version: 1 }),
    );
    expect(run.checkpoints.refused.entity(Account, { id: "b" })).toEqual(
      expect.objectContaining({ balance: 50, version: 1 }),
    );
    expect(run.evidence.filter((e) => Evidence.$is("InvalidUpdate")(e))).toHaveLength(1);
    expect(run.evidence.some((e) => Evidence.$is("Issue")(e) && e.code === "Defect")).toBe(true);
    expect(run.checkpoints.next.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 130, version: 3 }),
    );
  });
});

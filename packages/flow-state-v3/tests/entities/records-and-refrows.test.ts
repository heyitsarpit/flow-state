import { Option, Predicate, Result, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { isDeleted, isTombstone, SavedHeld, SavedTombstone } from "./views.ts";
import { Evidence, encodeCanonical } from "../../src/host/internals.ts";
import { Fake, type Cut } from "../../src/host/testing/index.ts";

// Confirmed records, their saved form and the reference table (EntityStore R1, R3, R4, I1, I3-I5,
// `EntityRefRows`; Records R9, R15, R18, I8, I10, I16, I18, I19). Expected results are those rows:
// one confirmed record per (entity, key), fields only (never the key, never a prediction), a
// versioned tombstone that blocks a stale read until `entityGcTime`, and every saved field resolved
// by exactly one cell.

const Envelope = Schema.fromJsonString(
  Schema.Struct({ format: Schema.Number, body: Schema.Unknown }),
);

const decodeEnvelope = Schema.decodeUnknownSync(Envelope);

// A saved record is read only as canonical JSON, so a changed body is written the same way.
const encodeEnvelope = (envelope: { readonly format: number; readonly body: unknown }) =>
  Result.getOrThrow(encodeCanonical(envelope));

// The saved entity records at a cut, by stored key, each body as saved.
const savedEntities = (cut: Cut) =>
  new Map(
    [...cut.records.stored].flatMap(([key, text]) =>
      key.startsWith("entity/") ? [[key, decodeEnvelope(text)] as const] : [],
    ),
  );

const fieldsOf = (body: unknown) =>
  Predicate.isObject(body) && "fields" in body && Predicate.isObject(body.fields)
    ? body.fields
    : {};

const tagOf = (body: unknown) =>
  Predicate.isObject(body) && "_tag" in body ? String(body._tag) : "none";

const onlyKey = (cut: Cut, entityText: string) =>
  Option.getOrThrow(
    Option.fromUndefinedOr([...savedEntities(cut).keys()].find((k) => k.includes(entityText))),
  );

describe("confirmed records (EntityStore R1, I1, I4, I5; Records R18, I8)", () => {
  it("EntityStore R1, I1: two answers holding one account keep one confirmed record; the list answer holds keys, not field copies", async () => {
    const { ledgerStory, teller, Teller, Account } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/one-record-two-answers")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .checkpoint("both")
      .run();

    const view = run.checkpoints.both.entity(Account, { id: "a" });

    expect(view).toEqual(expect.objectContaining({ id: "a", balance: 100, version: 1 }));
    expect(
      [...savedEntities(run.checkpoints.both).keys()].filter((k) => k.includes("Account")),
    ).toHaveLength(2);
    expect(
      [...run.checkpoints.both.records.stored.keys()].filter((k) =>
        k.startsWith("entry/Ledger/branch"),
      ),
    ).toEqual([]);
  });

  it("EntityStore I4, Records I8: a saved Held record holds every non-key field with its version, never the primary key", async () => {
    const { ledgerStory, teller, Teller } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/held-normal-form")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .checkpoint("saved")
      .run();

    const saved = savedEntities(run.checkpoints.saved).get(
      onlyKey(run.checkpoints.saved, "Account"),
    );

    expect(tagOf(saved?.body)).toBe("Held");
    expect(Object.keys(fieldsOf(saved?.body)).toSorted()).toEqual([
      "balance",
      "branch",
      "owner",
      "version",
    ]);
    expect(saved?.format).toBe(9);
  });

  it("EntityStore I5: a confirmed field never moves to a lower version; the older answer is Stale evidence and its field is not shown", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/no-regress")
      .ensure(teller("t1"))
      .world(LedgerServer.account.hold({ at: "response" }))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.setBalance({ id: "a", balance: 300 }))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .checkpoint("newer")
      .world(LedgerServer.account.release())
      .checkpoint("older-landed")
      .run();

    expect(run.checkpoints["older-landed"].entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 300, version: 2 }),
    );
    expect(run.evidence.some((e) => Evidence.$is("Stale")(e))).toBe(true);
  });

  it("EntityStore R1 (value outcomes see confirmed data only), Records I12: a prediction is never saved and never fires a value outcome", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/prediction-unsaved")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .checkpoint("predicted")
      .run();

    const saved = savedEntities(run.checkpoints.predicted).get(
      onlyKey(run.checkpoints.predicted, "Account"),
    );

    expect(fieldsOf(saved?.body)).toEqual(
      expect.objectContaining({ balance: { value: 100, version: 1 } }),
    );
  });
});

describe("tombstones and the one GC clock (EntityStore R4, I5, Q1, T2)", () => {
  it("EntityStore R4, I5: a versioned confirmed delete leaves a tombstone that a read asked before it, landing after, cannot resurrect", async () => {
    const { cardDeletedByOther } = await import("../../fixtures/kanban/domain/cards-stories.ts");

    const { Card } = await import("../../fixtures/kanban/domain/card.ts");

    const run = await cardDeletedByOther.run();

    expect(isDeleted(run.checkpoints.gone.entity(Card, { id: "roadmap-todo-1" }))).toBe(true);
    expect(
      isDeleted(run.checkpoints["stale-page-landed"].entity(Card, { id: "roadmap-todo-1" })),
    ).toBe(true);
  });

  it("EntityStore R4, Q1: the versioned tombstone is saved with its version and no `at`, and is collected one entityGcTime after it is unheld", async () => {
    const { ledgerStory, teller, Teller, fakeFeed } = await import("./ledger.ts");
    const { RuntimeDefaults } = await import("../../src/index.ts");

    // A `.gone` read names no version, so the tombstone comes from a versioned delete frame; the
    // south list holds it until the teller watches north and that answer is collected.
    const run = await ledgerStory("ledger/tombstone-collected")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "south", min: 0 }))
      .world(fakeFeed.live({ branch: "south" }, { proof: "ok" }))
      .world(fakeFeed.emit({ branch: "south" }, { kind: "closed", seq: 9, id: "c", version: 9 }))
      .checkpoint("gone")
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .advance("5 minutes")
      .checkpoint("unheld")
      .advance(RuntimeDefaults.entityGcTime)
      .checkpoint("collected")
      .run();

    const tombstones = (cut: Cut) =>
      [...savedEntities(cut).values()].filter((s) => isTombstone(s.body));

    const body = tombstones(run.checkpoints.gone)[0]?.body;

    expect(Object.keys(Predicate.isObject(body) ? body : {}).toSorted()).toEqual([
      "_tag",
      "version",
    ]);
    expect(tombstones(run.checkpoints.unheld)).toHaveLength(1);
    expect(tombstones(run.checkpoints.collected)).toEqual([]);
  });

  it("EntityStore R4: an unversioned delete saves no tombstone; in memory it lasts only while lookups started before it are in flight", async () => {
    const { ledgerStory, teller, Teller, Tag, fakeFeed, LedgerServer } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/unversioned-delete")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(LedgerServer.tag.hold())
      .send(teller("t1"), Teller.E.LookTag({ id: "t" }))
      .world(fakeFeed.emit({ branch: "north" }, { kind: "tag", seq: 1, id: "t", label: "gold" }))
      .checkpoint("pushed")
      .world(LedgerServer.tag.release())
      .checkpoint("older-landed")
      .run();

    expect(run.checkpoints["older-landed"].entity(Tag, { id: "t" })).toEqual(
      expect.objectContaining({ label: "gold" }),
    );
    expect(
      [...savedEntities(run.checkpoints["older-landed"]).values()].some(
        (s) => tagOf(s.body) === "Tombstone",
      ),
    ).toBe(false);
  });

  it("EntityStore R4, Q1: a record restored at boot is unheld from the boot and collected entityGcTime later, never kept by a saved clock", async () => {
    const { ledgerStory, teller, Teller } = await import("./ledger.ts");
    const { RuntimeDefaults } = await import("../../src/index.ts");

    const run = await ledgerStory("ledger/restored-collected")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .reload({ reattach: false })
      .checkpoint("restored")
      .advance(RuntimeDefaults.entityGcTime)
      .checkpoint("collected")
      .run();

    expect(savedEntities(run.checkpoints.restored).size).toBe(1);
    expect(savedEntities(run.checkpoints.collected).size).toBe(0);
  });
});

describe("the reference table over saved entity records and claims (EntityStore R3, I3, I4, T1; Records R9, R15, I10, I18)", () => {
  const mutated = async (mutate: (body: Record<string, unknown>) => unknown) => {
    const { ledgerStory, teller, Teller } = await import("./ledger.ts");

    const written = await ledgerStory("ledger/refrows-write")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .checkpoint("saved")
      .run();

    const key = onlyKey(written.checkpoints.saved, "Account");
    const envelope = savedEntities(written.checkpoints.saved).get(key);
    const body = Predicate.isObject(envelope?.body) ? { ...envelope.body } : {};
    const text = encodeEnvelope({ format: envelope?.format ?? 9, body: mutate(body) });

    const run = await ledgerStory("ledger/refrows-read")
      .world(Fake.storage.put(key, text))
      .reload({ reattach: false })
      .checkpoint("booted")
      .run();

    return { key, run };
  };

  it("EntityRefRows row 3 (field value doesNotRead: Dropped): a field whose value no longer decodes is dropped alone and reported FieldDropped", async () => {
    const { key, run } = await mutated((b) => ({
      ...b,
      fields: { ...fieldsOf(b), balance: { value: "not a number", version: 1 } },
    }));

    expect(
      Object.keys(fieldsOf(savedEntities(run.checkpoints.booted).get(key)?.body)).toSorted(),
    ).toEqual(["branch", "owner", "version"]);
    expect(run.evidence.some((e) => Evidence.$is("Reported")(e) && e.code === "FieldDropped")).toBe(
      true,
    );
  });

  it("EntityRefRows row 3, I4 (EmptyHeld): every field dropped from an entity that declares non-key fields discards the record with EntityDiscarded", async () => {
    const { key, run } = await mutated((b) => ({ ...b, fields: {} }));

    expect(run.checkpoints.booted.records.stored.has(key)).toBe(false);
    expect(
      run.evidence.some((e) => Evidence.$is("Reported")(e) && e.code === "EntityDiscarded"),
    ).toBe(true);
  });

  it("EntityRefRows row 2, I4, Records I8: a primary-key field inside Held.fields discards the record", async () => {
    const { key, run } = await mutated((b) => ({
      ...b,
      fields: { ...fieldsOf(b), id: { value: "a" } },
    }));

    expect(run.checkpoints.booted.records.stored.has(key)).toBe(false);
  });

  it("EntityRefRows row 4 (version lacksName): a saved version under a name the entity no longer declares is dropped to None, so it never wins a comparison", async () => {
    const { key, run } = await mutated((b) => ({
      ...b,
      fields: { ...fieldsOf(b), rev: { value: 9, version: 9 } },
    }));

    expect(
      Object.keys(fieldsOf(savedEntities(run.checkpoints.booted).get(key)?.body)),
    ).not.toContain("rev");
  });

  it("EntityRefRows row 5: a Tombstone of an entity that keeps no version is discarded", async () => {
    const { ledgerStory } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/unversioned-tombstone")
      .world(
        Fake.storage.put(
          "entity/Ledger%2FTag|t",
          encodeEnvelope({ format: 9, body: SavedTombstone.make({ version: 3 }) }),
        ),
      )
      .reload({ reattach: false })
      .checkpoint("booted")
      .run();

    expect(run.checkpoints.booted.records.stored.has("entity/Ledger%2FTag|t")).toBe(false);
  });

  it("EntityRefRows row 2 (entity removed from the definition): Discard, removed by the next capture; a cache record carries no obligation (Records R18)", async () => {
    const { ledgerStory } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/removed-entity")
      .world(
        Fake.storage.put(
          "entity/Ledger%2FGone|x",
          encodeEnvelope({ format: 9, body: SavedHeld.make({ fields: {} }) }),
        ),
      )
      .reload({ reattach: false })
      .checkpoint("booted")
      .run();

    expect(run.checkpoints.booted.records.stored.has("entity/Ledger%2FGone|x")).toBe(false);
    expect(run.checkpoints.booted.unsettled).toEqual([]);
  });

  it("EntityStore R3, T1; Records R5, I10: every mutation of a saved entity record boots without a defect and leaves the record kept, a field dropped, or the record removed, never rewritten by the admission itself", async () => {
    const { MUTATION_KINDS, StoryScriptFault } = await import("../../src/host/testing/index.ts");
    const { ledgerStory, teller, Teller } = await import("./ledger.ts");
    let applied = 0;

    for (const kind of MUTATION_KINDS) {
      // A kind with no record of its sort to change is not one of these records' mutations.
      const run = await ledgerStory(`ledger/refrows-${kind}`)
        .ensure(teller("t1"))
        .send(teller("t1"), Teller.E.Look({ id: "a" }))
        .checkpoint("written")
        .world(Fake.storage.mutate(kind))
        .reload({ reattach: false })
        .checkpoint("booted")
        .run()
        .catch((e: unknown) => {
          if (e instanceof StoryScriptFault && e.problem.includes("no record")) return undefined;

          throw e;
        });

      if (run === undefined) continue;

      applied += 1;

      const before = savedEntities(run.checkpoints.written);
      const after = savedEntities(run.checkpoints.booted);

      expect(run.reports).toEqual([]);

      for (const [key, saved] of after) {
        const was = Object.keys(fieldsOf(before.get(key)?.body));

        expect(was).toEqual(expect.arrayContaining(Object.keys(fieldsOf(saved.body))));
      }
    }

    expect(applied).toBeGreaterThan(0);
  });

  it("Records I16, I18: a claim name the definition lacks is Dropped (never an owed ending); the head stays owed and is told once", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const written = await ledgerStory("ledger/claim-write")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .checkpoint("held")
      .run();

    const [workKey, workText] = Option.getOrThrow(
      Option.fromUndefinedOr(
        [...written.checkpoints.held.records.stored].find(([k]) => k.startsWith("work/")),
      ),
    );

    const renamed = workText.replace('"entity":"Ledger/Account"', '"entity":"Ledger/Renamed"');

    const run = await ledgerStory("ledger/claim-read")
      .world(Fake.storage.put(workKey, renamed))
      .reload()
      .ensure(teller("t1"))
      .checkpoint("booted")
      .run();

    expect(run.checkpoints.booted.read(teller("t1"))?.memory.log ?? []).not.toContain("unsure a");
    expect(run.evidence.some((e) => Evidence.$is("Reported")(e) && e.code === "FieldDropped")).toBe(
      true,
    );
  });
});

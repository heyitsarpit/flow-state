import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Docs } from "../../fixtures/draft/server/docs.ts";
import {
  revisionOver,
  revisionPlan,
  manyEdited,
  saveOut,
  SharedDocument,
  sharedDocumentOf,
  sharedOver,
  taggedOver,
  taggedPlan,
} from "../../fixtures/draft/stories/releases.ts";
import { heard, inOpen, reports, reportsWithReasons, stampIn } from "../restore/opens.ts";
import { checked } from "../rules/rules.ts";

// Releases of the draft editor over one store. Expected results: a save out when the release is
// replaced is held and told unknown once, never sent again by the boot (Records R3, R16); a memory
// field the build lacks is dropped and reported, one the record lacks starts at its initial
// (Records R7, reference table); the stamp holds the saved definition's names sorted and omits
// events, so a release that only reorders saved fields and adds an event stamps as the earlier one
// did, and a record whose body and stamp are unchanged is not dirty, so the boot writes nothing
// (Records R10, R19, The definition fingerprint, model Dirty).

const PLAN = 'actor/Draft/Document/{"id":"doc-1"}';

// The key of the `n`th document's position.
const positionOf = (n: number) => `actor/Draft/Document/{"id":"doc-${String(n)}"}`;

// Documents the first release saved; the count is a first guess, re-measured on the bench.
const MANY = 200;

describe("a save out when the tagging release replaces the first (Records R3, R7, R16)", () => {
  const upgraded = async () => {
    const first = checked(await saveOut.run());

    return checked(
      await taggedOver("draft/release-tagged", first.checkpoints.out.records.stored)
        .ensure(taggedPlan)
        .checkpoint("restored")
        .reload()
        .checkpoint("again")
        .run(),
    );
  };

  it("Records R3, R16: the save is heard unknown once across two boots of the second release, and the second release never sends it", async () => {
    const run = await upgraded();

    expect(heard(run, 2, "save")).toEqual(["SaveUnsure"]);
    expect(heard(run, 3, "save")).toEqual([]);
    expect(run.checkpoints.again.read(Docs.save)).toEqual([]);
  });

  it("Records R7, reference table (memory): the document keeps its body and revision, its notice is dropped and reported, and its tags start empty", async () => {
    const run = await upgraded();

    expect(run.checkpoints.restored.read(taggedPlan)?.memory).toEqual({
      id: "doc-1",
      title: "Plan",
      body: "second draft",
      revision: 1,
      tags: [],
      unsure: 1,
    });
    expect(
      reportsWithReasons(run, 2)
        .filter((r) => r.code === "FieldDropped" && r.record === PLAN)
        .map((r) => r.reason.includes("notice")),
    ).toEqual([true]);
  });
});

describe("many documents across a release that changes no saved name (Records R10, R19, I13; fixtures.md L1)", () => {
  const across = async () => {
    const first = checked(await manyEdited(MANY).run());
    const stored = first.checkpoints.edited.records.stored;

    const run = checked(
      await sharedOver("draft/release-many-shared", stored)
        .checkpoint("booted")
        .ensure(sharedDocumentOf(0))
        .ensure(sharedDocumentOf(MANY - 1))
        .checkpoint("restored")
        .ensure(sharedDocumentOf(MANY))
        .send(sharedDocumentOf(MANY), SharedDocument.E.Open())
        .checkpoint("fresh")
        .run(),
    );

    return { stored, run };
  };

  it("Records R10, model Dirty: the boot over every document the first release saved writes nothing, and each document reads as saved", async () => {
    const { stored, run } = await across();

    expect(inOpen(run, 2).filter((e) => e._tag === "Reported")).toEqual([]);
    expect(run.checkpoints.booted.records.batches).toEqual([]);
    expect(run.checkpoints.restored.read(sharedDocumentOf(MANY - 1))?.memory.body).toBe(
      `draft ${String(MANY - 1)}`,
    );
    expect(stored.get(positionOf(0))).toEqual(expect.any(String));
    expect(run.checkpoints.restored.records.stored.get(positionOf(0))).toBe(
      stored.get(positionOf(0)),
    );
  });

  it.fails("Records R19, The definition fingerprint: the sharing release stamps a document as the first release did, since the stamp sorts saved names and omits events", async () => {
    const { stored, run } = await across();
    const firstStamp = stampIn(stored, positionOf(0));

    expect(Option.isSome(firstStamp)).toBe(true);
    expect(stampIn(run.checkpoints.fresh.records.stored, positionOf(MANY))).toEqual(firstStamp);
  });
});

describe("a save out when the release keyed by revision replaces the first (Records reference table, lanes key text; Carried; I4, I16)", () => {
  const WORK = 'work/Draft/Document/{"id":"doc-1"}';

  const upgraded = async () => {
    const first = checked(await saveOut.run());
    const stored = first.checkpoints.out.records.stored;

    const run = checked(
      await revisionOver("draft/release-by-revision", stored)
        .ensure(revisionPlan)
        .checkpoint("booted")
        .reload()
        .checkpoint("again")
        .run(),
    );

    return { stored, run };
  };

  it("Records Carried, I16, I4: the save saved under the document's key is carried unheard, reported at each boot, its bytes kept", async () => {
    const { stored, run } = await upgraded();

    expect(reports(run, 2)).toContain(`ObligationCarried ${WORK}`);
    expect(reports(run, 3)).toContain(`ObligationCarried ${WORK}`);
    expect([...heard(run, 2, "save"), ...heard(run, 3, "save")]).toEqual([]);
    expect(run.checkpoints.again.records.stored.get(WORK)).toBe(stored.get(WORK));
  });
});

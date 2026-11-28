import { Evidence } from "../../src/host/internals.ts";
import { describe, expect, it } from "vite-plus/test";
import { millis } from "./views.ts";

// Passive reads, reference stability, install silence and the internal version comparator
// (EntityStore R11, R13, R14, I8, I18; T10's comparator; T11's runtime half). Expected results are
// those rules: `Entity.get`, `Domain.entry.get` and `cp.entity` read a cut without touching it; an
// untouched card keeps its exact view across updates; boot calls no user callback; and
// `compareEntityVersion(incoming, stored)` orders as `EntityVersionJudge` says. Hydrate and lazy
// adoption (R11's rest, I14, I15) need the hydrate and lazy-entry features, built after this slice.

describe("the internal version comparator (EntityStore R11, EntityVersionJudge)", () => {
  it("EntityVersionJudge: (incoming, stored) over numbers, Dates and bigints; None against Some; NaN and invalid Dates are Incomparable", async () => {
    const { compareEntityVersion } = await import("../../src/host/internals.ts");

    const rows: ReadonlyArray<readonly [unknown, unknown, string]> = [
      [undefined, undefined, "Incomparable"],
      [3, undefined, "Greater"],
      [undefined, 3, "Lower"],
      [4, 3, "Greater"],
      [3, 3, "Equal"],
      [2, 3, "Lower"],
      [millis(10), millis(9), "Greater"],
      [10n, 11n, "Lower"],
      [Number.NaN, 3, "Incomparable"],
      [Number.POSITIVE_INFINITY, 3, "Incomparable"],
    ];

    for (const [incoming, stored, expected] of rows)
      expect([incoming, stored, compareEntityVersion(incoming, stored)]).toEqual([
        incoming,
        stored,
        expected,
      ]);
  });

  it("EntityStore R11: a string version field is refused at construction (InvalidVersionField)", async () => {
    const { entity } = await import("../../src/index.ts");
    const { Schema } = await import("effect");

    expect(() =>
      entity({
        id: "Bad/Row",
        fields: { id: Schema.String, rev: Schema.String },
        primaryKey: "id",
        // @ts-expect-error EntityStore R11: a string version is refused, also at runtime
        version: "rev",
      }),
    ).toThrow(/InvalidVersionField/u);
  });
});

describe("passive reads and evidence (EntityStore R13, I18, T11, T12)", () => {
  it("EntityStore R13: Entity.get reads exactly the picked fields with their status, missing fields marked missing, undefined for an absent record, and changes nothing", async () => {
    const { cardMoveConfirmed } = await import("../../fixtures/kanban/domain/cards-stories.ts");
    const { Card } = await import("../../fixtures/kanban/domain/card.ts");
    const { columnOf } = await import("../../fixtures/kanban/machines/column-cards.ts");

    const run = await cardMoveConfirmed.run();
    const snapshot = run.checkpoints.predicted.read(columnOf("roadmap", "todo"));

    expect(snapshot).toBeDefined();

    if (snapshot === undefined) return;

    expect(Card.get(snapshot, { id: "roadmap-todo-0" }, ["column", "title"])).toEqual({
      key: { id: "roadmap-todo-0" },
      column: "doing",
      title: "Card 0",
      uncertain: false,
      missing: new Set(),
      predicted: new Set(["column"]),
      unconfirmed: new Set(),
      uncomputed: new Set(),
    });
    expect(Card.get(snapshot, { id: "nope" })).toBeUndefined();
    expect(run.checkpoints.predicted.read(columnOf("roadmap", "todo"))).toBe(snapshot);
  });

  it("EntityStore R13 (Domain.entry.get): an answer reads as the lane plus stale and its ordered pages, undefined with no active answer", async () => {
    const { cardPagesRepaired } = await import("../../fixtures/kanban/domain/cards-stories.ts");

    const { KanbanCards } = await import("../../fixtures/kanban/domain/cards-domain.ts");
    const { columnOf } = await import("../../fixtures/kanban/machines/column-cards.ts");

    const run = await cardPagesRepaired.run();
    const snapshot = run.checkpoints["two-pages"].read(columnOf("roadmap", "todo"));

    expect(snapshot).toBeDefined();

    if (snapshot === undefined) return;

    const answer = KanbanCards.cards.get(snapshot, { board: "roadmap", column: "todo" });

    // `cardOrder` is position then id: the seed gives card i position i, beside the roadmap's own
    // cards the server holds (c1 at 0, c2 at 1).
    expect(answer?.pages.flatMap((p) => p.map((c) => c.id)).slice(0, 3)).toEqual([
      "c1",
      "roadmap-todo-0",
      "c2",
    ]);
    expect(
      KanbanCards.cards.get(snapshot, { board: "roadmap", column: "nowhere" }),
    ).toBeUndefined();
  });

  it("EntityStore I18: across a move of one card the other cards keep exactly the same view objects", async () => {
    const { thousandCards } = await import("../../fixtures/kanban/domain/cards-stories.ts");
    const { Card } = await import("../../fixtures/kanban/domain/card.ts");
    const { columnOf } = await import("../../fixtures/kanban/machines/column-cards.ts");

    const run = await thousandCards.run();
    const before = run.checkpoints.burst.read(columnOf("roadmap", "todo"));
    const after = run.checkpoints.answered.read(columnOf("roadmap", "todo"));

    expect(before !== undefined && after !== undefined).toBe(true);

    if (before === undefined || after === undefined) return;

    expect(Card.get(after, { id: "roadmap-todo-500" })).toBe(
      Card.get(before, { id: "roadmap-todo-500" }),
    );
    expect(Card.get(after, { id: "roadmap-todo-0" })).not.toBe(
      Card.get(before, { id: "roadmap-todo-0" }),
    );
  });

  it("EntityStore R13, T11: cp.entity reads data, predicted, uncertain and unconfirmed at a checkpoint without advancing time or starting work", async () => {
    const { cardMoveUnknown } = await import("../../fixtures/kanban/domain/cards-stories.ts");
    const { Card } = await import("../../fixtures/kanban/domain/card.ts");

    const run = await cardMoveUnknown.run();
    const cut = run.checkpoints.unsure;
    const calls = cut.calls.length;

    // The lost move's forced repair already read the server's card: the prediction ended, the mark
    // stays (RecordQueueTable, Held x forced repair settles).
    expect(cut.entity(Card, { id: "roadmap-todo-0" })).toEqual(
      expect.objectContaining({
        column: "todo",
        uncertain: true,
        predicted: new Set(),
        unconfirmed: new Set(["column", "position"]),
      }),
    );
    expect(cut.calls.length).toBe(calls);
  });
});

describe("install silence (EntityStore I8; Records R17, I14)", () => {
  it("EntityStore I8: a boot restoring entity records and a held claim calls no predicts, mapper or selector; the restored view shows the confirmed base, uncertain", async () => {
    const { notesStory, editor, Editor, Note, NotesServer } = await import("./notes.ts");

    const run = await notesStory("notes/boot-silent")
      .ensure(editor)
      .send(editor, Editor.E.Open())
      .world(NotesServer.stamp.drop())
      .send(editor, Editor.E.Stamp())
      .reload()
      .checkpoint("booted")
      .run();

    expect(run.evidence.filter((e) => Evidence.$is("PredictionFault")(e))).toHaveLength(1);
    expect(run.checkpoints.booted.entity(Note, { id: "n1" })).toEqual(
      expect.objectContaining({ words: 2, uncertain: true, predicted: new Set() }),
    );
  });
});

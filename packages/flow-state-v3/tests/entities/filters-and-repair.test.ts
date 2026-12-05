import { Evidence } from "../../src/host/internals.ts";
import { describe, expect, it } from "vite-plus/test";
import type { Cut } from "../../src/host/testing/index.ts";
import { millis } from "./views.ts";

// Three-valued conditions, key-ended order, and conservative bounded repair (EntityStore R7, R8, I10,
// I11, I19, T6, T7; `ThreeValuedWhereAndRepair`, `RepairChainTable`). Expected results are those
// rules: maybe wherever a field or operator cannot decide; an order checked on numbers, Dates and key
// fields only, a conflict downgrading the answer to server-ranked with HiddenOrder; a repair per
// answer kind, never cascading, at most `repairSlots` at once, a paged chain rebuilt in one slot.

const listCalls = async (cut: Cut) => {
  const { Cards } = await import("../../fixtures/kanban/domain/cards-server.ts");

  return cut.read(Cards.list);
};

describe("three-valued conditions (EntityStore R7, I19, T6)", () => {
  it("ThreeValuedWhereAndRepair golden table: every operator over absent fields, null and absent inputs, empty oneOf, serverMatches and a Date tie answers as the table says", async () => {
    const { evalWhere } = await import("../../src/host/internals.ts");

    const { and, or, not, eq, oneOf, gt, between, overlaps, isNull, serverMatches } =
      await import("../../src/index.ts");

    const rows: ReadonlyArray<
      readonly [string, unknown, Record<string, unknown>, Record<string, unknown>, string]
    > = [
      ["eq on an absent field", eq("column", "todo"), {}, {}, "Maybe"],
      ["eq on a present field", eq("column", "todo"), { column: "todo" }, {}, "Yes"],
      [
        "eq against a null input",
        eq("column", { input: "column" }),
        { column: "todo" },
        { column: null },
        "Maybe",
      ],
      ["oneOf an empty list", oneOf("column", []), { column: "todo" }, {}, "Maybe"],
      [
        "serverMatches",
        serverMatches({ input: "text" }),
        { column: "todo" },
        { text: "x" },
        "Maybe",
      ],
      ["gt on a Date tie at the millisecond", gt("at", millis(5)), { at: millis(5) }, {}, "Maybe"],
      [
        "an absent optional input under and",
        and(eq("column", "todo"), eq("board", { input: "board" })),
        { column: "todo", board: "b" },
        {},
        "Yes",
      ],
      [
        "an absent optional input under or",
        or(eq("column", "x"), eq("board", { input: "board" })),
        { column: "todo", board: "b" },
        {},
        "Maybe",
      ],
      [
        "between drops only its absent bound",
        between("position", { input: "lo" }, 9),
        { position: 3 },
        {},
        "Yes",
      ],
      ["not of maybe", not(eq("column", "todo")), {}, {}, "Maybe"],
      ["isNull on a present null", isNull("note"), { note: null }, {}, "Yes"],
      ["overlaps a range that crosses it", overlaps("span", 1, 4), { span: [3, 8] }, {}, "Yes"],
      ["overlaps a range that ends before it", overlaps("span", 9, 12), { span: [3, 8] }, {}, "No"],
      ["overlaps on an absent field", overlaps("span", 1, 4), {}, {}, "Maybe"],
      [
        "overlaps drops only its absent bound",
        overlaps("span", { input: "from" }, 4),
        { span: [3, 8] },
        {},
        "Yes",
      ],
    ];

    for (const [name, expr, record, input, expected] of rows)
      expect([name, evalWhere(expr, record, input)]).toEqual([name, expected]);
  });

  it("EntityStore R7, I19: a list whose response breaks its declared number order raises HiddenOrder naming the records and is server-ranked for the rest of the Runtime", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/hidden-order")
      .ensure(teller("t1"))
      .world(LedgerServer.misorder({}))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .checkpoint("listed")
      .run();

    expect(run.evidence.filter((e) => Evidence.$is("HiddenOrder")(e))).toEqual([
      expect.objectContaining({ records: expect.arrayContaining(["a", "b"]) }),
    ]);
  });

  it("EntityStore R7: an order whose tail is not the whole primary key, or that orders by a version or a non-key string, is refused at construction", async () => {
    const { entity } = await import("../../src/index.ts");
    const { Schema } = await import("effect");

    const Row = entity({
      id: "Rows/Row",
      fields: { id: Schema.String, name: Schema.String, n: Schema.Number, v: Schema.Number },
      primaryKey: "id",
      version: "v",
    });

    // @ts-expect-error EntityStore R7: IncompleteOrderTail, also refused at runtime
    expect(() => Row.order((r, { asc }) => [asc(r.n)])).toThrow(/IncompleteOrderTail/u);
    // @ts-expect-error EntityStore R7: VersionInOrder, also refused at runtime
    expect(() => Row.order((r, { asc }) => [asc(r.v), asc(r.id)])).toThrow(/VersionInOrder/u);
    // @ts-expect-error EntityStore R7: a string field outside the key orders by the server's collation (WrongKind)
    expect(() => Row.order((r, { asc }) => [asc(r.name), asc(r.id)])).toThrow(
      /InvalidConfiguration/u,
    );
  });
});

describe("repair per answer kind, never cascading (EntityStore R8, I10, T7)", () => {
  it("ThreeValuedWhereAndRepair 3: a card leaving an ordered list rebuilds the loaded chain 1..P in one slot and swaps it at once", async () => {
    const { cardPagesRepaired } = await import("../../fixtures/kanban/domain/cards-stories.ts");

    const run = await cardPagesRepaired.run();
    const before = (await listCalls(run.checkpoints["two-pages"])).length;
    const after = await listCalls(run.checkpoints.repaired);

    expect(after.length - before).toBe(2);
    expect(after.slice(before).map((c) => c.input.cursor)).toEqual([null, "50"]);
  });

  it("ThreeValuedWhereAndRepair 1: a one answer repairs only on delete; a field change it merely displays asks nothing", async () => {
    const { ledgerStory, teller, Teller, LedgerServer, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/one-repairs-on-delete")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .send(teller("t1"), Teller.E.WatchAccount({ id: "a" }))
      .checkpoint("looked")
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 3, id: "a", balance: 101, version: 3 },
        ),
      )
      .checkpoint("changed")
      .world(fakeFeed.emit({ branch: "north" }, { kind: "closed", seq: 4, id: "a", version: 4 }))
      .checkpoint("closed")
      .run();

    expect(run.checkpoints.changed.read(LedgerServer.account)).toHaveLength(
      run.checkpoints.looked.read(LedgerServer.account).length,
    );
    expect(run.checkpoints.closed.read(LedgerServer.account).length).toBe(
      run.checkpoints.looked.read(LedgerServer.account).length + 1,
    );
  });

  it("ThreeValuedWhereAndRepair 5: a derived count repairs when a record enters or leaves its column, not when only a title changes", async () => {
    const { cardPagesRepaired } = await import("../../fixtures/kanban/domain/cards-stories.ts");
    const { Cards } = await import("../../fixtures/kanban/domain/cards-server.ts");

    const run = await cardPagesRepaired.run();

    expect(
      run.checkpoints.repaired.read(Cards.count).length -
        run.checkpoints["two-pages"].read(Cards.count).length,
    ).toBe(1);
  });

  it("ThreeValuedWhereAndRepair 4: a server-ranked search repairs on any field change except its unaffectedBy fields", async () => {
    const { eightBoards } = await import("../../fixtures/kanban/domain/cards-stories.ts");
    const { Cards } = await import("../../fixtures/kanban/domain/cards-server.ts");

    const run = await eightBoards.run();
    const searched = run.checkpoints.moved.read(Cards.search).filter((c) => c.input.board === "b3");

    expect(searched).toHaveLength(2);
  });

  it("ThreeValuedWhereAndRepair 2, Q8: an `.unordered()` set repairs only when a record joins or leaves it, never for a field its condition does not read", async () => {
    const { payeeSet } = await import("../../fixtures/transfers/domain/statement-stories.ts");
    const { Statements } = await import("../../fixtures/transfers/domain/statement-server.ts");

    const run = await payeeSet.run();
    const asked = (cut: typeof run.end) => cut.read(Statements.byPayee).length;

    expect(asked(run.checkpoints.shown)).toBe(1);
    expect(asked(run.checkpoints.edited)).toBe(1);
    expect(asked(run.checkpoints.cancelled)).toBe(2);
  });

  it("ThreeValuedWhereAndRepair 2, R7: the transfers search reads isNull, contains, oneOf, gt, lt, gte, lte and overlaps; only a transfer leaving the set repairs it", async () => {
    const { searchConditions } =
      await import("../../fixtures/transfers/domain/statement-stories.ts");

    const { Statements } = await import("../../fixtures/transfers/domain/statement-server.ts");

    const run = await searchConditions.run();

    const searches = (at: keyof typeof run.checkpoints) =>
      run.checkpoints[at].read(Statements.search).length;

    // t2 and t5 are in the set; t1 (gte), t4 (contains), t3 (oneOf), t7 (overlaps) and t8 (lte)
    // are each kept out by one word, so their new amounts inside the band change no membership.
    expect([searches("searched"), searches("kept")]).toEqual([1, 1]);
    // t5 above the band (lt) and t2 below it (gt) leave the set: one repair each.
    expect([searches("above-band"), searches("below-band")]).toEqual([2, 3]);
  });

  it("ThreeValuedWhereAndRepair 4, Q8 (the default): a list with no `.orderBy`, `.unordered()` or `.unaffectedBy` is server-ranked and repairs on a balance change, a field its condition does not read", async () => {
    const { ledgerStory, teller, Teller, LedgerServer, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/ranked-default")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .send(teller("t1"), Teller.E.WatchRanked({ branch: "north" }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .checkpoint("ranked")
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 2, id: "b", balance: 51, version: 2 },
        ),
      )
      .checkpoint("changed")
      .run();

    expect(run.checkpoints.changed.read(LedgerServer.ranked).length).toBe(
      run.checkpoints.ranked.read(LedgerServer.ranked).length + 1,
    );
  });

  it("RepairChainTable (idle, a repair is due): an answer only a one-off lookup holds asks nothing and holds no slot, so later list repairs all start", async () => {
    const { ledgerStory, teller, Teller, LedgerServer, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/lookup-holds-no-slot")
      .ensure(teller("t0"))
      .send(teller("t0"), Teller.E.Watch({ branch: "north", min: 0 }))
      .send(teller("t0"), Teller.E.WatchRanked({ branch: "north" }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .ensure(teller("t2"))
      .send(teller("t2"), Teller.E.Look({ id: "b" }))
      .ensure(teller("t3"))
      .send(teller("t3"), Teller.E.Look({ id: "c" }))
      .world(fakeFeed.emit({ branch: "north" }, { kind: "closed", seq: 4, id: "a", version: 4 }))
      .world(fakeFeed.emit({ branch: "north" }, { kind: "closed", seq: 5, id: "b", version: 5 }))
      .world(fakeFeed.emit({ branch: "north" }, { kind: "closed", seq: 6, id: "c", version: 6 }))
      .checkpoint("closed")
      .world(LedgerServer.branch.hold(), LedgerServer.ranked.hold())
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 7, id: "d", balance: 70, version: 7 },
        ),
      )
      .checkpoint("due")
      .world(LedgerServer.branch.release(), LedgerServer.ranked.release())
      .run();

    expect([
      run.checkpoints.due.read(LedgerServer.branch).length -
        run.checkpoints.closed.read(LedgerServer.branch).length,
      run.checkpoints.due.read(LedgerServer.ranked).length -
        run.checkpoints.closed.read(LedgerServer.ranked).length,
    ]).toEqual([1, 1]);
  });

  it("EntityStore I10, ThreeValuedWhereAndRepair: a plain read that moves a record out of a list repairs the list; only a repair's response repairs nothing", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer, fakeFeed } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/read-repairs")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 60 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .checkpoint("watching")
      .world(LedgerServer.setBalance({ id: "a", balance: 10 }))
      .ensure(teller("t2"))
      .send(teller("t2"), Teller.E.Look({ id: "a" }))
      .checkpoint("looked")
      .run();

    expect(run.checkpoints.looked.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 10 }),
    );
    expect(run.checkpoints.looked.read(LedgerServer.branch).length).toBe(
      run.checkpoints.watching.read(LedgerServer.branch).length + 1,
    );
  });

  it("ResponseKindTable (plain read, enter by first sighting): a lookup that sees a record first, matching a watched list that lacks it, repairs that list", async () => {
    const { ledgerStory, teller, Teller, LedgerServer, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/first-sighting-enters")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 60 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .checkpoint("watching")
      .world(LedgerServer.setBalance({ id: "b", balance: 80 }))
      .ensure(teller("t2"))
      .send(teller("t2"), Teller.E.Look({ id: "b" }))
      .checkpoint("looked")
      .run();

    expect(run.checkpoints.looked.read(LedgerServer.branch).length).toBe(
      run.checkpoints.watching.read(LedgerServer.branch).length + 1,
    );
  });

  it("ResponseKindTable (repair, stale): a frame moves a to version 2; the ranked list's repair answers version 1, older than the store, so the lists holding a are only marked stale: nothing more is asked, and the next reader refetches, its own older answer asking once more as a repair", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer, fakeFeed } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/repair-stale-marks")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 60 }))
      .send(teller("t1"), Teller.E.WatchRanked({ branch: "north" }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .checkpoint("watching")
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 2, id: "a", balance: 120, version: 2 },
        ),
      )
      .checkpoint("repaired")
      .ensure(teller("t2"))
      .send(teller("t2"), Teller.E.WatchRanked({ branch: "north" }))
      .checkpoint("read-again")
      .run();

    const ranked = (cut: Cut) => cut.read(LedgerServer.ranked).length;

    expect(run.checkpoints.repaired.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 120, version: 2 }),
    );
    expect(ranked(run.checkpoints.repaired)).toBe(ranked(run.checkpoints.watching) + 1);
    // The new reader's plain read answers version 1 too, older than the store: it asks its holders
    // once more as a repair (the plain-read stale row), and that repair asks nothing further.
    expect(ranked(run.checkpoints["read-again"])).toBe(ranked(run.checkpoints.repaired) + 2);
  });

  it("Story of the wrong ending, ResponseKindTable (repair, contest opened): the server changes b without bumping its version; a frame moving a makes both lists repair, and their answers carry b at the same version with another value: one ContestedField, the stored value stays, the holders are only marked stale, and nothing more is asked", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer, fakeFeed } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/repair-contest-marks-stale")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .send(teller("t1"), Teller.E.WatchRanked({ branch: "north" }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .checkpoint("watching")
      .world(LedgerServer.setBalanceQuietly({ id: "b", balance: 55 }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 2, id: "a", balance: 120, version: 2 },
        ),
      )
      .checkpoint("contested")
      .advance("1 second")
      .checkpoint("quiet")
      .ensure(teller("t2"))
      .send(teller("t2"), Teller.E.WatchRanked({ branch: "north" }))
      .checkpoint("read-again")
      .run();

    const asked = (cut: Cut) =>
      cut.read(LedgerServer.branch).length + cut.read(LedgerServer.ranked).length;

    // Marked stale, the ranked answer is refetched by its next reader rather than read as fresh (not
    // stale, nothing is asked); that plain read's answer still differs at b, so it asks once more as
    // a repair (the plain-read contest row).
    expect(run.checkpoints["read-again"].read(LedgerServer.ranked).length).toBe(
      run.checkpoints.quiet.read(LedgerServer.ranked).length + 2,
    );
    expect(run.evidence.filter((e) => Evidence.$is("ContestedField")(e))).toHaveLength(1);
    expect(run.checkpoints.contested.entity(Account, { id: "b" })).toEqual(
      expect.objectContaining({ balance: 50, version: 1 }),
    );
    expect(asked(run.checkpoints.contested)).toBe(asked(run.checkpoints.watching) + 2);
    expect(asked(run.checkpoints.quiet)).toBe(asked(run.checkpoints.contested));
  });

  it("ResponseKindTable (forced ask, leave): the forced repair asks the loader (no answer is refetching); its answer moves a record in both lists carrying it, which are marked stale, not asked again, and refetched by their next reader", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const asked = (cut: Cut) =>
      cut.read(LedgerServer.branch).length + cut.read(LedgerServer.ranked).length;

    const run = await ledgerStory("ledger/forced-ask-marks-stale")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 60 }))
      .send(teller("t1"), Teller.E.WatchRanked({ branch: "north" }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: -60 }))
      .checkpoint("watching")
      .world(LedgerServer.adjust.lose())
      .checkpoint("forced")
      .ensure(teller("t2"))
      .send(teller("t2"), Teller.E.Watch({ branch: "north", min: 60 }))
      .send(teller("t2"), Teller.E.WatchRanked({ branch: "north" }))
      .checkpoint("read-again")
      .run();

    expect(run.checkpoints.forced.read(LedgerServer.account)).toHaveLength(1);
    expect(asked(run.checkpoints.forced)).toBe(asked(run.checkpoints.watching));
    expect(asked(run.checkpoints["read-again"])).toBe(asked(run.checkpoints.forced) + 2);
  });

  it("EntityStore I10: a repair's response updates copies and marks newly affected answers stale but starts no further lookup", async () => {
    const { cardPagesRepaired } = await import("../../fixtures/kanban/domain/cards-stories.ts");
    const { Cards } = await import("../../fixtures/kanban/domain/cards-server.ts");

    const run = await cardPagesRepaired.advance("1 second").checkpoint("quiet").run();

    expect(run.checkpoints.quiet.read(Cards.list)).toEqual(
      run.checkpoints.repaired.read(Cards.list),
    );
    expect(run.checkpoints.quiet.read(Cards.get)).toEqual([]);
  });

  it("EntityStore R8, I11 (Q1, Q6): the defaults are repairSlots 4, forcedRepairMaxAsks 3 and one entityGcTime", async () => {
    const { RuntimeDefaults } = await import("../../src/index.ts");

    expect([RuntimeDefaults.repairSlots, RuntimeDefaults.forcedRepairMaxAsks]).toEqual([4, 3]);
    expect(RuntimeDefaults.entityGcTime).toBeDefined();
  });

  it("EntityStore R8, I11: one change affecting eight answers runs at most repairSlots (4) repairs at once; the rest start as slots free", async () => {
    const { ledgerStory, teller, Teller, LedgerServer, fakeFeed } = await import("./ledger.ts");

    const tellers = Array.from({ length: 8 }, (_, i) => i);

    const watching = tellers.reduce(
      (s, i) =>
        s
          .ensure(teller(`t${String(i)}`))
          .send(teller(`t${String(i)}`), Teller.E.Watch({ branch: "north", min: i })),
      ledgerStory("ledger/repair-slots"),
    );

    const run = await watching
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(LedgerServer.branch.hold({ times: 5 }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 3, id: "a", balance: 101, version: 3 },
        ),
      )
      .checkpoint("four-running")
      .world(LedgerServer.branch.release())
      .checkpoint("five-asked")
      .run();

    expect(run.checkpoints["four-running"].read(LedgerServer.branch).length).toBe(8 + 4);
    expect(run.checkpoints["five-asked"].read(LedgerServer.branch).length).toBe(8 + 5);
  });
});

describe("one answer's repair chain (EntityStore RepairChainTable)", () => {
  const pagedStory = async (id: string) => {
    const { Story } = await import("../../src/host/testing/index.ts");
    const { runRules } = await import("../../fixtures/rules.ts");

    const { kanbanSetup: kanbanCardsSetup } = await import("../../fixtures/kanban/app.ts");

    const { columnOf, ColumnCards } =
      await import("../../fixtures/kanban/machines/column-cards.ts");

    const { Cards } = await import("../../fixtures/kanban/domain/cards-server.ts");
    const { fakeCardEvents, kanbanFakes } = await import("../../fixtures/kanban/server/fakes.ts");

    const todo = columnOf("roadmap", "todo");

    return {
      Cards,
      fakeCardEvents,
      story: Story.app(kanbanCardsSetup, {
        id,
        fixtures: kanbanFakes,
        runRules,
      })
        .world(Cards.seed({ board: "roadmap", column: "todo", count: 120 }))
        .ensure(todo)
        .send(todo, ColumnCards.E.LoadMore())
        .send(todo, ColumnCards.E.LoadMore())
        .world(fakeCardEvents.live({ board: "roadmap" }, { proof: "ok" })),
    };
  };

  it("ResponseKindTable (own answer): a page loading records the store never saw does not rebuild its own chain", async () => {
    const { Story } = await import("../../src/host/testing/index.ts");
    const { runRules } = await import("../../fixtures/rules.ts");
    const { kanbanSetup } = await import("../../fixtures/kanban/app.ts");

    const { columnOf, ColumnCards } =
      await import("../../fixtures/kanban/machines/column-cards.ts");

    const { Cards } = await import("../../fixtures/kanban/domain/cards-server.ts");
    const { kanbanFakes } = await import("../../fixtures/kanban/server/fakes.ts");

    const todo = columnOf("roadmap", "todo");

    const run = await Story.app(kanbanSetup, {
      id: "kanban/page-load-own-chain",
      fixtures: kanbanFakes,
      runRules,
    })
      .world(Cards.seed({ board: "roadmap", column: "todo", count: 120 }))
      .ensure(todo)
      .checkpoint("one-page")
      .send(todo, ColumnCards.E.LoadMore())
      .checkpoint("two-pages")
      .run();

    expect(run.checkpoints["two-pages"].read(Cards.list).length).toBe(
      run.checkpoints["one-page"].read(Cards.list).length + 1,
    );
  });

  it("RepairChainTable (Running paged, matching change): a change before page P lands restarts the rebuild from page 1, the old chain served stale meanwhile", async () => {
    const { Cards, fakeCardEvents, story } = await pagedStory("kanban/rebuild-restarts");

    const run = await story
      .world(Cards.list.hold({ times: 4 }))
      .world(
        fakeCardEvents.emit(
          { board: "roadmap" },
          { seq: 300, cardId: "roadmap-todo-5", column: "done" },
        ),
      )
      .world(Cards.list.release())
      .world(
        fakeCardEvents.emit(
          { board: "roadmap" },
          { seq: 301, cardId: "roadmap-todo-6", column: "done" },
        ),
      )
      .world(Cards.list.release(), Cards.list.release(), Cards.list.release())
      .checkpoint("rebuilt")
      .run();

    const after = (await listCalls(run.checkpoints.rebuilt)).slice(3).map((c) => c.input.cursor);

    expect(after.slice(-3)).toEqual([null, "50", "100"]);
    expect(after.filter((c) => c === null)).toHaveLength(2);
  });

  it("RepairChainTable (Running, page fails): the previous chain stays, stale with the failure", async () => {
    const { Card } = await import("../../fixtures/kanban/domain/card.ts");
    const { Cards, fakeCardEvents, story } = await pagedStory("kanban/rebuild-fails");

    const run = await story
      .world(Cards.list.hold())
      .world(
        fakeCardEvents.emit(
          { board: "roadmap" },
          { seq: 300, cardId: "roadmap-todo-5", column: "done" },
        ),
      )
      .world(Cards.list.drop())
      .world(Cards.list.release())
      .checkpoint("failed")
      .run();

    expect(run.checkpoints.failed.entity(Card, { id: "roadmap-todo-60" })).toEqual(
      expect.objectContaining({ column: "todo" }),
    );
  });

  it("RepairChainTable (Running, page fails, change due): a matching change waiting on a failed page still rebuilds from page 1", async () => {
    const { Cards, fakeCardEvents, story } = await pagedStory("kanban/rebuild-fails-then-restarts");

    const run = await story
      .world(Cards.list.hold())
      .world(
        fakeCardEvents.emit(
          { board: "roadmap" },
          { seq: 300, cardId: "roadmap-todo-5", column: "done" },
        ),
      )
      .world(
        fakeCardEvents.emit(
          { board: "roadmap" },
          { seq: 301, cardId: "roadmap-todo-6", column: "done" },
        ),
      )
      .world(Cards.list.lose())
      .checkpoint("rebuilt")
      .run();

    expect((await listCalls(run.checkpoints.rebuilt)).slice(3).map((c) => c.input.cursor)).toEqual([
      null,
      null,
      "50",
      "100",
    ]);
  });

  it("RepairChainTable (Running, interrupted page): a pagehide during the rebuild is no failure; it restarts from page 1 when the page resumes", async () => {
    const { Cards, fakeCardEvents, story } = await pagedStory("kanban/rebuild-pagehide");

    const run = await story
      .world(Cards.list.hold())
      .world(
        fakeCardEvents.emit(
          { board: "roadmap" },
          { seq: 300, cardId: "roadmap-todo-5", column: "done" },
        ),
      )
      .hide({ persisted: true })
      .show({ persisted: true })
      .checkpoint("resumed")
      .run();

    expect((await listCalls(run.checkpoints.resumed)).slice(3).map((c) => c.input.cursor)).toEqual([
      null,
      null,
      "50",
      "100",
    ]);
  });

  it("RepairChainTable (Running, last subscriber leaves): a repair whose answer loses its last subscriber ends and frees its slot for a waiting repair", async () => {
    const { ledgerStory, teller, Teller, LedgerServer, fakeFeed } = await import("./ledger.ts");

    const tellers = Array.from({ length: 8 }, (_, i) => i);

    const watching = tellers.reduce(
      (s, i) =>
        s
          .ensure(teller(`t${String(i)}`))
          .send(teller(`t${String(i)}`), Teller.E.Watch({ branch: "north", min: i })),
      ledgerStory("ledger/repair-leaves"),
    );

    const run = await watching
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(LedgerServer.branch.hold({ times: 6 }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 3, id: "a", balance: 101, version: 3 },
        ),
      )
      .checkpoint("four-running")
      .dispose(teller("t0"), { how: "forget" })
      .dispose(teller("t1"), { how: "forget" })
      .checkpoint("two-left")
      .run();

    expect(run.checkpoints["four-running"].read(LedgerServer.branch).length).toBe(8 + 4);
    expect(run.checkpoints["two-left"].read(LedgerServer.branch).length).toBe(8 + 6);
  });

  it("RepairChainTable (Running, due again): a second change while a repair runs leaves one trailing refetch, never two in flight", async () => {
    const { ledgerStory, teller, Teller, LedgerServer, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/trailing-refetch")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 60 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(LedgerServer.branch.hold({ times: 2 }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 3, id: "b", balance: 70, version: 3 },
        ),
      )
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 4, id: "b", balance: 40, version: 4 },
        ),
      )
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 5, id: "b", balance: 80, version: 5 },
        ),
      )
      .checkpoint("one-running")
      .world(LedgerServer.branch.release())
      .checkpoint("trailing")
      .run();

    expect(run.checkpoints["one-running"].read(LedgerServer.branch).length).toBe(2);
    expect(run.checkpoints.trailing.read(LedgerServer.branch).length).toBe(3);
  });

  it("RepairChainTable (Running paged, early settle): page k < P answering nextCursor null settles the chain at k and drops the pages after it", async () => {
    const { Cards, fakeCardEvents, story } = await pagedStory("kanban/rebuild-early-settle");

    const run = await story
      .world(Cards.truncate({ board: "roadmap", column: "todo", keep: 50 }))
      .world(
        fakeCardEvents.emit(
          { board: "roadmap" },
          { seq: 400, cardId: "roadmap-todo-5", column: "done" },
        ),
      )
      .checkpoint("settled")
      .run();

    expect((await listCalls(run.checkpoints.settled)).slice(3).map((c) => c.input.cursor)).toEqual([
      null,
    ]);
  });
});

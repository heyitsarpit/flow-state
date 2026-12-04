import { Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import * as Root from "../../src/index.ts";
import { definition, Flow, machine, resource, transaction } from "../../src/index.ts";
import type { Cut } from "../../src/host/testing/index.ts";

// Public types of the entity store (EntityStore R12, I16, T11; @convention.public-types PT1-PT8).
// Each `@ts-expect-error` names the rule its line breaks; beside it the correct use of the same
// word is pinned exactly, so a wrong line cannot pass because the type became `never` or `any`.

const CardFields = {
  id: Schema.String,
  board: Schema.String,
  column: Schema.String,
  title: Schema.String,
  position: Schema.Number,
  revision: Schema.Number,
};

type CardRow = {
  readonly id: string;
  readonly board: string;
  readonly column: string;
  readonly title: string;
  readonly position: number;
  readonly revision: number;
};

const CardPage = Schema.Struct({
  cards: Schema.Array(Schema.Struct(CardFields)),
  nextCursor: Schema.NullOr(Schema.String),
});

const page = resource({
  id: "Types/cards",
  input: { board: Schema.String, column: Schema.String, cursor: Schema.NullOr(Schema.String) },
  output: CardPage,
  key: ["board", "column", "cursor"],
  services: [],
  staleTime: 0,
  gcTime: 0,
  lookup: () => Schema.decodeUnknownEffect(CardPage)({}),
});

const move = transaction({
  id: "Types/move",
  input: { card: Schema.String, to: Schema.String },
  key: ["card"],
  concurrency: "latest",
  services: [],
  commit: () => Schema.decodeUnknownEffect(Schema.Struct({}))({}),
});

const Card = Root.entity({
  id: "Types/Card",
  fields: CardFields,
  primaryKey: "id",
  version: "revision",
});

const cardOrder = Card.order((card, { asc }) => [asc(card.position), asc(card.id)]);

const Cards = Root.domain("Types", {
  cards: Root.read(page)
    .list(Card, ({ output }) => output.cards)
    .where(({ record, input }) =>
      Root.and(Root.eq(record.board, input.board), Root.eq(record.column, input.column)),
    )
    .orderBy(cardOrder)
    .pagedBy("cursor", ({ output }) => output.nextCursor),
  move: Root.write(move)
    .one(Card)
    .predicts(({ input }) => Card.patch({ id: input.card }, { column: input.to })),
});

describe("entity (EntityStore R12, T11; acceptance's snippet)", () => {
  it("PT3: `entity({ id, fields, primaryKey })` gives a Record Schema whose Type types a helper with no annotation", () => {
    const Snippet = Root.entity({
      id: "Kanban/Card",
      fields: { id: Schema.String, title: Schema.String },
      primaryKey: "id",
    });

    const cardTitle = (card: typeof Snippet.Record.Type) => card.title;

    expectTypeOf(cardTitle).parameter(0).not.toBeAny();
    expectTypeOf(cardTitle)
      .parameter(0)
      .toEqualTypeOf<{ readonly id: string; readonly title: string }>();
    expectTypeOf(cardTitle).returns.toEqualTypeOf<string>();
    expectTypeOf(Snippet.id).toEqualTypeOf<"Kanban/Card">();
    expectTypeOf(Snippet.primaryKey).toEqualTypeOf<readonly ["id"]>();
  });

  it("PT1, PT2: primaryKey and version are keys of fields; the version may not be the key or a string", () => {
    expectTypeOf<typeof Card.Key.Type>().toEqualTypeOf<{ readonly id: string }>();
    expectTypeOf<typeof Card.Record.Type>().toEqualTypeOf<CardRow>();
    expectTypeOf<Root.RecordOf<typeof Card>>().toEqualTypeOf<CardRow>();
    expectTypeOf(Card).toExtend<Root.AnyEntity>();

    expectTypeOf(
      Root.entity({
        id: "Types/Pair",
        fields: { a: Schema.String, b: Schema.String, n: Schema.Number },
        primaryKey: ["a", "b"],
        version: "n",
      }).Key.Type,
    ).toEqualTypeOf<{ readonly a: string; readonly b: string }>();

    // @ts-expect-error EntityStore R12: primaryKey must name a field
    Root.entity({ id: "Bad/1", fields: CardFields, primaryKey: "nope" });
    // @ts-expect-error EntityStore R12: version must name a field
    Root.entity({ id: "Bad/2", fields: CardFields, primaryKey: "id", version: "nope" });
    // @ts-expect-error EntityStore R12: the version may not be the primary key
    Root.entity({ id: "Bad/3", fields: CardFields, primaryKey: "id", version: "id" });
    // @ts-expect-error EntityStore R11: a string version is refused (InvalidVersionField)
    Root.entity({ id: "Bad/4", fields: CardFields, primaryKey: "id", version: "title" });
    const Mixed = { id: Schema.String, v: Schema.Union([Schema.Number, Schema.String]) };

    // @ts-expect-error EntityStore R11: a version that takes a string is refused (InvalidVersionField)
    Root.entity({ id: "Bad/6", fields: Mixed, primaryKey: "id", version: "v" });
    // @ts-expect-error EntityStore R12: an unknown config key is refused
    Root.entity({ id: "Bad/5", fields: CardFields, primaryKey: "id", gcTime: "5 minutes" });
  });

  it("Q4, PT3: Entity.order types a shared helper as Entity.Order.Type; an incomplete tail or a version in the order is refused", () => {
    expectTypeOf(cardOrder).not.toBeAny();
    expectTypeOf(cardOrder).toEqualTypeOf<typeof Card.Order.Type>();
    expectTypeOf(cardOrder).toEqualTypeOf<Root.EntityOrder<"Types/Card">>();
    expectTypeOf(
      Card.order((card, { desc }) => [desc(card.position), desc(card.id)]),
    ).toEqualTypeOf<Root.EntityOrder<"Types/Card">>();
    expectTypeOf(Card.order((card) => [Root.asc(card.position), Root.desc(card.id)])).toEqualTypeOf<
      Root.EntityOrder<"Types/Card">
    >();

    // @ts-expect-error EntityStore R7: IncompleteOrderTail via root asc without primary key
    Card.order((card) => [Root.asc(card.position)]);

    // @ts-expect-error EntityStore R7: IncompleteOrderTail, the primary key is missing at the tail
    Card.order((card, { asc }) => [asc(card.position)]);
    // @ts-expect-error EntityStore R7: VersionInOrder
    Card.order((card, { asc }) => [asc(card.revision), asc(card.id)]);
    // @ts-expect-error EntityStore R7: WrongKind, a string field outside the key orders by the server's collation
    Card.order((card, { asc }) => [asc(card.title), asc(card.id)]);
  });

  it("PT1: patch, delete and delta take the key type; a version cannot be patched; a delta without its version is a type error", () => {
    expectTypeOf(Card.patch({ id: "c1" }, { title: "Updated" })).toEqualTypeOf<
      Root.PatchInstruction<"Types/Card">
    >();
    expectTypeOf(Card.delete({ id: "c1" }, { version: 3 })).toEqualTypeOf<
      Root.DeleteInstruction<"Types/Card">
    >();
    expectTypeOf(Card.delta({ id: "c1" }, { title: "Pushed", revision: 3 })).toEqualTypeOf<
      Root.ListenInstruction<"Types/Card">
    >();
    expectTypeOf(
      Card.row({ id: "c1", board: "b", column: "todo", title: "t", position: 1, revision: 3 }),
    ).toEqualTypeOf<Root.ListenInstruction<"Types/Card">>();

    // @ts-expect-error EntityStore R12: VersionInPatch
    void Card.patch({ id: "c1" }, { revision: 2 });
    // @ts-expect-error EntityStore R12: an extra field in a fresh key literal
    void Card.patch({ id: "c1", extra: 1 }, { title: "Bad" });
    // @ts-expect-error EntityStore R12: a patched field keeps its type
    void Card.patch({ id: "c1" }, { position: "first" });
    // @ts-expect-error EntityStore R10: a delta needs its version (VersionRequiredOnDelta at runtime)
    void Card.delta({ id: "c1" }, { title: "Pushed" });
    // @ts-expect-error EntityStore R4: a confirmed delete's version has the version field's type
    void Card.delete({ id: "c1" }, { version: "3" });
  });

  it("R6: a patch's field function reads the record beneath and the write's input, both typed", () => {
    Root.write(move)
      .one(Card)
      .predicts(({ input }) => {
        expectTypeOf(
          Card.patch<typeof input>({ id: input.card }, { title: (beneath) => beneath.title }),
        ).toEqualTypeOf<
          Root.PatchInstruction<"Types/Card", { readonly card: string; readonly to: string }>
        >();

        return Card.patch(
          { id: input.card },
          {
            title: (beneath, given) => {
              expectTypeOf(beneath).toEqualTypeOf<CardRow>();
              expectTypeOf(given).toEqualTypeOf<{ readonly card: string; readonly to: string }>();

              return `${beneath.title}${given.to}`;
            },
          },
        );
      });

    Root.write(move)
      .one(Card)
      .predicts(({ input }) => {
        expectTypeOf(Card.patch({ id: input.card }, { title: "t" })).toEqualTypeOf<
          Root.PatchInstruction<"Types/Card">
        >();

        // @ts-expect-error EntityStore R6: the write's input has no field `missing`
        return Card.patch({ id: input.card }, { title: (_beneath, given) => given.missing });
      });
  });
});

describe("domain and its machine handles (EntityStore R12, Q5, T11)", () => {
  it("Q5, PT4: operations binds Domain.outcomes beside plain operations; O.Domain.entry types like an operation handle; call-site optimistic is refused", () => {
    const Def = definition({
      id: "Types/Mover",
      states: ["IDLE"],
      events: { Move: { card: Schema.String, to: Schema.String } },
      internalEvents: { Moved: {}, Unsure: Flow.uncertain({}) },
      memory: { n: Flow.initial(Schema.Number, 0) },
      operations: ({ E }) => ({
        Cards: Cards.outcomes({
          move: { success: E.Moved, failure: { SchemaError: Flow.ignore }, unknown: E.Unsure },
        }),
      }),
    });

    machine(Def, ({ S, O }) => {
      expectTypeOf<ReturnType<Parameters<typeof O.Cards.move.commit>[0]>>().toEqualTypeOf<{
        readonly card: string;
        readonly to: string;
      }>();

      return {
        default: S.IDLE,
        on: { Move: { actions: [O.Cards.move.commit(({ event }) => event)] } },
      };
    });

    machine(Def, ({ S, O }) => {
      expectTypeOf<ReturnType<Parameters<typeof O.Cards.move.commit>[0]>>().toEqualTypeOf<{
        readonly card: string;
        readonly to: string;
      }>();
      expectTypeOf<Parameters<typeof O.Cards.move.commit>["length"]>().toEqualTypeOf<1>();

      // @ts-expect-error EntityStore R12: the commit's input is the contract's; `to` is missing
      void O.Cards.move.commit(() => ({ card: "c1", too: "done" }));
      // @ts-expect-error EntityStore R12: CallSiteOptimisticOnDomain
      void O.Cards.move.commit(() => ({ card: "c1", to: "done" }), { optimistic: () => [] });

      return { default: S.IDLE };
    });

    expectTypeOf(
      Cards.outcomes({
        move: { success: Flow.ignore, failure: { SchemaError: Flow.ignore }, unknown: Flow.ignore },
      }).domain,
    ).toEqualTypeOf<string>();

    // @ts-expect-error EntityStore R12: Domain.outcomes names only the domain's entries
    void Cards.outcomes({ moov: { success: Flow.ignore, failure: {}, unknown: Flow.ignore } });
  });

  it("R13, PT4: a paged list's snapshot reader and `more` take the input without the cursor", () => {
    const reader = (snapshot: Root.Snapshot) => {
      expectTypeOf(Cards.cards.get(snapshot, { board: "b", column: "todo" })).toEqualTypeOf<
        Root.AnswerView<CardRow> | undefined
      >();

      // @ts-expect-error EntityStore R13: the cursor names a page, not the answer
      return Cards.cards.get(snapshot, { board: "b", cursor: null });
    };

    expectTypeOf(reader).returns.toEqualTypeOf<Root.AnswerView<CardRow> | undefined>();
  });

  it("R7: a list read must use every input in where, orderBy, pagedBy, ignoring or serverMatches (UncoveredReadInput)", () => {
    expectTypeOf(
      Root.domain("Good", {
        cards: Root.read(page)
          .list(Card, ({ output }) => output.cards)
          .where(({ record, input }) => Root.eq(record.board, input.board))
          .ignoring(["column", "cursor"]),
      }).id,
    ).toEqualTypeOf<"Good">();

    // @ts-expect-error EntityStore R7: UncoveredReadInput, `column` is used nowhere
    Root.domain("Bad", {
      cards: Root.read(page)
        .list(Card, ({ output }) => output.cards)
        .where(({ record, input }) => Root.eq(record.board, input.board)),
    });
  });
});

describe("contracts a domain entry takes (EntityStore R7, R10, PT4)", () => {
  it("read takes a resource, write a transaction, listen a stream that delivers every item", () => {
    expectTypeOf(Root.read(page).one(Card).kind).toEqualTypeOf<"one">();
    expectTypeOf(Root.write(move).verb).toEqualTypeOf<"write">();

    // @ts-expect-error EntityStore R7: a read is declared over a resource
    void Root.read(move);
    // @ts-expect-error EntityStore R6: a write is declared over a transaction
    void Root.write(page);
  });
});

describe("snapshot reads and the Story checkpoint (EntityStore R13, I16, I18, T11)", () => {
  it("Entity.get types the picked fields with their status sets; cp.entity reads a cut the same way", () => {
    const read = (snapshot: Root.Snapshot) => {
      expectTypeOf(Card.get(snapshot, { id: "c1" }, ["title", "column"])).toEqualTypeOf<
        | Root.EntityView<typeof CardFields, readonly ["id"], readonly ["title", "column"]>
        | Root.EntityDeleted
        | undefined
      >();

      // @ts-expect-error EntityStore R13: a pick names fields of the entity
      return Card.get(snapshot, { id: "c1" }, ["owner"]);
    };

    expectTypeOf(read).parameter(0).toEqualTypeOf<Root.Snapshot>();

    const atCut = (cut: Cut) => {
      expectTypeOf(cut.entity(Card, { id: "c1" })).toEqualTypeOf<
        | Root.EntityView<
            typeof CardFields,
            readonly ["id"],
            ReadonlyArray<"id" | "board" | "column" | "title" | "position" | "revision">
          >
        | Root.EntityDeleted
        | undefined
      >();

      // @ts-expect-error EntityStore R13: a checkpoint read takes the entity's key
      return cut.entity(Card, { card: "c1" });
    };

    expectTypeOf(atCut).parameter(0).toEqualTypeOf<Cut>();
  });

  it("I16: RuntimeDefaults gains repairSlots, forcedRepairMaxAsks and entityGcTime", () => {
    expectTypeOf(Root.RuntimeDefaults.repairSlots).toEqualTypeOf<4>();
    expectTypeOf(Root.RuntimeDefaults.forcedRepairMaxAsks).toEqualTypeOf<3>();

    // @ts-expect-error EntityStore R8: the default is named repairSlots
    void Root.RuntimeDefaults.repairSlot;
  });
});

describe("`.unordered()` and the new unknown reason (EntityStore Q7, Q8, PT7)", () => {
  it("Q8: `.unordered()` makes an unordered list; with `.orderBy` or on a `.one` read it is refused", () => {
    const listed = Root.read(page).list(Card, ({ output }) => output.cards);

    const filtered = listed.where(({ record, input }) =>
      Root.and(Root.eq(record.board, input.board), Root.eq(record.column, input.column)),
    );

    const unordered = filtered.unordered();

    expectTypeOf(unordered).toEqualTypeOf<
      Root.DomainReadEntry<string, typeof Card, typeof page, "unorderedList">
    >();

    expectTypeOf(filtered.orderBy(cardOrder).kind).toEqualTypeOf<"orderedList">();
    expectTypeOf(filtered.unaffectedBy(["position"]).kind).toEqualTypeOf<"serverRankedList">();
    expectTypeOf(Root.read(page).one(Card).kind).toEqualTypeOf<"one">();

    // @ts-expect-error EntityStore Q8: an ordered list cannot also be unordered
    void filtered.orderBy(cardOrder).unordered();
    // @ts-expect-error EntityStore Q8: a server-ranked narrowing cannot also be unordered
    void filtered.unaffectedBy(["position"]).unordered();
    // @ts-expect-error EntityStore Q8: a `.one` read has no order to drop
    void Root.read(page).one(Card).unordered();
  });

  it("Q7: Flow.Unknown gains Abandoned, a reason with no payload", () => {
    expectTypeOf<Extract<Root.Flow.Unknown, { readonly _tag: "Abandoned" }>>().toEqualTypeOf<{
      readonly _tag: "Abandoned";
    }>();
    expectTypeOf<Extract<Root.Flow.Unknown, { readonly _tag: "Abandonned" }>>().toBeNever();
  });
});

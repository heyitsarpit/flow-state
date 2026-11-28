/* oxlint-disable flow-state/paired-refusals, import/namespace, typescript/no-redundant-type-constituents -- limit pins: unbuilt entity-store words sit under build-lifted @ts-expect-error directives beside inverted refusals */
import { Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import * as Root from "../../src/index.ts";
import { definition, Flow, machine, resource, transaction } from "../../src/index.ts";
import type * as Testing from "../../src/host/testing/index.ts";
import type { Cut } from "../../src/host/testing/index.ts";

// Public types of the entity store (EntityStore R12, I16, T11; @convention.public-types PT1-PT8).
// Each positive pin sits under a build-lifted directive (`EntityStore builds ...; delete this line
// when it types`) that the build removes; each refusal is either a permanent `@ts-expect-error` on a
// line that calls an unbuilt word directly, or an `INVERTED:` comment the build turns into one.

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

const page = resource({
  id: "Types/cards",
  input: { board: Schema.String, column: Schema.String, cursor: Schema.NullOr(Schema.String) },
  output: Schema.Struct({
    cards: Schema.Array(Schema.Struct(CardFields)),
    nextCursor: Schema.NullOr(Schema.String),
  }),
  key: ["board", "column", "cursor"],
  services: [],
  staleTime: 0,
  gcTime: 0,
  lookup: () =>
    Schema.decodeUnknownEffect(
      Schema.Struct({
        cards: Schema.Array(Schema.Struct(CardFields)),
        nextCursor: Schema.NullOr(Schema.String),
      }),
    )({}),
});

const move = transaction({
  id: "Types/move",
  input: { card: Schema.String, to: Schema.String },
  key: ["card"],
  concurrency: "latest",
  services: [],
  commit: () => Schema.decodeUnknownEffect(Schema.Struct({}))({}),
});

describe("entity (EntityStore R12, T11; acceptance's snippet)", () => {
  it("PT3: `entity({ id, fields, primaryKey })` gives a Record Schema whose Type types a helper with no annotation", () => {
    // @ts-expect-error EntityStore builds entity; delete this line when it types
    const Card = Root.entity({
      id: "Kanban/Card",
      fields: { id: Schema.String, title: Schema.String },
      primaryKey: "id",
    });

    const cardTitle = (card: typeof Card.Record.Type) => card.title;

    // @ts-expect-error EntityStore builds Entity.Record; delete this line when it types
    expectTypeOf(cardTitle).parameter(0).not.toBeAny();
    expectTypeOf(cardTitle)
      .parameter(0)
      .toEqualTypeOf<{ readonly id: string; readonly title: string }>();
    expectTypeOf(cardTitle).returns.toEqualTypeOf<string>();
  });

  it("PT1, PT2: primaryKey and version are keys of fields; the version may not be the key or a string", () => {
    // @ts-expect-error EntityStore builds entity; delete this line when it types
    const Card = Root.entity({
      id: "Types/Card",
      fields: CardFields,
      primaryKey: "id",
      version: "revision",
    });

    // @ts-expect-error EntityStore builds Entity.Key; delete this line when it types
    expectTypeOf<typeof Card.Key.Type>().not.toBeAny();
    expectTypeOf<typeof Card.Key.Type>().toEqualTypeOf<{ readonly id: string }>();
    // @ts-expect-error EntityStore builds Entity.Record; delete this line when it types
    expectTypeOf<typeof Card.Record.Type>().not.toBeAny();
    expectTypeOf<typeof Card.Record.Type>().toEqualTypeOf<CardRow>();

    // @ts-expect-error EntityStore R12: primaryKey must name a field
    Root.entity({ id: "Bad/1", fields: CardFields, primaryKey: "nope" });
    // @ts-expect-error EntityStore R12: version must name a field
    Root.entity({ id: "Bad/2", fields: CardFields, primaryKey: "id", version: "nope" });
    // @ts-expect-error EntityStore R12: the version may not be the primary key
    Root.entity({ id: "Bad/3", fields: CardFields, primaryKey: "id", version: "id" });
    // @ts-expect-error EntityStore R11: a string version is refused (InvalidVersionField)
    Root.entity({ id: "Bad/4", fields: CardFields, primaryKey: "id", version: "title" });
    // @ts-expect-error EntityStore R12: an unknown config key is refused
    Root.entity({ id: "Bad/5", fields: CardFields, primaryKey: "id", gcTime: "5 minutes" });
  });

  it("Q4, PT6: Entity.order types a shared helper as Entity.Order.Type; an incomplete tail or a version in the order is refused", () => {
    // @ts-expect-error EntityStore builds entity; delete this line when it types
    const Card = Root.entity({
      id: "Types/Card",
      fields: CardFields,
      primaryKey: "id",
      version: "revision",
    });
    // @ts-expect-error EntityStore builds Entity.order; delete this line when it types

    const cardOrder = Card.order((card, { asc }) => [asc(card.position), asc(card.id)]);

    // @ts-expect-error EntityStore builds Entity.Order; delete this line when it types
    expectTypeOf(cardOrder).not.toBeAny();
    expectTypeOf(cardOrder).toEqualTypeOf<typeof Card.Order.Type>();

    // INVERTED: // @ts-expect-error EntityStore R7: IncompleteOrderTail, the primary key is missing at the tail
    // @ts-expect-error EntityStore builds Entity.order; delete this line when it types
    Card.order((card, { asc }) => [asc(card.position)]);
    // INVERTED: // @ts-expect-error EntityStore R7: VersionInOrder
    // @ts-expect-error EntityStore builds Entity.order; delete this line when it types
    Card.order((card, { asc }) => [asc(card.revision), asc(card.id)]);
  });

  it("PT5: patch, delete and delta take the key type; a version cannot be patched; a delta without its version is a type error", () => {
    // @ts-expect-error EntityStore builds entity; delete this line when it types
    const Card = Root.entity({
      id: "Types/Card",
      fields: CardFields,
      primaryKey: "id",
      version: "revision",
    });

    const patch = Card.patch({ id: "c1" }, { title: "Updated" });
    const deleted = Card.delete({ id: "c1" }, { version: 3 });
    const delta = Card.delta({ id: "c1" }, { title: "Pushed", revision: 3 });

    // @ts-expect-error EntityStore builds PatchInstruction; delete this line when it types
    expectTypeOf(patch).toEqualTypeOf<Root.PatchInstruction<"Types/Card">>();
    // @ts-expect-error EntityStore builds DeleteInstruction; delete this line when it types
    expectTypeOf(deleted).toEqualTypeOf<Root.DeleteInstruction<"Types/Card">>();
    // @ts-expect-error EntityStore builds ListenInstruction; delete this line when it types
    expectTypeOf(delta).toEqualTypeOf<Root.ListenInstruction<"Types/Card">>();

    // INVERTED: // @ts-expect-error EntityStore R12: VersionInPatch
    void Card.patch({ id: "c1" }, { revision: 2 });
    // INVERTED: // @ts-expect-error EntityStore R12: an extra field in a fresh key literal
    void Card.patch({ id: "c1", extra: 1 }, { title: "Bad" });
    // INVERTED: // @ts-expect-error EntityStore R10: a delta needs its version (VersionRequiredOnDelta at runtime)
    void Card.delta({ id: "c1" }, { title: "Pushed" });
  });
});

describe("domain and its machine handles (EntityStore R12, Q5, T11)", () => {
  it("Q5, PT4: operations binds Domain.outcomes beside plain operations; O.Domain.entry types like an operation handle; call-site optimistic is refused", () => {
    // @ts-expect-error EntityStore builds entity; delete this line when it types
    const Card = Root.entity({
      id: "Types/Card",
      fields: CardFields,
      primaryKey: "id",
      version: "revision",
    });
    // @ts-expect-error EntityStore builds Entity.order; delete this line when it types

    const cardOrder = Card.order((card, { asc }) => [asc(card.position), asc(card.id)]);

    // @ts-expect-error EntityStore builds domain; delete this line when it types
    const Cards = Root.domain("Types", {
      // @ts-expect-error EntityStore builds read; delete this line when it types
      cards: Root.read(page)
        // @ts-expect-error EntityStore builds read.list; delete this line when it types
        .list(Card, ({ output }) => output.cards)
        // @ts-expect-error EntityStore builds read.where; delete this line when it types
        .where(({ record, input }) =>
          // @ts-expect-error EntityStore builds and; delete this line when it types
          Root.and(Root.eq(record.board, input.board), Root.eq(record.column, input.column)),
        )
        .orderBy(cardOrder)
        // @ts-expect-error EntityStore builds read.pagedBy; delete this line when it types
        .pagedBy("cursor", ({ output }) => output.nextCursor),
      // @ts-expect-error EntityStore builds write; delete this line when it types
      move: Root.write(move)
        .one(Card)
        // @ts-expect-error EntityStore builds write.predicts; delete this line when it types
        .predicts(({ input }) => Card.patch({ id: input.card }, { column: input.to })),
    });

    const Def = definition({
      id: "Types/Mover",
      states: ["IDLE"],
      events: { Move: { card: Schema.String, to: Schema.String } },
      internalEvents: { Moved: {}, Unsure: Flow.uncertain({}) },
      memory: { n: Flow.initial(Schema.Number, 0) },
      operations: ({ E }) => ({
        Cards: Cards.outcomes({ move: { success: E.Moved, failure: {}, unknown: E.Unsure } }),
      }),
    });

    machine(Def, ({ S, O }) => ({
      default: S.IDLE,
      // @ts-expect-error EntityStore builds O.Domain.entry; delete this line when it types
      on: { Move: { actions: [O.Cards.move.commit(({ event }) => event)] } },
    }));

    machine(Def, ({ S, O }) => ({
      default: S.IDLE,
      // INVERTED: // @ts-expect-error EntityStore R12: CallSiteOptimisticOnDomain
      // @ts-expect-error EntityStore builds O.Domain.entry; delete this line when it types
      on: { Move: { actions: [O.Cards.move.commit(({ event }) => event, { optimistic: [] })] } },
    }));
  });

  it("PT8: a list read must use every input in where, orderBy, pagedBy, ignoring or serverMatches (UncoveredReadInput)", () => {
    // @ts-expect-error EntityStore builds entity; delete this line when it types
    const Card = Root.entity({
      id: "Types/Card",
      fields: CardFields,
      primaryKey: "id",
      version: "revision",
    });

    // @ts-expect-error EntityStore R7: UncoveredReadInput, `column` is used nowhere
    Root.domain("Bad", {
      // @ts-expect-error EntityStore builds read; delete this line when it types
      cards: Root.read(page)
        // @ts-expect-error EntityStore builds this word; delete this line when it types
        .list(Card, ({ output }) => output.cards)
        // @ts-expect-error EntityStore builds eq; delete this line when it types
        .where(({ record, input }) => Root.eq(record.board, input.board)),
    });
  });
});

describe("snapshot reads and the Story checkpoint (EntityStore R13, I16, I18, T11)", () => {
  it("Entity.get types the picked fields with their status sets; cp.entity reads a cut the same way", () => {
    // @ts-expect-error EntityStore builds entity; delete this line when it types
    const Card = Root.entity({
      id: "Types/Card",
      fields: CardFields,
      primaryKey: "id",
      version: "revision",
    });

    const read = (snapshot: Root.Snapshot) => Card.get(snapshot, { id: "c1" }, ["title", "column"]);

    expectTypeOf(read).returns.toEqualTypeOf<
      // @ts-expect-error EntityStore builds EntityView; delete this line when it types
      | Root.EntityView<typeof CardFields, readonly ["id"], readonly ["title", "column"]>
      // @ts-expect-error EntityStore builds EntityDeleted; delete this line when it types
      | Root.EntityDeleted
      | undefined
    >();

    const atCut = (cut: Cut) =>
      // @ts-expect-error EntityStore builds Cut.entity; delete this line when it types
      cut.entity(Card, { id: "c1" });

    // @ts-expect-error EntityStore builds Cut.entity; delete this line when it types
    expectTypeOf(atCut).returns.not.toBeAny();
  });

  it("I16: the new public words erase no type (census): RuntimeDefaults gains repairSlots, forcedRepairMaxAsks and entityGcTime", () => {
    // @ts-expect-error EntityStore builds RuntimeDefaults.repairSlots; delete this line when it types
    expectTypeOf(Root.RuntimeDefaults.repairSlots).toEqualTypeOf<4>();
    // @ts-expect-error EntityStore builds RuntimeDefaults.forcedRepairMaxAsks; delete this line when it types
    expectTypeOf(Root.RuntimeDefaults.forcedRepairMaxAsks).toEqualTypeOf<3>();
  });
});

describe("`.unordered()` and the new unknown reason (EntityStore Q7, Q8, PT7)", () => {
  it("Q8: `.unordered()` makes an unordered list; with `.orderBy` or on a `.one` read it is refused", () => {
    // @ts-expect-error EntityStore builds entity; delete this line when it types
    const Card = Root.entity({
      id: "Types/Card",
      fields: CardFields,
      primaryKey: "id",
      version: "revision",
    });

    // @ts-expect-error EntityStore builds Entity.order; delete this line when it types
    const cardOrder = Card.order((card, { asc }) => [asc(card.position), asc(card.id)]);

    // @ts-expect-error EntityStore builds read; delete this line when it types
    const listed = Root.read(page).list(Card, ({ output }) => output.cards);

    // @ts-expect-error EntityStore builds read.where; delete this line when it types
    const filtered = listed.where(({ record, input }) =>
      // @ts-expect-error EntityStore builds and; delete this line when it types
      Root.and(Root.eq(record.board, input.board), Root.eq(record.column, input.column)),
    );

    const unordered = filtered.unordered();

    expectTypeOf(unordered).toEqualTypeOf<
      // @ts-expect-error EntityStore builds DomainReadEntry; delete this line when it types
      Root.DomainReadEntry<"Types/cards", "Types/Card", typeof page, "unorderedList">
    >();
    // @ts-expect-error EntityStore builds read.unordered; delete this line when it types
    expectTypeOf(unordered).not.toBeAny();

    // INVERTED: // @ts-expect-error EntityStore Q8: an ordered list cannot also be unordered
    void filtered.orderBy(cardOrder).unordered();
    // INVERTED: // @ts-expect-error EntityStore Q8: a server-ranked narrowing cannot also be unordered
    void filtered.unaffectedBy(["position"]).unordered();
    // INVERTED: // @ts-expect-error EntityStore Q8: a `.one` read has no order to drop
    // @ts-expect-error EntityStore builds read; delete this line when it types
    void Root.read(page).one(Card).unordered();
  });

  it("Q7: Flow.Unknown gains Abandoned, a reason with no payload", () => {
    // @ts-expect-error EntityStore builds unknown { Abandoned }; delete this line when it types
    expectTypeOf<Extract<Root.Flow.Unknown, { readonly _tag: "Abandoned" }>>().not.toBeNever();
    // @ts-expect-error EntityStore builds unknown { Abandoned }; delete this line when it types
    expectTypeOf<Extract<Root.Flow.Unknown, { readonly _tag: "Abandoned" }>>().toEqualTypeOf<{
      readonly _tag: "Abandoned";
    }>();
  });
});

describe("domain property tests (EntityStore R13, T11; Plan EntityDomains O4)", () => {
  it("domainPropertyOptions gives the options propertyTest takes, erasing no type", () => {
    // @ts-expect-error EntityStore builds domainPropertyOptions; delete this line when it types
    expectTypeOf<typeof Testing.domainPropertyOptions>().not.toBeAny();
    expectTypeOf<
      // @ts-expect-error EntityStore builds domainPropertyOptions; delete this line when it types
      ReturnType<typeof Testing.domainPropertyOptions>
    >().toExtend<Parameters<typeof Testing.propertyTest>[1]>();
  });
});

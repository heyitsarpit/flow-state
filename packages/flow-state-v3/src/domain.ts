import { Option, Predicate } from "effect";
import type { BoundInternals } from "./contract-types.ts";
import type { Values } from "./core/compiled-slots.ts";
import {
  type DomainEntry as CoreEntry,
  DomainEntry,
  type EntityMeta,
  type Instruction,
  Operand,
  type OrderSpec,
  type ReadKind,
  Where,
} from "./core/entity-meta.ts";
import { entityReaderOf } from "./core/entity-snapshot.ts";
import type {
  AnyDomainEntry,
  BoundEntries,
  Domain,
  DomainBinding,
  DomainEndings,
  DomainListenEntry,
  DomainWriteEntry,
  InputsOf,
  ListenContract,
  ReadContract,
  ReadStart,
  UncoveredReads,
  WhereExpr,
  WriteContract,
} from "./domain-types.ts";
import { builder, door, entry } from "./entry.ts";
import { slot } from "./handles.ts";
import { fieldRefsOf, inputRefsOf, isFieldRef, isInputRef } from "./entity.ts";
import { flowError, invalid, raise } from "./error.ts";
import { Flow } from "./flow.ts";
import { internalsOf, isMade, made, ownerOf } from "./made.ts";

export type * from "./domain-types.ts";

// FLOW_STATE_ALLOW_UNKNOWN: a contract, entity or callback a builder was handed, read by its card.
type Held = unknown;

// A condition's data, kept off the face under this key: a thunk that reads the combinator's
// arguments only when a domain reads the condition.
const WHERE = Symbol.for("flow-state/Where");

// An entry's data, kept off the face under this key.
const ENTRY = Symbol.for("flow-state/DomainEntry");

const lazy = <U extends string>(make: () => Where) => ({ [WHERE]: make }) as never as WhereExpr<U>;

// FLOW_STATE_ALLOW_UNKNOWN: any value a combinator was handed as a condition.
const conditionOf = (value: unknown): Option.Option<Where> =>
  Predicate.hasProperty(value, WHERE) && Predicate.isFunction(value[WHERE])
    ? Option.some(value[WHERE]() as Where)
    : Option.none<Where>();

// FLOW_STATE_ALLOW_UNKNOWN: an operand: a field ref, an input ref or a constant.
const operandOf = (value: unknown) => {
  if (isFieldRef(value)) return Operand.Field({ field: value.field });

  if (isInputRef(value)) return Operand.Input({ name: value.input });

  return Operand.Constant({ value });
};

// FLOW_STATE_ALLOW_UNKNOWN: the conditions a combinator was handed.
const termsOf = (terms: ReadonlyArray<unknown>) =>
  terms.flatMap((t) => Option.toArray(conditionOf(t)));

type UsesOf<T extends ReadonlyArray<WhereExpr>> =
  T[number] extends WhereExpr<infer U> ? U : never;

/**
 * All of the conditions hold.
 */
export const and = builder("and", <const T extends ReadonlyArray<WhereExpr>>(...terms: T) =>
  lazy<UsesOf<T>>(() => Where.And({ terms: termsOf(terms) })),
);

/**
 * Any of the conditions holds.
 */
export const or = builder("or", <const T extends ReadonlyArray<WhereExpr>>(...terms: T) =>
  lazy<UsesOf<T>>(() => Where.Or({ terms: termsOf(terms) })),
);

/**
 * The condition does not hold.
 */
export const not = builder("not", <U extends string>(term: WhereExpr<U>) =>
  lazy<U>(() =>
    Where.Not({ term: Option.getOrElse(conditionOf(term), () => Where.And({ terms: [] })) }),
  ),
);

const compare =
  (op: "eq" | "gt" | "gte" | "lt" | "lte") =>
  <A, B>(left: A, right: B) =>
    lazy<InputsOf<A> | InputsOf<B>>(() =>
      Where.Compare({ op, left: operandOf(left), right: operandOf(right) }),
    );

/**
 * The operands are equal.
 */
export const eq = builder("eq", compare("eq"));

/**
 * The left operand is greater.
 */
export const gt = builder("gt", compare("gt"));

/**
 * The left operand is greater or equal.
 */
export const gte = builder("gte", compare("gte"));

/**
 * The left operand is less.
 */
export const lt = builder("lt", compare("lt"));

/**
 * The left operand is less or equal.
 */
export const lte = builder("lte", compare("lte"));

/**
 * The operand is one of a list.
 */
export const oneOf = builder("oneOf", <A, B>(left: A, values: B) =>
  lazy<InputsOf<A> | InputsOf<B>>(() =>
    Where.OneOf({ left: operandOf(left), values: operandOf(values) }),
  ),
);

/**
 * The list operand contains the value.
 */
export const contains = builder("contains", <A, B>(left: A, value: B) =>
  lazy<InputsOf<A> | InputsOf<B>>(() =>
    Where.Contains({ left: operandOf(left), value: operandOf(value) }),
  ),
);

/**
 * The operand lies between two bounds, both included.
 */
export const between = builder("between", <A, B, C>(left: A, low: B, high: C) =>
  lazy<InputsOf<A> | InputsOf<B> | InputsOf<C>>(() =>
    Where.Between({ left: operandOf(left), low: operandOf(low), high: operandOf(high) }),
  ),
);

/**
 * The range operand overlaps two bounds.
 */
export const overlaps = builder("overlaps", <A, B, C>(left: A, low: B, high: C) =>
  lazy<InputsOf<A> | InputsOf<B> | InputsOf<C>>(() =>
    Where.Overlaps({ left: operandOf(left), low: operandOf(low), high: operandOf(high) }),
  ),
);

/**
 * The operand is null.
 */
export const isNull = builder("isNull", <A>(left: A) =>
  lazy<InputsOf<A>>(() => Where.IsNull({ left: operandOf(left) })),
);

/**
 * The server decides: the store never rules the record in or out on this term.
 */
export const serverMatches = builder("serverMatches", <A>(input: A) =>
  lazy<InputsOf<A>>(() => Where.ServerMatches({ input: operandOf(input) })),
);

// An entry being built, as data the domain reads.
type ReadDraft = {
  readonly verb: "read";
  readonly contract: Held;
  readonly entity: EntityMeta;
  readonly kind: ReadKind;
  readonly records: (context: { output: Held; input: Values }) => ReadonlyArray<Values>;
  readonly where: Option.Option<Where>;
  readonly order: Option.Option<OrderSpec>;
  readonly pagedBy: Option.Option<{
    readonly field: string;
    readonly next: (context: { output: Held; input: Values }) => Held;
  }>;
  readonly byKey: Option.Option<(context: { input: Values }) => Values>;
  readonly gone: Option.Option<string>;
  readonly unaffectedBy: ReadonlyArray<string>;
  readonly ignoring: ReadonlyArray<string>;
  readonly derivedFrom: ReadonlyArray<string>;
};

type WriteDraft = {
  readonly verb: "write";
  readonly contract: Held;
  readonly output: Option.Option<{
    readonly entity: EntityMeta;
    readonly records: (context: { output: Held; input: Values }) => ReadonlyArray<Values>;
  }>;
  readonly predicts: Option.Option<(context: { input: Values }) => Held>;
  readonly confirms: Option.Option<(context: { input: Values; output: Held }) => Held>;
};

type ListenDraft = {
  readonly verb: "listen";
  readonly contract: Held;
  readonly entities: ReadonlyArray<EntityMeta>;
  readonly map: Option.Option<(item: Held) => Held>;
  readonly covers: Option.Option<(refs: { record: Values; input: Values }) => Held>;
};

type Draft = ReadDraft | WriteDraft | ListenDraft;

const metaOf = (value: Held) => internalsOf<EntityMeta>("entity", value as never);

const contractCardOf = (value: Held) =>
  internalsOf<{
    readonly id: string;
    readonly key: ReadonlyArray<string>;
    readonly input: { readonly fields: Readonly<Record<string, Held>> };
    readonly internals?: BoundInternals;
  }>("contract", value as never);

const contractIdOf = (value: Held) =>
  Predicate.hasProperty(value, "id") && Predicate.isString(value.id) ? value.id : "";

const inputNamesOf = (value: Held) =>
  Predicate.hasProperty(value, "input") &&
  Predicate.hasProperty(value.input, "fields") &&
  Predicate.isObject(value.input.fields)
    ? Object.keys(value.input.fields)
    : [];

const asList = (value: Held) => (Array.isArray(value) ? value : [value]) as ReadonlyArray<Values>;

const draftFace = (draft: Draft): Held => {
  if (draft.verb === "read") return readFace(draft);

  if (draft.verb === "write") return writeFace(draft);

  return listenFace(draft);
};

const readFace = (draft: ReadDraft) => {
  const next = (patch: Partial<ReadDraft>) => readFace({ ...draft, ...patch });

  const condition = (fn: (refs: { record: Values; input: Values }) => Held) =>
    conditionOf(
      fn({
        record: fieldRefsOf(draft.entity.fields),
        input: inputRefsOf(inputNamesOf(draft.contract)),
      }),
    );

  return made(
    "domainEntry",
    ENTRY,
    {
      verb: "read" as const,
      kind: draft.kind,
      byKey: builder("read.byKey", (key: (context: { input: Values }) => Values) =>
        next({ byKey: Option.some(key) }),
      ),
      gone: builder("read.gone", (tag: string) => next({ gone: Option.some(tag) })),
      where: entry("read.where", (fn: (refs: { record: Values; input: Values }) => Held) =>
        next({ where: condition(fn) }),
      ),
      orderBy: entry("read.orderBy", (order: OrderSpec) =>
        next({
          kind: "orderedList",
          order: Option.some({ entity: order.entity, terms: order.terms }),
        }),
      ),
      pagedBy: builder(
        "read.pagedBy",
        (field: string, nextCursor: (context: { output: Held; input: Values }) => Held) =>
          next({ pagedBy: Option.some({ field, next: nextCursor }) }),
      ),
      unordered: builder("read.unordered", () => next({ kind: "unorderedList" })),
      unaffectedBy: builder("read.unaffectedBy", (fields: ReadonlyArray<string>) =>
        next({ unaffectedBy: fields }),
      ),
      ignoring: builder("read.ignoring", (inputs: ReadonlyArray<string>) =>
        next({ ignoring: inputs }),
      ),
    },
    draft,
  );
};

const writeFace = (draft: WriteDraft) => {
  const next = (patch: Partial<WriteDraft>) => writeFace({ ...draft, ...patch });

  return made(
    "domainEntry",
    ENTRY,
    {
      verb: "write" as const,
      one: builder("write.one", (entity: Held) =>
        next({
          output: Option.some({
            entity: metaOf(entity),
            records: ({ output }) => [output as Values],
          }),
        }),
      ),
      list: builder(
        "write.list",
        (
          entity: Held,
          records: (context: { output: Held; input: Values }) => ReadonlyArray<Values>,
        ) => next({ output: Option.some({ entity: metaOf(entity), records }) }),
      ),
      predicts: builder("write.predicts", (predict: (context: { input: Values }) => Held) =>
        next({ predicts: Option.some(predict) }),
      ),
      confirms: builder(
        "write.confirms",
        (confirm: (context: { input: Values; output: Held }) => Held) =>
          next({ confirms: Option.some(confirm) }),
      ),
    },
    draft,
  );
};

const listenFace = (draft: ListenDraft) => {
  const next = (patch: Partial<ListenDraft>) => listenFace({ ...draft, ...patch });

  return made(
    "domainEntry",
    ENTRY,
    {
      verb: "listen" as const,
      as: builder("listen.as", (entities: ReadonlyArray<Held>, map: (item: Held) => Held) =>
        next({ entities: entities.map(metaOf), map: Option.some(map) }),
      ),
      covers: builder(
        "listen.covers",
        (covers: (refs: { record: Values; input: Values }) => Held) =>
          next({ covers: Option.some(covers) }),
      ),
    },
    draft,
  );
};

const emptyRead = (contract: Held, entity: Held, kind: ReadKind): ReadDraft => ({
  verb: "read",
  contract,
  entity: metaOf(entity),
  kind,
  records: ({ output }) => [output as Values],
  where: Option.none(),
  order: Option.none(),
  pagedBy: Option.none(),
  byKey: Option.none(),
  gone: Option.none(),
  unaffectedBy: [],
  ignoring: [],
  derivedFrom: [],
});

/**
 * Declares a domain read on a resource: `.one(Entity)` for one record, `.list(Entity, records)`
 * for a list, `.derivedFrom(Entity, fields)` for a value the server derives from records.
 *
 * **When to use**
 *
 * Inside `domain(id, { ... })`, once per read whose answer names records.
 */
export const read = door<<Ct extends ReadContract>(contract: Ct) => ReadStart<Ct>>("read", (contract: Held) => ({
  one: builder("read.one", (entity: Held) => readFace(emptyRead(contract, entity, "one"))),
  list: builder(
    "read.list",
    (entity: Held, records: (context: { output: Held; input: Values }) => ReadonlyArray<Values>) =>
      readFace({ ...emptyRead(contract, entity, "serverRankedList"), records }),
  ),
  derivedFrom: builder("read.derivedFrom", (entity: Held, fields: ReadonlyArray<string>) =>
    readFace({
      ...emptyRead(contract, entity, "derived"),
      records: () => [],
      derivedFrom: fields,
    }),
  ),
}));

/**
 * Declares a domain write on a transaction: what its success answers with (`.one`, `.list`), what
 * it predicts and what it confirms.
 *
 * **When to use**
 *
 * Inside `domain(id, { ... })`, once per write whose success or prediction names records.
 */
export const write = door<<Ct extends WriteContract>(contract: Ct) => DomainWriteEntry<Ct>>("write", (contract: Held) =>
  writeFace({
    verb: "write",
    contract,
    output: Option.none(),
    predicts: Option.none(),
    confirms: Option.none(),
  }),
);

/**
 * Declares a domain listen on an `every` stream: how its items become record changes, and which
 * list answers it covers.
 *
 * **When to use**
 *
 * Inside `domain(id, { ... })`, once per stream that pushes record changes.
 */
export const listen = door<<Ct extends ListenContract>(contract: Ct) => DomainListenEntry<Ct>>(
  "listen",
  (contract: Held) =>
    listenFace({
      verb: "listen",
      contract,
      entities: [],
      map: Option.none(),
      covers: Option.none(),
    }),
);

// FLOW_STATE_ALLOW_UNKNOWN: an instruction list a user callback returned.
const instructionsOf = (value: unknown) => asList(value) as ReadonlyArray<Instruction>;

// The core's reading of one finished entry.
const coreEntryOf = (domain: string, name: string, draft: Draft): CoreEntry => {
  const contract = contractIdOf(draft.contract);
  const at = `domains.${domain}.${name}`;

  if (draft.verb === "read")
    return DomainEntry.Read({
      read: {
        domain,
        entry: name,
        contract,
        entity: draft.entity,
        kind: draft.kind,
        records: slot(`${at}.records`, (context) => asList(draft.records(context))),
        where: draft.where,
        order: draft.order,
        pagedBy: Option.map(draft.pagedBy, (p) => ({
          field: p.field,
          next: slot(`${at}.pagedBy`, p.next),
        })),
        byKey: Option.map(draft.byKey, (k) => slot(`${at}.byKey`, k)),
        gone: draft.gone,
        unaffectedBy: draft.unaffectedBy,
        ignoring: draft.ignoring,
        derivedFrom: draft.derivedFrom,
      },
    });

  if (draft.verb === "write")
    return DomainEntry.Write({
      write: {
        domain,
        entry: name,
        contract,
        output: Option.map(draft.output, (o) => ({
          entity: o.entity,
          records: slot(`${at}.output`, (context) => asList(o.records(context))),
        })),
        predicts: Option.map(draft.predicts, (p) =>
          slot(`${at}.predicts`, (context: { input: Values }) => instructionsOf(p(context))),
        ),
        confirms: Option.map(draft.confirms, (c) =>
          slot(`${at}.confirms`, (context: { input: Values; output: Held }) =>
            instructionsOf(c(context)),
          ),
        ),
        guarded: guardedOf(draft.contract),
        entities: Option.toArray(Option.map(draft.output, (o) => o.entity)),
      },
    });

  return DomainEntry.Listen({
    listen: {
      domain,
      entry: name,
      contract,
      entities: draft.entities,
      map: slot(`${at}.as`, (item: Held) =>
        instructionsOf(Option.match(draft.map, { onNone: () => [], onSome: (m) => m(item) })),
      ),
      covers: Option.flatMap(draft.covers, (fn) =>
        conditionOf(
          fn({
            record: fieldRefsOf([...new Set(draft.entities.flatMap((e) => e.fields))]),
            input: inputRefsOf(inputNamesOf(draft.contract)),
          }),
        ),
      ),
    },
  });
};

const guardedOf = (contract: Held) =>
  Predicate.hasProperty(contract, "guarded") && contract.guarded === true;

// The inputs a list read never reads: not in its condition, its pages or `ignoring`.
const uncoveredOf = (draft: ReadDraft) => {
  const used = new Set<string>(draft.ignoring);

  const walk = (w: Where): void =>
    Where.$match(w, {
      And: ({ terms }) => terms.forEach(walk),
      Or: ({ terms }) => terms.forEach(walk),
      Not: ({ term }) => walk(term),
      Compare: ({ left, right }) => [left, right].forEach(useOperand),
      OneOf: ({ left, values }) => [left, values].forEach(useOperand),
      Contains: ({ left, value }) => [left, value].forEach(useOperand),
      Between: ({ left, low, high }) => [left, low, high].forEach(useOperand),
      Overlaps: ({ left, low, high }) => [left, low, high].forEach(useOperand),
      IsNull: ({ left }) => useOperand(left),
      ServerMatches: ({ input }) => useOperand(input),
    });

  const useOperand = (o: Operand) => {
    if (Operand.$is("Input")(o)) used.add(o.name);
  };

  Option.map(draft.where, walk);
  Option.map(draft.pagedBy, (p) => used.add(p.field));

  return inputNamesOf(draft.contract).filter((n) => !used.has(n));
};

const draftOf = (value: Held) => internalsOf<Draft>("domainEntry", value as never);

// The bound operation of one entry, with the core's reading of the entry in its internals.
const boundOf = (core: CoreEntry, draft: Draft, endings: Held) => {
  if (draft.verb === "listen") {
    const card = contractCardOf(draft.contract);
    const internals = card.internals;

    if (internals === undefined || internals.kind !== "stream")
      return raise(flowError([invalid(["listen"], "WrongKind")]));

    return made(
      "bound",
      ownerOf("contract", draft.contract as never),
      {
        kind: "stream",
        contract: card.id,
        identity: ownerOf("contract", draft.contract as never),
        input: (draft.contract as { readonly input: Held }).input,
        inputJson: (card as unknown as { readonly inputJson: Held }).inputJson,
        keyText: (card as unknown as { readonly keyText: Held }).keyText,
        key: card.key,
        concurrency: "reject" as const,
        value: Option.none(),
        failure: {},
        delivers: "every" as const,
        position: internals.position,
        fills: Option.none<string>(),
        pages: Option.none(),
        missed: {},
        hasCatchUp: Option.isSome(internals.catchUp),
        hasReconnect:
          Option.isSome(internals.reconnectSchedule) || Option.isSome(internals.reconnectWhile),
      },
      { ...internals, domain: Option.some(core) },
    );
  }

  const outcomes = (draft.contract as { readonly outcomes: (endings: Held) => Held }).outcomes;
  const bound = outcomes(endings);
  const internals = internalsOf<BoundInternals>("bound", bound as never);

  return made(
    "bound",
    ownerOf("bound", bound as never),
    { ...(bound as object) },
    { ...internals, domain: Option.some(core) },
  );
};

const readDefaults = { value: Flow.ignore, failure: {} };

/**
 * Declares a domain: what each of an app's operations means for its entities' records, so one
 * store keeps them coherent across every machine.
 *
 * **When to use**
 *
 * Once per area of records, in a `*.domain.ts` file; a definition binds it into `operations` with
 * `Domain.outcomes({ ... })`.
 *
 * **Details**
 *
 * A list read must read every input in its condition, pages or `ignoring`; one that does not is
 * refused (UncoveredReadInput).
 */
export const domain = door<
  // RETURN_TYPE: the domain's face keeps every entry for its outcomes and readers.
  <const Id extends string, const Es extends Readonly<Record<string, AnyDomainEntry>>>(
    id: Id,
    entries: Es,
    ...covered: [UncoveredReads<Es>] extends [never] ? [] : [uncovered: "UncoveredReadInput"]
  ) => Domain<Id, Es> & {
    readonly outcomes: <const X extends DomainEndings<Es, string>>(
      endings: X,
    ) => DomainBinding<BoundEntries<Es, X>>;
  }
>("domain", (id: string, entries: Readonly<Record<string, Held>>) => {
  const drafts = Object.entries(entries).map(([name, value]) => [name, draftOf(value)] as const);

  for (const [name, draft] of drafts)
    if (draft.verb === "read" && draft.kind !== "one" && uncoveredOf(draft).length > 0)
      raise(
        flowError([
          invalid(["domain", id, name], "UncoveredReadInput", {
            name,
            other: uncoveredOf(draft).join(", "),
          }),
        ]),
      );

  for (const [name, draft] of drafts)
    if (
      draft.verb === "listen" &&
      !(Predicate.hasProperty(draft.contract, "delivers") && draft.contract.delivers === "every")
    )
      raise(flowError([invalid(["domain", id, name], "ListenRequiresEvery", { name })]));

  const cores = new Map(drafts.map(([name, draft]) => [name, coreEntryOf(id, name, draft)]));

  const outcomes = entry(`${id}.outcomes`, (endings: Readonly<Record<string, Held>>) => {
    const bound = Object.fromEntries(
      drafts.flatMap(([name, draft]) => {
        const given = endings[name];
        const core = cores.get(name);

        if (core === undefined) return [];

        if (draft.verb === "write")
          return given === undefined ? [] : [[name, boundOf(core, draft, given)]];

        return [[name, boundOf(core, draft, given ?? readDefaults)]];
      }),
    );

    return made("domainBinding", ENTRY, { domain: id, entries: bound }, { domain: id });
  });

  const readers = Object.fromEntries(
    drafts.flatMap(([name, draft]) =>
      draft.verb === "read"
        ? [
            [
              name,
              {
                get: entry(`${id}.${name}.get`, (snapshot: Held, input: Values) =>
                  Option.match(entityReaderOf(snapshot), {
                    onNone: () => undefined,
                    onSome: (reader) => reader.answer(id, name, input),
                  }),
                ),
              },
            ],
          ]
        : [],
    ),
  );

  return made("domain", Symbol(id), { id, entries, outcomes, ...readers }, { id, cores });
});

/**
 * The core's reading of a domain entry a bound operation carries.
 */
export const domainEntryOfBound = (internals: BoundInternals) =>
  Predicate.hasProperty(internals, "domain") && Option.isOption(internals.domain)
    ? (internals.domain as Option.Option<CoreEntry>)
    : Option.none<CoreEntry>();

/**
 * A domain's bound entries in `operations`: a binding's, or a bare domain's with every read and
 * listen bound with no endings mapped.
 */
export const domainEntriesOf = (value: Held): Option.Option<Readonly<Record<string, Held>>> => {
  if (isMade("domainBinding")(value) && Predicate.hasProperty(value, "entries"))
    return Option.some(value.entries as Readonly<Record<string, Held>>);

  if (
    isMade("domain")(value) &&
    Predicate.hasProperty(value, "outcomes") &&
    Predicate.isFunction(value.outcomes)
  )
    return domainEntriesOf(value.outcomes({}));

  return Option.none();
};

export { draftFace as domainEntryFace };

/**
 * The core's reading of a condition the combinators built.
 */
export { conditionOf as conditionOfExpr };

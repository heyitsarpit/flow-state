import { Option, Predicate } from "effect";
import type { Values } from "./core/compiled-slots.ts";
import type { EntityMeta, Instruction, OrderSpec, ReadKind, Where } from "./core/entity-meta.ts";
import type {
  DomainListenEntry,
  DomainWriteEntry,
  ListenContract,
  ReadContract,
  ReadStart,
  WriteContract,
} from "./domain-types.ts";
import { conditionOf } from "./domain-where.ts";
import { builder, door, entry } from "./entry.ts";
import { fieldRefsOf, inputRefsOf } from "./entity.ts";
import { type Container, internalsOf, made } from "./made.ts";

// FLOW_STATE_ALLOW_UNKNOWN: a contract, entity or callback a builder was handed, read by its card.
type Held = unknown;

// The owner of every domain entry: entries belong to no definition.
const ENTRY = Symbol.for("flow-state/DomainEntry");

/**
 * What a domain reads of the contract an entry is declared over, as the contract's door made it.
 */
export type ContractFace = {
  readonly kind: "resource" | "transaction" | "stream";
  readonly id: string;
  readonly input: { readonly fields: Readonly<Record<string, Held>> };
  readonly outcomes: (endings: Held) => Container;
};

// A callback of an entry, from the context its place passes.
type Records = (context: { readonly output: Held; readonly input: Values }) => ReadonlyArray<Values>;

type Instructions = Instruction | ReadonlyArray<Instruction>;

/**
 * A read being built.
 */
export type ReadDraft = {
  readonly verb: "read";
  readonly contract: ContractFace;
  readonly entity: EntityMeta;
  readonly kind: ReadKind;
  readonly records: Records;
  readonly where: Option.Option<Where>;
  readonly order: Option.Option<OrderSpec>;
  readonly pagedBy: Option.Option<{
    readonly field: string;
    readonly next: (context: { readonly output: Held; readonly input: Values }) => Held;
  }>;
  readonly byKey: Option.Option<(context: { readonly input: Values }) => Values>;
  readonly gone: Option.Option<string>;
  readonly unaffectedBy: ReadonlyArray<string>;
  readonly ignoring: ReadonlyArray<string>;
  readonly derivedFrom: ReadonlyArray<string>;
};

type WriteDraft = {
  readonly verb: "write";
  readonly contract: ContractFace;
  readonly output: Option.Option<{ readonly entity: EntityMeta; readonly records: Records }>;
  readonly predicts: Option.Option<(context: { readonly input: Values }) => Instructions>;
  readonly confirms: Option.Option<
    (context: { readonly input: Values; readonly output: Held }) => Instructions
  >;
};

type ListenDraft = {
  readonly verb: "listen";
  readonly contract: ContractFace;
  readonly entities: ReadonlyArray<EntityMeta>;
  readonly map: Option.Option<(item: Held) => Instructions>;
  readonly covers: Option.Option<(refs: { readonly record: Values; readonly input: Values }) => Held>;
};

/**
 * An entry being built: a read, a write or a listen, as data the domain reads.
 */
export type Draft = ReadDraft | WriteDraft | ListenDraft;

const metaOf = (value: Held) => internalsOf<EntityMeta>("entity", value);

/**
 * The input names of an entry's contract.
 */
export const inputNamesOf = (contract: ContractFace) => Object.keys(contract.input.fields);

// A one-record answer is the record itself.
const oneRecord: Records = ({ output }) => (Predicate.isReadonlyObject(output) ? [output] : []);

const readFace = (draft: ReadDraft) => {
  const next = (patch: Partial<ReadDraft>) => readFace({ ...draft, ...patch });

  const condition = (fn: (refs: { readonly record: Values; readonly input: Values }) => Held) =>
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
      byKey: builder("read.byKey", (key: (context: { readonly input: Values }) => Values) =>
        next({ byKey: Option.some(key) }),
      ),
      gone: builder("read.gone", (tag: string) => next({ gone: Option.some(tag) })),
      where: entry(
        "read.where",
        (fn: (refs: { readonly record: Values; readonly input: Values }) => Held) =>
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
        (
          field: string,
          nextCursor: (context: { readonly output: Held; readonly input: Values }) => Held,
        ) => next({ pagedBy: Option.some({ field, next: nextCursor }) }),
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
        next({ output: Option.some({ entity: metaOf(entity), records: oneRecord }) }),
      ),
      list: builder("write.list", (entity: Held, records: Records) =>
        next({ output: Option.some({ entity: metaOf(entity), records }) }),
      ),
      predicts: builder(
        "write.predicts",
        (predict: (context: { readonly input: Values }) => Instructions) =>
          next({ predicts: Option.some(predict) }),
      ),
      confirms: builder(
        "write.confirms",
        (confirm: (context: { readonly input: Values; readonly output: Held }) => Instructions) =>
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
      as: builder(
        "listen.as",
        (entities: ReadonlyArray<Held>, map: (item: Held) => Instructions) =>
          next({ entities: entities.map(metaOf), map: Option.some(map) }),
      ),
      covers: builder(
        "listen.covers",
        (covers: (refs: { readonly record: Values; readonly input: Values }) => Held) =>
          next({ covers: Option.some(covers) }),
      ),
    },
    draft,
  );
};

const emptyRead = (contract: ContractFace, entity: Held, kind: ReadKind) =>
  ({
    verb: "read",
    contract,
    entity: metaOf(entity),
    kind,
    records: oneRecord,
    where: Option.none(),
    order: Option.none(),
    pagedBy: Option.none(),
    byKey: Option.none(),
    gone: Option.none(),
    unaffectedBy: [],
    ignoring: [],
    derivedFrom: [],
  }) satisfies ReadDraft;

/**
 * Declares a domain read on a resource: `.one(Entity)` for one record, `.list(Entity, records)`
 * for a list, `.derivedFrom(Entity, fields)` for a value the server derives from records.
 *
 * **When to use**
 *
 * Inside `domain(id, { ... })`, once per read whose answer names records.
 */
export const read = door<<Ct extends ReadContract>(contract: Ct) => ReadStart<Ct>>(
  "read",
  (contract: ContractFace) => ({
    one: builder("read.one", (entity: Held) => readFace(emptyRead(contract, entity, "one"))),
    list: builder("read.list", (entity: Held, records: Records) =>
      readFace({ ...emptyRead(contract, entity, "serverRankedList"), records }),
    ),
    derivedFrom: builder("read.derivedFrom", (entity: Held, fields: ReadonlyArray<string>) =>
      readFace({
        ...emptyRead(contract, entity, "derived"),
        records: () => [],
        derivedFrom: fields,
      }),
    ),
  }),
);

/**
 * Declares a domain write on a transaction: what its success answers with (`.one`, `.list`), what
 * it predicts and what it confirms.
 *
 * **When to use**
 *
 * Inside `domain(id, { ... })`, once per write whose success or prediction names records.
 */
export const write = door<<Ct extends WriteContract>(contract: Ct) => DomainWriteEntry<Ct>>(
  "write",
  (contract: ContractFace) =>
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
  (contract: ContractFace) =>
    listenFace({
      verb: "listen",
      contract,
      entities: [],
      map: Option.none(),
      covers: Option.none(),
    }),
);

/**
 * The draft a domain entry carries: what `domain` reads of a finished entry.
 */
export const draftOf = (value: Held) => internalsOf<Draft>("domainEntry", value);

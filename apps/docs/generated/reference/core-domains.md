# Entities & Domains

`39 exports` · `import { ... } from "flow-state"`

Normalized entities, domain read/write/listen stores, and query filter combinators. See the [Entities & Domains](/network/domains) guide or [API overview](/reference).

---

## Entities

### entity

`function`

Declares an entity: a server record type with its fields, its primary key and, optionally, the
field the server bumps on every change.

**When to use**

Once per record type, in a `*.entities.ts` file; domains name it in their reads, writes and
listens, and a Runtime keeps one confirmed copy of each record.

**Details**

`primaryKey` and `version` name fields; the version is a number, Date or bigint field outside the
key. The face carries `Record` and `Key` Schemas, `order` for list reads, `patch` and `delete`
for predictions, `delta` and `row` for pushed changes, and `get` to read a record from a
snapshot.

**Signature**

```ts
declare function entity<Id extends string, F extends Fields>(config: {
  readonly id: Id;
  readonly fields: F;
  readonly primaryKey: (keyof F & string) | ReadonlyArray<keyof F & string>;
  readonly version?: keyof F & string;
}): Entity<Id, F>
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function entity<const Id extends string, const F extends Fields, const PK extends (keyof F & string) | readonly [
  keyof F & string,
  ...Array<keyof F & string>
], const V extends VersionField<F, PK extends string ? PK : PK[number]> = never>(config: {
  readonly id: Id;
  readonly fields: F;
  readonly primaryKey: PK;
  readonly version?: V;
}): Entity<Id, F, KeyTuple<PK>, V>
```

</details>

**Example**

```ts
const Card = entity({
  id: "Kanban/Card",
  fields: { id: Schema.String, title: Schema.String, revision: Schema.Number },
  primaryKey: "id",
  version: "revision",
})
const title = (card: typeof Card.Record.Type) => card.title
```

---

### asc

`function`

Orders a field ascending in [`Entity.order`](#entity-1).

**When to use**

Inside `Entity.order((record) => [asc(record.rank), asc(record.id)])`, or via the second
parameter's `{ asc, desc }`.

**Signature**

```ts
declare function asc<N extends string, T>(field: FieldRef<N, T>): {
  readonly "~field"?: N;
  readonly direction: "asc" | "desc";
} & Branded<"orderTerm">
```

---

### desc

`function`

Orders a field descending in [`Entity.order`](#entity-1).

**When to use**

Inside `Entity.order((record) => [desc(record.createdAt), asc(record.id)])`, or via the second
parameter's `{ asc, desc }`.

**Signature**

```ts
declare function desc<N extends string, T>(field: FieldRef<N, T>): {
  readonly "~field"?: N;
  readonly direction: "asc" | "desc";
} & Branded<"orderTerm">
```

---

### Entity

`type`

An entity: a server record type with its primary key and optional version, the one place its
records live in a Runtime.

**Signature**

```ts
export type Entity<
  Id extends string = string,
  F extends Fields = Fields,
> = {
  readonly id: Id;
  readonly Record: Schema.Codec<RecordOf<F>>;
  readonly Key: Schema.Codec<KeyRecord<F>>;
  readonly order: (terms: OrderTermsFn<F>) => EntityOrder<F>;
  readonly patch: (key: KeyInput, patch: Partial<RecordOf<F>>) => PatchInstruction;
  readonly delete: (key: KeyInput) => DeleteInstruction;
  readonly delta: (items: ReadonlyArray<DeltaOp>) => ListenInstruction;
  readonly row: (item: RecordOf<F>) => ListenInstruction;
  readonly get: (snapshot: Snapshot, key: KeyInput) => RecordOf<F> | undefined;
};
```

<details>
<summary>Full TypeScript signature</summary>

```ts
export type Entity<
  Id extends string,
  F extends Fields,
  PK extends ReadonlyArray<keyof F & string>,
  V extends string,
> = Branded<"entity"> & {
  readonly "~entity"?: () => readonly [
    Id,
    F,
    PK,
    V
  ];
  readonly id: Id;
  readonly primaryKey: PK;
  readonly Record: Schema.Struct<F>;
  readonly Key: Schema.Struct<Pick<F, PK[number]>>;
  readonly Order: {
    readonly Type: EntityOrder<Id>;
  };
  readonly order: <const O extends readonly [
    OrderTermOf<keyof F & string>,
    ...ReadonlyArray<OrderTermOf<keyof F & string>>
  ]>(build: (record: RecordRefs<F>, ops: OrderOps) => O, ...total: OrderCheck<O, F, PK, V>) => EntityOrder<Id>;
  readonly patch: <I = unknown>(
    key: EntityKeyOf<F, PK> | ReadonlyArray<EntityKeyOf<F, PK>>,
    fields: PatchFields<F, PK, V, I>,
  ) => PatchInstruction<Id, I>;
  readonly delete: {
    (key: EntityKeyOf<F, PK>): DeleteInstruction<Id>;
    (key: EntityKeyOf<F, PK>, options: {
      readonly version: FieldType<F, V>;
    }): DeleteInstruction<Id>;
  };
  readonly delta: (
    key: EntityKeyOf<F, PK>,
    fields: DeltaFields<F, PK, V>,
  ) => ListenInstruction<Id>;
  readonly row: (record: StructType<F>) => ListenInstruction<Id>;
  readonly get: {
    (snapshot: EntitySnapshot, key: EntityKeyOf<F, PK>): EntityRecordView<F, PK, ReadonlyArray<keyof F & string>>;
    <const S extends ReadonlyArray<keyof F & string>>(snapshot: EntitySnapshot, key: EntityKeyOf<F, PK>, pick: S): EntityRecordView<F, PK, S>;
  };
};
```

</details>

---

### AnyEntity

`type`

Any entity: the constraint every word that names an entity takes. It reads only the brand and
the declaration, so an entity of any fields fits it.

**Signature**

```ts
export type AnyEntity = Branded<"entity"> & {
  readonly id: string;
  readonly "~entity"?: () => readonly [
    string,
    Fields,
    ReadonlyArray<string>,
    string
  ];
};
```

---

### EntityView

`type`

A record as a snapshot reads it: the picked fields, its key, and the status of each field.

**Details**

- `uncertain`: an unknown write may have changed the record.
- `missing`: picked fields the store holds no value of.
- `predicted`: fields a write in progress predicts.
- `unconfirmed`: fields the server has not confirmed since a write or a gap.
- `uncomputed`: predicted fields whose prediction failed, shown as confirmed.

**Signature**

```ts
export type EntityView<
  F extends Fields,
  PK extends ReadonlyArray<string>,
  S extends ReadonlyArray<keyof F & string>,
> = Pick<StructType<F>, S[number] & keyof StructType<F>> & {
  readonly key: EntityKeyOf<F, PK>;
  readonly uncertain: boolean;
  readonly missing: ReadonlySet<S[number]>;
  readonly predicted: ReadonlySet<S[number]>;
  readonly unconfirmed: ReadonlySet<S[number]>;
  readonly uncomputed: ReadonlySet<S[number]>;
};
```

---

### EntitySnapshot

`type`

What `Entity.get` reads: a published snapshot.

**Signature**

```ts
export type EntitySnapshot = {
  readonly state: string;
};
```

---

### EntityOrder

`type`

A shared record order of one entity, as `Entity.order` makes it.

**Signature**

```ts
export type EntityOrder<Id extends string> = Branded<"entityOrder"> & {
  readonly entity: Id;
};
```

---

### RecordOf

`type`

An entity's record type.

**Signature**

```ts
export type RecordOf<E> = Schema.Struct<FieldsOf<E>>["Type"];
```

---

### PatchInstruction

`type`

A predicted change of records: a patch of some fields of one or more records. `I` is the input
of the write whose `predicts` returns it.

**Signature**

```ts
export type PatchInstruction<Id extends string, I = unknown> = Branded<"instruction"> & {
  readonly _tag: "Patch";
  readonly entity: Id;
  readonly "~input"?: (input: I) => void;
};
```

---

### DeleteInstruction

`type`

A predicted or confirmed delete of one record.

**Signature**

```ts
export type DeleteInstruction<Id extends string> = Branded<"instruction"> & {
  readonly _tag: "Delete";
  readonly entity: Id;
};
```

---

### ListenInstruction

`type`

A pushed change of one record: a delta of some fields with the version, or a whole row.

**Signature**

```ts
export type ListenInstruction<Id extends string> = Branded<"instruction"> & {
  readonly _tag: "Delta" | "Row";
  readonly entity: Id;
};
```

---

### EntityDeleted

`type`

A record a confirmed or predicted delete hides.

**Signature**

```ts
export type EntityDeleted = {
  readonly _tag: "Deleted";
  readonly uncertain: boolean;
};
```

---

## Domains

### domain

`function`

Declares a domain: what each of an app's operations means for its entities' records, so one
store keeps them coherent across every machine.

**When to use**

Once per area of records, in a `*.domain.ts` file; a definition binds it into `operations` with
`Domain.outcomes({ ... })`.

**Details**

A list read must read every input in its condition, pages or `ignoring`; one that does not is
refused (UncoveredReadInput).

**Signature**

```ts
declare function domain<Id extends string, Es extends Readonly<Record<string, AnyDomainEntry>>>(
  id: Id,
  entries: Es,
): Domain<Id, Es> & {
  readonly outcomes: (endings: DomainEndings<Es>) => DomainBinding;
}
```

<details>
<summary>Full TypeScript signature</summary>

```ts
declare function domain<const Id extends string, const Es extends Readonly<Record<string, AnyDomainEntry>>>(id: Id, entries: Es, ...covered: [
  UncoveredReads<Es>
] extends [
  never
] ? [
] : [
  uncovered: "UncoveredReadInput"
]): Domain<Id, Es> & {
  readonly outcomes: <const X extends DomainEndings<Es, string>>(
    endings: X,
  ) => DomainBinding<BoundEntries<Es, X>>;
}
```

</details>

---

### read

`function`

Declares a domain read on a resource: `.one(Entity)` for one record, `.list(Entity, records)`
for a list, `.derivedFrom(Entity, fields)` for a value the server derives from records.

**When to use**

Inside `domain(id, { ... })`, once per read whose answer names records.

**Signature**

```ts
declare function read<Ct extends ReadContract>(
  contract: Ct,
): ReadStart<Ct>
```

---

### write

`function`

Declares a domain write on a transaction: what its success answers with (`.one`, `.list`), what
it predicts and what it confirms.

**When to use**

Inside `domain(id, { ... })`, once per write whose success or prediction names records.

**Signature**

```ts
declare function write<Ct extends WriteContract>(
  contract: Ct,
): DomainWriteEntry<Ct>
```

---

### listen

`function`

Declares a domain listen on an `every` stream: how its items become record changes, and which
list answers it covers.

**When to use**

Inside `domain(id, { ... })`, once per stream that pushes record changes.

**Signature**

```ts
declare function listen<Ct extends ListenContract>(
  contract: Ct,
): DomainListenEntry<Ct>
```

---

### Domain

`type`

A domain: its entries, `outcomes` to bind them into a definition, and each read's `get`.

**Signature**

```ts
export type Domain<Id extends string, Es> = Branded<"domain"> & {
  readonly id: Id;
  readonly entries: Es;
} & {
  readonly [K in keyof Es]: Es[K] extends {
    readonly "~read"?: () => readonly [
      string,
      unknown,
      infer Ct
    ];
    readonly "~paged"?: () => infer P extends string;
  } ? {
    readonly get: (
      snapshot: EntitySnapshot,
      input: Flat<Omit<InputOf<Ct>, P>>,
    ) => AnswerView<EntityRecordOfEntry<Es[K]>> | undefined;
  } : Record<never, never>;
};
```

---

### DomainBinding

`type`

A domain bound into a definition's `operations`: its entries' bound operations, nested under
the domain's name.

**Signature**

```ts
export type DomainBinding<B> = Branded<"domainBinding"> & {
  readonly domain: string;
  readonly entries: B;
};
```

---

### DomainReadEntry

`type`

A finished domain read: a read of contract `C` naming records of entity `E`, of kind `K`.

**Signature**

```ts
export type DomainReadEntry<
  C extends string,
  E,
  Ct,
  K extends ReadKind,
  P extends string = never,
> = Branded<"domainEntry"> & {
  readonly verb: "read";
  readonly kind: K;
  readonly "~read"?: () => readonly [
    C,
    E,
    Ct
  ];
  readonly "~paged"?: () => P;
};
```

---

### DomainWriteEntry

`type`

A domain write: what its success answers with, what it predicts and what it confirms.

**Signature**

```ts
export type DomainWriteEntry<Ct> = Branded<"domainEntry"> & {
  readonly verb: "write";
  readonly "~write"?: () => Ct;
  readonly one: <E extends AnyEntity>(entity: E) => DomainWriteEntry<Ct>;
  readonly list: <E extends AnyEntity>(entity: E, records: (context: {
    readonly output: WriteOutputOf<Ct>;
    readonly input: WriteInputOf<Ct>;
  }) => ReadonlyArray<StructType<EntityFields<E>>>) => DomainWriteEntry<Ct>;
  readonly predicts: (predict: (context: {
    readonly input: WriteInputOf<Ct>;
  }) => Instructions<WriteInputOf<Ct>>) => DomainWriteEntry<Ct>;
  readonly confirms: (confirm: (context: {
    readonly input: WriteInputOf<Ct>;
    readonly output: WriteOutputOf<Ct>;
  }) => Instructions<WriteInputOf<Ct>>) => DomainWriteEntry<Ct>;
};
```

---

### DomainListenEntry

`type`

A domain listen: how a stream's items become record changes for entities `E`, and the answers it
covers.

**Signature**

```ts
export type DomainListenEntry<Ct, E = never> = Branded<"domainEntry"> & {
  readonly verb: "listen";
  readonly "~listen"?: () => Ct;
  readonly as: <const Es extends ReadonlyArray<AnyEntity>>(
    entities: Es,
    change: (item: StreamItemOf<Ct>) => AnyInstruction<IdOfEntity<Es[number]>> | ReadonlyArray<AnyInstruction<IdOfEntity<Es[number]>>>,
  ) => DomainListenEntry<Ct, Es[number]>;
  readonly covers: (condition: (refs: {
    readonly record: CoverRefs<E>;
    readonly input: InputRefs<StreamInputOf<Ct>>;
  }) => WhereExpr) => DomainListenEntry<Ct, E>;
};
```

---

### AnswerView

`type`

A domain's answer as a snapshot reads it: the lane's records page by page, and whether it is
stale.

**Signature**

```ts
export type AnswerView<R> = {
  readonly pages: ReadonlyArray<ReadonlyArray<R>>;
  readonly stale: boolean;
};
```

---

### ReadKind

`type`

How a list read's answer moves with its records: one record, a set, a list in the store's order,
a list in the server's order, or a value the server derives from records.

**Signature**

```ts
export type ReadKind =
  | "one"
  | "unorderedList"
  | "orderedList"
  | "serverRankedList"
  | "derived";
```

---

### WhereExpr

`type`

A condition of a list read, as a combinator builds it; `U` names the read's inputs it reads.

**Signature**

```ts
export type WhereExpr<U extends string = string> = Branded<"where"> & {
  readonly "~inputs"?: () => U;
};
```

---

## Where Combinators

### and

`function`

All of the conditions hold.

**Signature**

```ts
declare function and<const T extends ReadonlyArray<WhereExpr>>(...terms: T): {
  readonly "~inputs"?: () => UsesOf<T>;
} & Branded<"where">
```

---

### or

`function`

Any of the conditions holds.

**Signature**

```ts
declare function or<const T extends ReadonlyArray<WhereExpr>>(...terms: T): {
  readonly "~inputs"?: () => UsesOf<T>;
} & Branded<"where">
```

---

### not

`function`

The condition does not hold.

**Signature**

```ts
declare function not<U extends string>(term: WhereExpr<U>): {
  readonly "~inputs"?: () => U;
} & Branded<"where">
```

---

### eq

`function`

The operands are equal.

**Signature**

```ts
declare function eq<A, B>(left: A, right: B): {
  readonly "~inputs"?: () => InputsOf<A> | InputsOf<B>;
} & Branded<"where">
```

---

### gt

`function`

The left operand is greater.

**Signature**

```ts
declare function gt<A, B>(left: A, right: B): {
  readonly "~inputs"?: () => InputsOf<A> | InputsOf<B>;
} & Branded<"where">
```

---

### gte

`function`

The left operand is greater or equal.

**Signature**

```ts
declare function gte<A, B>(left: A, right: B): {
  readonly "~inputs"?: () => InputsOf<A> | InputsOf<B>;
} & Branded<"where">
```

---

### lt

`function`

The left operand is less.

**Signature**

```ts
declare function lt<A, B>(left: A, right: B): {
  readonly "~inputs"?: () => InputsOf<A> | InputsOf<B>;
} & Branded<"where">
```

---

### lte

`function`

The left operand is less or equal.

**Signature**

```ts
declare function lte<A, B>(left: A, right: B): {
  readonly "~inputs"?: () => InputsOf<A> | InputsOf<B>;
} & Branded<"where">
```

---

### oneOf

`function`

The operand is one of a list.

**Signature**

```ts
declare function oneOf<A, B>(left: A, values: B): {
  readonly "~inputs"?: () => InputsOf<A> | InputsOf<B>;
} & Branded<"where">
```

---

### contains

`function`

The list operand contains the value.

**Signature**

```ts
declare function contains<A, B>(left: A, value: B): {
  readonly "~inputs"?: () => InputsOf<A> | InputsOf<B>;
} & Branded<"where">
```

---

### between

`function`

The operand lies between two bounds, both included.

**Signature**

```ts
declare function between<A, B, C>(left: A, low: B, high: C): {
  readonly "~inputs"?: () => InputsOf<A> | InputsOf<B> | InputsOf<C>;
} & Branded<"where">
```

---

### overlaps

`function`

The range operand overlaps two bounds.

**Signature**

```ts
declare function overlaps<A, B, C>(left: A, low: B, high: C): {
  readonly "~inputs"?: () => InputsOf<A> | InputsOf<B> | InputsOf<C>;
} & Branded<"where">
```

---

### isNull

`function`

The operand is null.

**Signature**

```ts
declare function isNull<A>(left: A): {
  readonly "~inputs"?: () => InputsOf<A>;
} & Branded<"where">
```

---

### serverMatches

`function`

The server decides: the store never rules the record in or out on this term.

**Signature**

```ts
declare function serverMatches<A>(input: A): {
  readonly "~inputs"?: () => InputsOf<A>;
} & Branded<"where">
```

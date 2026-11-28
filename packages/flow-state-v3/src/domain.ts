import { Array as Arr, Option, Predicate, Result } from "effect";
import type { BoundInternals } from "./contract-types.ts";
import type { Values } from "./core/compiled-slots.ts";
import { type DomainEntry as CoreEntry, DomainEntry, Operand, Where } from "./core/entity-meta.ts";
import { entityReaderOf } from "./core/entity-snapshot.ts";
import {
  type ContractFace,
  type Draft,
  draftOf,
  inputNamesOf,
  type ReadDraft,
} from "./domain-entries.ts";
import type {
  AnyDomainEntry,
  BoundEntries,
  Domain,
  DomainBinding,
  DomainEndings,
  UncoveredReads,
} from "./domain-types.ts";
import { conditionOf } from "./domain-where.ts";
import { door, entry } from "./entry.ts";
import { slot } from "./handles.ts";
import { fieldRefsOf, inputRefsOf } from "./entity.ts";
import { flowError, invalid, raise } from "./error.ts";
import { Flow } from "./flow.ts";
import { type Container, internalsOf, made, madeOf, ownerOf } from "./made.ts";

export type * from "./domain-types.ts";

export { listen, read, write } from "./domain-entries.ts";

// FLOW_STATE_ALLOW_UNKNOWN: a contract, endings or snapshot a door was handed, read by its card.
type Held = unknown;

// The owner of every domain binding: bindings belong to no definition.
const ENTRY = Symbol.for("flow-state/DomainEntry");

// What a stream contract keeps in its card: its codecs and the internals its bounds carry.
type StreamCard = {
  readonly inputJson: Held;
  readonly keyText: Held;
  readonly key: ReadonlyArray<string>;
  readonly internals: BoundInternals;
};


// The core's reading of one finished entry.
const coreEntryOf = (domain: string, name: string, draft: Draft) => {
  const contract = draft.contract.id;
  const at = `domains.${domain}.${name}`;

  if (draft.verb === "read")
    return DomainEntry.Read({
      read: {
        domain,
        entry: name,
        contract,
        entity: draft.entity,
        kind: draft.kind,
        records: slot(`${at}.records`, draft.records),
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
          records: slot(`${at}.output`, o.records),
        })),
        predicts: Option.map(draft.predicts, (p) =>
          slot(`${at}.predicts`, (context: { readonly input: Values }) => Arr.ensure(p(context))),
        ),
        confirms: Option.map(draft.confirms, (c) =>
          slot(`${at}.confirms`, (context: { readonly input: Values; readonly output: Held }) =>
            Arr.ensure(c(context)),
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
        Option.match(draft.map, { onNone: () => [], onSome: (m) => Arr.ensure(m(item)) }),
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

const guardedOf = (contract: ContractFace) =>
  Predicate.hasProperty(contract, "guarded") && contract.guarded === true;

// The inputs a list read never reads: not in its condition, its pages or `ignoring`.
const uncoveredOf = (draft: ReadDraft) => {
  const inputs = (o: Operand) => (Operand.$is("Input")(o) ? [o.name] : []);

  // RETURN_TYPE: a recursive walk names its own result.
  const read = (w: Where): ReadonlyArray<string> =>
    Where.$match(w, {
      And: ({ terms }) => terms.flatMap(read),
      Or: ({ terms }) => terms.flatMap(read),
      Not: ({ term }) => read(term),
      Compare: ({ left, right }) => [left, right].flatMap(inputs),
      OneOf: ({ left, values }) => [left, values].flatMap(inputs),
      Contains: ({ left, value }) => [left, value].flatMap(inputs),
      Between: ({ left, low, high }) => [left, low, high].flatMap(inputs),
      Overlaps: ({ left, low, high }) => [left, low, high].flatMap(inputs),
      IsNull: ({ left }) => inputs(left),
      ServerMatches: ({ input }) => inputs(input),
    });

  const used = new Set([
    ...draft.ignoring,
    ...Option.match(draft.where, { onNone: () => [], onSome: read }),
    ...Option.toArray(Option.map(draft.pagedBy, (p) => p.field)),
  ]);

  return inputNamesOf(draft.contract).filter((n) => !used.has(n));
};

// The bound operation of one entry, with the core's reading of the entry in its internals.
const boundOf = (core: CoreEntry, draft: Draft, endings: Held) => {
  if (draft.verb === "listen") {
    const card = internalsOf<StreamCard>("contract", draft.contract);
    const internals = card.internals;

    if (internals.kind !== "stream") return raise(flowError([invalid(["listen"], "WrongKind")]));

    const owner = ownerOf("contract", draft.contract);

    return made(
      "bound",
      owner,
      {
        kind: "stream",
        contract: draft.contract.id,
        identity: owner,
        input: draft.contract.input,
        inputJson: card.inputJson,
        keyText: card.keyText,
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

  const bound = draft.contract.outcomes(endings);
  const internals = internalsOf<BoundInternals>("bound", bound);

  return made(
    "bound",
    ownerOf("bound", bound),
    { ...bound },
    { ...internals, domain: Option.some(core) },
  );
};

const readDefaults = { value: Flow.ignore, failure: {} };

// A list read that leaves an input unread, or a listen on a stream that drops items, is refused.
const refuseDraft = (domain: string, name: string, draft: Draft) => {
  if (draft.verb === "read" && draft.kind !== "one" && uncoveredOf(draft).length > 0)
    raise(
      flowError([
        invalid(["domain", domain, name], "UncoveredReadInput", {
          name,
          other: uncoveredOf(draft).join(", "),
        }),
      ]),
    );

  if (
    draft.verb === "listen" &&
    !(Predicate.hasProperty(draft.contract, "delivers") && draft.contract.delivers === "every")
  )
    raise(flowError([invalid(["domain", domain, name], "ListenRequiresEvery", { name })]));
};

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

  for (const [name, draft] of drafts) refuseDraft(id, name, draft);

  const cores = new Map(drafts.map(([name, draft]) => [name, coreEntryOf(id, name, draft)]));

  const boundEntries = (endings: Readonly<Record<string, Held>>) =>
    Object.fromEntries(
      drafts.flatMap(([name, draft]) => {
        const given = endings[name];
        const core = cores.get(name);

        if (core === undefined) return [];

        if (draft.verb === "write")
          return given === undefined ? [] : [[name, boundOf(core, draft, given)]];

        return [[name, boundOf(core, draft, given ?? readDefaults)]];
      }),
    );

  const outcomes = entry(`${id}.outcomes`, (endings: Readonly<Record<string, Held>>) => {
    const entries = boundEntries(endings);

    return made("domainBinding", ENTRY, { domain: id, entries }, { entries });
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

  return made(
    "domain",
    Symbol(id),
    { id, entries, outcomes, ...readers },
    { entries: boundEntries({}) },
  );
});

/**
 * A domain's bound entries in `operations`: a binding's, or a bare domain's with every read and
 * listen bound with no endings mapped.
 */
export const domainEntriesOf = (value: Held) =>
  Option.map(
    Option.orElse(Result.getSuccess(madeOf<BoundEntriesCard>("domainBinding")(value, [])), () =>
      Result.getSuccess(madeOf<BoundEntriesCard>("domain")(value, [])),
    ),
    (card) => card.internals.entries,
  );

// What a domain or a domain binding keeps in its card: its entries bound, a bare domain's with no
// endings mapped.
type BoundEntriesCard = { readonly entries: Readonly<Record<string, Container>> };

